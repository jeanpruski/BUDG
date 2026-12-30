import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { Pool, PoolClient } from "pg";
import { validateState, type AppState } from "../src/domain";
import { checkAccountTransferChanges } from "../src/bankTransfers";
import { captureReportEmails } from "./reportQueue";

export type PublicUser = { id: string; email: string; displayName: string; role: "editor" | "viewer" };
export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
type AuditEntity = { type: "expense" | "payment" | "potExpense" | "potTransfer" | "billClosure" | "envelopeMonth" | "advancePayment" | "advanceUse" | "scheduledExpense" | "accountTransfer" | "savingsAssignment" | "potIncome"; month: string; id: string; value: unknown };
export type MonthlyCaptureOptions = { timeZone?: string; now?: Date };
type SaveOptions = MonthlyCaptureOptions & { allowHistoryRewrite?: boolean };
function financialEntities(state: AppState | null): Map<string, AuditEntity> {
  const result = new Map<string, AuditEntity>();
  if (!state) return result;
  const add = (entity: AuditEntity) => result.set(JSON.stringify([entity.type, entity.month, entity.id]), entity);
  for (const month of [state.budget, ...state.archivedBudgets]) {
    for (const value of month.expenses) add({ type: "expense", month: month.id, id: value.id, value });
    for (const value of month.payments) add({ type: "payment", month: month.id, id: value.id, value });
    for (const value of month.potTransfers) add({ type: "potTransfer", month: month.id, id: value.id, value });
    for (const line of month.lines) if (line.monthFinished || line.carryRemainder)
      add({ type: "envelopeMonth", month: month.id, id: line.id, value: {
        id: line.id, date: `${month.id}-01`, monthFinished: !!line.monthFinished, carryRemainder: !!line.carryRemainder,
      } });
    for (const value of month.billClosures) add({ type: "billClosure", month: month.id, id: value.id, value });
  }
  for (const value of state.potIncomes) add({ type: "potIncome", month: value.month, id: value.id, value });
  for (const value of state.potExpenses)
    add({ type: "potExpense", month: value.date.slice(0, 7), id: value.id, value });
  for (const value of state.advancePayments) add({ type: "advancePayment", month: value.receivedMonth, id: value.id, value });
  for (const value of state.advanceUses) add({ type: "advanceUse", month: value.month, id: value.id, value });
  for (const value of state.scheduledExpenses) add({ type: "scheduledExpense", month: value.month, id: value.id, value });
  for (const value of state.savingsAssignments) add({ type: "savingsAssignment", month: value.month, id: value.id, value });
  for (const value of state.accountTransfers) add({ type: "accountTransfer", month: value.month, id: value.id, value });
  return result;
}
export async function writeAudit(client: Pick<PoolClient, "query">, before: AppState | null, after: AppState, actor: PublicUser) {
  const previous = financialEntities(before), next = financialEntities(after);
  for (const key of new Set([...previous.keys(), ...next.keys()])) {
    const old = previous.get(key), fresh = next.get(key), entity = (fresh || old)!;
    if (JSON.stringify(old?.value) === JSON.stringify(fresh?.value)) continue;
    await client.query(
      `INSERT INTO budg_audit
       (actor_user_id,actor_email,actor_display_name,entity_type,entity_id,entity_month,action,revision,before_data,after_data)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb)`,
      [actor.id, actor.email, actor.displayName, entity.type, entity.id, entity.month,
        old ? (fresh ? "updated" : "deleted") : "added", after.revision,
        old ? JSON.stringify(old.value) : null, fresh ? JSON.stringify(fresh.value) : null],
    );
  }
}

/** Capture a month and its audit inside the financial transaction, independently of disk backups. */
export async function captureMonthlyArchives(
  client: Pick<PoolClient, "query">,
  before: AppState | null,
  after: AppState,
  options: MonthlyCaptureOptions = {},
): Promise<string[]> {
  const timeZone = options.timeZone || "Europe/Paris", now = options.now || new Date();
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit" }).formatToParts(now);
  const calendarMonth = `${parts.find((part) => part.type === "year")!.value}-${parts.find((part) => part.type === "month")!.value}`;
  const oldMonths = new Map(before ? [before.budget, ...before.archivedBudgets].map((month) => [month.id, month]) : []);
  const candidates = [after.budget, ...after.archivedBudgets].filter((month) => {
    const old = oldMonths.get(month.id);
    if (month.status === "CLOSED") return old?.status !== "CLOSED";
    if (month.id >= calendarMonth) return false;
    // New-month activity must not replace an older month's provisional evidence.
    const oldPot = before?.potExpenses.filter((expense) => expense.date.slice(0, 7) === month.id) || [];
    const nextPot = after.potExpenses.filter((expense) => expense.date.slice(0, 7) === month.id);
    const related = (state: AppState | null) => [
      state?.potIncomes.filter((entry) => entry.month === month.id) || [],
      state?.savingsAssignments.filter((entry) => entry.month === month.id) || [],
      state?.accountTransfers.filter((entry) => entry.month === month.id) || [],
      state?.advancePayments.filter((payment) => payment.receivedMonth === month.id) || [],
      state?.advanceUses.filter((use) => use.month === month.id) || [],
      state?.scheduledExpenses.filter((entry) => entry.month === month.id || entry.createdMonth === month.id) || [],
    ];
    return JSON.stringify(old) !== JSON.stringify(month) || JSON.stringify(oldPot) !== JSON.stringify(nextPot) ||
      JSON.stringify(related(before)) !== JSON.stringify(related(after));
  });
  if (!candidates.length) return [];
  const audit = (await client.query("SELECT * FROM budg_audit ORDER BY id")).rows;
  const queued: string[] = [];
  for (const month of candidates) {
    const snapshot = {
      format: "BUDG_SERVER_BACKUP", version: 1, kind: "monthly", month: month.id,
      createdAt: now.toISOString(), timeZone, state: after, audit,
    };
    const result = await client.query(
      `INSERT INTO budg_monthly_archives(month,snapshot,source_revision,finalized)
       VALUES ($1,$2::jsonb,$3,$4)
       ON CONFLICT(month) DO UPDATE SET snapshot=EXCLUDED.snapshot,source_revision=EXCLUDED.source_revision,finalized=EXCLUDED.finalized
       WHERE NOT budg_monthly_archives.finalized AND budg_monthly_archives.source_revision < EXCLUDED.source_revision
       RETURNING month`, [month.id, JSON.stringify(snapshot), after.revision, month.status === "CLOSED"],
    );
    if (result.rows[0]) queued.push(month.id);
  }
  return queued;
}

/** Ordinary edits preserve closed internal movements; explicit restores retain their audit trail. */
function checkClosedPotMovements(before: AppState, after: AppState) {
  if (after.potSequence < before.potSequence)
    throw new ApiError(422, "L’ordre comptable enregistré est conservé. Utilisez une restauration explicite pour revenir à une sauvegarde.");
  const months = new Map([after.budget, ...after.archivedBudgets].map((month) => [month.id, month]));
  const movements = (budget: AppState["budget"]) => ({
    envelopeMonths: budget.lines.filter((line) => line.monthFinished || line.carryRemainder)
      .map((line) => ({ id: line.id, monthFinished: !!line.monthFinished, carryRemainder: !!line.carryRemainder })),
    closedOrder: budget.closedOrder,
    transfers: [...budget.potTransfers].sort((a, b) => a.id.localeCompare(b.id)),
    billClosures: [...budget.billClosures].sort((a, b) => a.id.localeCompare(b.id)),
    openings: budget.lines.filter((line) => line.openingPotCents > 0)
      .map((line) => ({ id: line.id, amountCents: line.openingPotCents })).sort((a, b) => a.id.localeCompare(b.id)),
  });
  for (const month of [before.budget, ...before.archivedBudgets]) {
    if (month.status !== "CLOSED") continue;
    const next = months.get(month.id);
    if (!isDeepStrictEqual(before.potIncomes.filter((entry) => entry.month === month.id), after.potIncomes.filter((entry) => entry.month === month.id)))
      throw new ApiError(422, "Les entrées exceptionnelles d’un mois clôturé sont verrouillées.");
    const advances = (state: AppState) => [state.advancePayments.filter((p) => p.receivedMonth === month.id), state.advanceUses.filter((use) => use.month === month.id)];
    if (!isDeepStrictEqual(advances(before), advances(after)))
      throw new ApiError(422, "Les avances et leurs utilisations d’un mois clôturé sont verrouillées.");
    if (next ? !isDeepStrictEqual(movements(month), movements(next)) : month.potTransfers.length || month.billClosures.length || month.lines.some((line) => line.openingPotCents > 0 || line.monthFinished || line.carryRemainder))
      throw new ApiError(422, "Les mouvements d’un mois clôturé sont verrouillés. Utilisez une restauration explicite pour revenir à une sauvegarde.");
  }
  const ordered = (state: AppState) => new Map([
    ...state.potIncomes.map((entry) => [`pot-income:${entry.id}`, entry.order] as const),
    ...state.savingsAssignments.map((entry) => [`savings-assignment:${entry.id}`, entry.order] as const),
    ...state.accountTransfers.map((entry) => [`account-transfer:${entry.id}`, entry.order] as const),
    ...state.potExpenses.map((entry) => [`pot:${entry.id}`, entry.order] as const),
    ...state.advanceUses.map((entry) => [`advance-use:${entry.id}`, entry.order] as const),
    ...[state.budget, ...state.archivedBudgets].flatMap((month) => month.potTransfers.map((entry) => [`transfer:${month.id}:${entry.id}`, entry.order] as const)),
    ...[state.budget, ...state.archivedBudgets].filter((month) => month.closedOrder > 0).map((month) => [`month:${month.id}`, month.closedOrder] as const),
    ...[state.budget, ...state.archivedBudgets].flatMap((month) => month.billClosures.flatMap((closure) => [
      [`bill:${month.id}:${closure.id}`, closure.order] as const,
      ...(closure.reopened ? [[`bill-reopened:${month.id}:${closure.id}`, closure.reopened.order] as const] : []),
    ])),
  ]);
  const previousOrders = ordered(before);
  const nextOrders = ordered(after);
  for (const [key, order] of previousOrders) {
    if (nextOrders.has(key) && nextOrders.get(key) !== order)
      throw new ApiError(422, "L’ordre d’un mouvement enregistré est conservé. Utilisez une restauration explicite pour revenir à une sauvegarde.");
  }
  for (const [key, order] of nextOrders) {
    if (!previousOrders.has(key) && order <= before.potSequence)
      throw new ApiError(422, "Un nouveau mouvement doit suivre le dernier ordre comptable enregistré.");
  }
  const finances = (line: AppState["budget"]["lines"][number] | undefined) => line && ({
    kind: line.kind, expenseGroup: line.expenseGroup, allocationType: line.allocationType,
    customPercentages: line.customPercentages, plannedCents: line.plannedCents,
    carryRemainder: !!line.carryRemainder, monthFinished: !!line.monthFinished,
    shares: line.shares, openingShares: line.openingShares, openingPotCents: line.openingPotCents, settled: line.settled,
  });
  for (const month of [before.budget, ...before.archivedBudgets]) {
    const next = months.get(month.id);
    for (const closure of month.billClosures) {
      const following = next?.billClosures.find((entry) => entry.id === closure.id);
      const { reopened: wasReopened, ...original } = closure;
      const { reopened: isReopened, ...followingOriginal } = following || {};
      if (!following || !isDeepStrictEqual(original, followingOriginal) || (wasReopened && !isDeepStrictEqual(wasReopened, isReopened)))
        throw new ApiError(422, "La trace d’une clôture de facture est conservée. Rouvrez la facture pour la corriger.");
      if (!wasReopened && !isReopened) {
        const sameLine = isDeepStrictEqual(finances(month.lines.find((line) => line.id === closure.lineId)), finances(next!.lines.find((line) => line.id === closure.lineId)));
        const sameExpenses = isDeepStrictEqual(month.expenses.filter((entry) => entry.lineId === closure.lineId), next!.expenses.filter((entry) => entry.lineId === closure.lineId));
        const sameTransfers = isDeepStrictEqual(month.potTransfers.filter((entry) => entry.lineId === closure.lineId), next!.potTransfers.filter((entry) => entry.lineId === closure.lineId));
        if (!sameLine || !sameExpenses || !sameTransfers)
          throw new ApiError(422, "Cette facture est clôturée. Rouvrez-la avant de modifier ses montants ou ses paiements.");
      }
    }
  }
}

export async function saveBudget(pool: Pool, raw: unknown, expectedRevision: number, actor: PublicUser, options: SaveOptions = {}): Promise<AppState> {
  if (actor.role !== "editor") throw new ApiError(403, "Ce compte dispose d’un accès en lecture seule.");
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0 || expectedRevision >= Number.MAX_SAFE_INTEGER)
    throw new ApiError(422, "Révision de sauvegarde invalide.");
  let next: AppState;
  try {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error();
    next = validateState({ ...raw, revision: expectedRevision + 1 });
  } catch {
    throw new ApiError(422, "Le budget est invalide. Aucune donnée n’a été remplacée.");
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // Also serializes the first write, when no state row exists yet.
    await client.query("SELECT pg_advisory_xact_lock($1)", [1112884295]);
    const current = await client.query("SELECT revision,data FROM budg_state WHERE id=1 FOR UPDATE");
    const row = current.rows[0];
    if (Number(row?.revision || 0) !== expectedRevision)
      throw new ApiError(409, "Le budget a changé sur un autre appareil. Rechargez-le avant de continuer.");
    if (Number(row?.data.version) >= 8 && (raw as { version?: unknown }).version !== 13 && !options.allowHistoryRewrite)
      throw new ApiError(409, "Une nouvelle version de BUDG est disponible. Rechargez la page avant de modifier le budget.");
    const before = row ? validateState(row.data) : null;
    if (before && !options.allowHistoryRewrite) {
      checkClosedPotMovements(before, next);
      try { checkAccountTransferChanges(before, next); } catch (error) { throw new ApiError(422, error instanceof Error ? error.message : "Virement invalide."); }
    }
    if (before) await client.query(
      "INSERT INTO budg_backups(id,revision,data) VALUES ($1,$2,$3::jsonb)",
      [randomUUID(), before.revision, JSON.stringify(before)],
    );
    await client.query(
      `INSERT INTO budg_state(id,revision,data) VALUES (1,$1,$2::jsonb)
       ON CONFLICT(id) DO UPDATE SET revision=EXCLUDED.revision,data=EXCLUDED.data,updated_at=now()`,
      [next.revision, JSON.stringify(next)],
    );
    await writeAudit(client, before, next, actor);
    await captureMonthlyArchives(client, before, next, options);
    await captureReportEmails(client, before, next, options);
    await client.query(
      `DELETE FROM budg_backups WHERE id IN
       (SELECT id FROM budg_backups ORDER BY revision DESC,created_at DESC,id DESC OFFSET 20)`,
    );
    await client.query("COMMIT");
    return next;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally { client.release(); }
}

import { useId, useMemo, useState } from "react";
import { AppState, bankAllocationKey, bankAllocationLabel, euro, monthLabel } from "./domain";
import { displayDate } from "./ui";
import "./history-journal.css";

export type HistoryJournalEntry = {
  id: string;
  date: string;
  month: string;
  monthLabel: string;
  envelopeKey: string;
  envelopeLabel: string;
  description: string;
  amountCents: number;
  source: "envelope" | "pot" | "transfer" | "billRelease" | "billReopen" | "advanceUse" | "bankTransfer" | "potIncome";
};
const internalEntry = (entry: HistoryJournalEntry) => entry.source === "bankTransfer" || entry.source === "transfer" || entry.source === "billRelease" || entry.source === "billReopen" || entry.source === "advanceUse";

/** Internal transfers stay distinct from spending; contributions are managed in Versements. */
export function historyJournalEntries(state: AppState): HistoryJournalEntry[] {
  const budgets = [state.budget, ...state.archivedBudgets];
  const monthLabels = new Map(budgets.map((budget) => [budget.id, budget.label]));
  const entries: HistoryJournalEntry[] = [];
  for (const budget of budgets) {
    const names = new Map(budget.lines.map((line) => [line.id, line.name]));
    for (const expense of budget.expenses) {
      entries.push({
        id: `${budget.id}:envelope:${expense.id}`,
        date: expense.date,
        month: budget.id,
        monthLabel: budget.label,
        envelopeKey: `envelope:${expense.lineId}`,
        envelopeLabel: names.get(expense.lineId) || "Ancienne enveloppe",
        description: expense.description || "Paiement enregistré",
        amountCents: expense.amountCents,
        source: "envelope",
      });
    }
    for (const transfer of budget.potTransfers) {
      entries.push({
        id: `${budget.id}:transfer:${transfer.id}`,
        date: transfer.date,
        month: budget.id,
        monthLabel: budget.label,
        envelopeKey: `envelope:${transfer.lineId}`,
        envelopeLabel: names.get(transfer.lineId) || "Ancienne enveloppe",
        description: transfer.note || "Renfort depuis le pot commun",
        amountCents: transfer.amountCents,
        source: "transfer",
      });
    }
    for (const closure of budget.billClosures) {
      const isBill = budget.lines.find(line => line.id === closure.lineId)?.kind === "FIXED";
      const common = {
        month: budget.id, monthLabel: budget.label, envelopeKey: `envelope:${closure.lineId}`,
        envelopeLabel: names.get(closure.lineId) || "Ancienne enveloppe", amountCents: closure.amountCents,
      };
      entries.push({ ...common, id: `${budget.id}:bill:${closure.id}`, date: closure.date,
        description: isBill ? "Surplus de facture vers le pot commun" : "Surplus de budget vers le pot commun", source: "billRelease" });
      if (closure.reopened) entries.push({ ...common, id: `${budget.id}:bill-reopen:${closure.id}`, date: closure.reopened.date,
        description: isBill ? "Réouverture de facture depuis le pot commun" : "Réouverture de budget depuis le pot commun", source: "billReopen" });
    }
  }
  for (const expense of state.potExpenses) {
    const month = expense.date.slice(0, 7);
    entries.push({
      id: `pot:${expense.id}`,
      date: expense.date,
      month,
      monthLabel: monthLabels.get(month) || monthLabel(month),
      envelopeKey: "pot",
      envelopeLabel: "Pot commun",
      description: expense.description,
      amountCents: expense.amountCents,
      source: "pot",
    });
  }
  for (const use of state.advanceUses) entries.push({ id: `advance-use:${use.id}`, date: use.date, month: use.month,
    monthLabel: monthLabels.get(use.month) || monthLabel(use.month), envelopeKey: "advance", envelopeLabel: "Avance du mois prochain",
    description: use.note || "Avance rendue disponible dans le pot commun", amountCents: use.amountCents, source: "advanceUse" });
  for (const transfer of state.accountTransfers) {
    const budget = budgets.find((budget) => budget.id === transfer.month)!;
    for (const allocation of transfer.allocations) entries.push({
      id: `bank:${transfer.id}:${bankAllocationKey(allocation)}`, date: transfer.date, month: transfer.month,
      monthLabel: budget.label, envelopeKey: allocation.pot ? "pot" : allocation.advanceId ? `advance:${allocation.advanceId}` : `envelope:${allocation.lineId}`,
      envelopeLabel: bankAllocationLabel(state, allocation, transfer.month),
      description: `${transfer.direction === "TO_SAVINGS" ? "Compte carte → Livret" : "Livret → Compte carte"}${transfer.note ? ` · ${transfer.note}` : ""}`,
      amountCents: allocation.amountCents, source: "bankTransfer",
    });
  }
  for (const assignment of state.savingsAssignments) for (const allocation of assignment.allocations) entries.push({
    id: `savings-assignment:${assignment.id}:${allocation.lineId}`, date: assignment.date, month: assignment.month,
    monthLabel: monthLabels.get(assignment.month) || monthLabel(assignment.month), envelopeKey: `envelope:${allocation.lineId}`,
    envelopeLabel: bankAllocationLabel(state, allocation, assignment.month),
    description: "Avance affectée à la réserve sur le livret · aucun virement bancaire", amountCents: allocation.amountCents, source: "bankTransfer",
  });
  for (const income of state.potIncomes) entries.push({
    id: `pot-income:${income.id}`, date: income.date, month: income.month, monthLabel: monthLabels.get(income.month) || monthLabel(income.month),
    envelopeKey: "pot", envelopeLabel: "Pot commun", description: income.description, amountCents: income.amountCents, source: "potIncome",
  });
  return entries.sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
}

const normalize = (value: string) => value.normalize("NFD")
  .replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("fr").trim();

export function filterHistoryJournal(
  entries: HistoryJournalEntry[],
  filters: { search?: string; month?: string; envelope?: string; kind?: string } = {},
) {
  const query = normalize(filters.search || "");
  return entries.filter((entry) =>
    (!filters.month || entry.month === filters.month) &&
    (!filters.envelope || entry.envelopeKey === filters.envelope) &&
    (!filters.kind || (filters.kind === "transfers" ? internalEntry(entry) : filters.kind === "incomes" ? entry.source === "potIncome" : !internalEntry(entry) && entry.source !== "potIncome")) &&
    (!query || normalize(`${entry.description} ${entry.envelopeLabel} ${internalEntry(entry) ? "transfert interne pot commun" : ""}`).includes(query)),
  );
}

const PAGE_SIZE = 10;

export function HistoryJournal({ state }: { state: AppState }) {
  const titleId = useId();
  const [search, setSearch] = useState("");
  const [month, setMonth] = useState("");
  const [envelope, setEnvelope] = useState("");
  const [kind, setKind] = useState("");
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const entries = useMemo(() => historyJournalEntries(state), [state]);
  const months = useMemo(() => {
    const options = new Map([state.budget, ...state.archivedBudgets]
      .map((budget) => [budget.id, budget.label]));
    for (const entry of entries) options.set(entry.month, entry.monthLabel);
    return [...options].sort(([a], [b]) => b.localeCompare(a));
  }, [state, entries]);
  const envelopes = useMemo(() => {
    const options = new Map<string, Set<string>>();
    for (const entry of entries) {
      if (!options.has(entry.envelopeKey)) options.set(entry.envelopeKey, new Set());
      options.get(entry.envelopeKey)!.add(entry.envelopeLabel);
    }
    return [...options].map(([key, names]) => ({ key, label: [...names].join(" / ") }))
      .sort((a, b) => a.label.localeCompare(b.label, "fr"));
  }, [entries]);
  const rows = filterHistoryJournal(entries, { search, month, envelope, kind });
  const totalCents = rows.reduce((sum, entry) => sum + (internalEntry(entry) || entry.source === "potIncome" ? 0 : entry.amountCents), 0);
  const receivedCents = rows.filter((entry) => entry.source === "potIncome").reduce((sum, entry) => sum + entry.amountCents, 0);
  const transferredCents = rows.reduce((sum, entry) => sum + (internalEntry(entry) ? entry.amountCents : 0), 0);
  const visibleRows = rows.slice(0, visibleCount);
  return (
    <section className="panel history-journal" aria-labelledby={titleId}>
      <div className="history-journal-header">
        <div>
          <h2 id={titleId}>Journal des opérations</h2>
          <p>Retrouvez les dépenses, les transferts du pot et les virements du livret.</p>
        </div>
        <p className="history-journal-total" aria-live="polite" aria-atomic="true">
          <span>{rows.length} {rows.length === 1 ? "opération" : "opérations"} · Dépenses filtrées</span>
          <strong>{euro(totalCents)}</strong>
          {receivedCents > 0 && <span>Entrées exceptionnelles : {euro(receivedCents)}</span>}
          {transferredCents > 0 && <span>Transferts internes : {euro(transferredCents)}</span>}
        </p>
      </div>
      <div className="history-journal-filters">
        <label className="history-journal-field">
          Rechercher
          <input type="search" aria-label="Rechercher dans le journal des opérations"
            placeholder="Libellé ou enveloppe…" value={search}
            onChange={(event) => { setSearch(event.target.value); setVisibleCount(PAGE_SIZE); }} />
        </label>
        <label className="history-journal-field">
          Mois
          <select aria-label="Filtrer le journal par mois" value={month}
            onChange={(event) => { setMonth(event.target.value); setVisibleCount(PAGE_SIZE); }}>
            <option value="">Tous</option>
            {months.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <label className="history-journal-field">
          Enveloppe
          <select aria-label="Filtrer le journal par enveloppe" value={envelope}
            onChange={(event) => { setEnvelope(event.target.value); setVisibleCount(PAGE_SIZE); }}>
            <option value="">Toutes</option>
            {envelopes.map(({ key, label }) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>
        <label className="history-journal-field">
          Nature
          <select aria-label="Filtrer le journal par nature" value={kind}
            onChange={(event) => { setKind(event.target.value); setVisibleCount(PAGE_SIZE); }}>
            <option value="">Tout</option>
            <option value="expenses">Dépenses</option>
            <option value="incomes">Entrées exceptionnelles</option>
            <option value="transfers">Transferts internes</option>
          </select>
        </label>
      </div>
      {visibleRows.length ? (
        <ol className="history-journal-list">
          {visibleRows.map((entry) => (
            <li className="history-journal-entry" key={entry.id}>
              <div className="history-journal-copy">
                <strong>{entry.description}</strong>
                <div className="history-journal-meta">
                  <time dateTime={entry.date}>{displayDate(entry.date)}</time>
                  <span className={entry.source === "pot" ? "history-journal-pot" : ""}>
                    {entry.source === "bankTransfer" ? entry.envelopeLabel : (entry.source === "billRelease" || entry.source === "advanceUse") ? `${entry.envelopeLabel} → Pot commun` : internalEntry(entry) ? `Pot commun → ${entry.envelopeLabel}` : entry.envelopeLabel}
                  </span>
                  {entry.source === "potIncome" && <span className="badge green">Entrée exceptionnelle</span>}
                  {internalEntry(entry) && <span className="pot-transfer-tag">Transfert interne</span>}
                </div>
              </div>
              <strong className={`history-journal-amount${entry.source === "potIncome" ? " text-green" : ""}`}>{internalEntry(entry) ? "↔" : entry.source === "potIncome" ? "+" : "−"}{euro(entry.amountCents)}</strong>
            </li>
          ))}
        </ol>
      ) : (
        <p className="history-journal-empty" role="status">
          {entries.length ? "Aucune opération ne correspond à ces filtres." : "Aucune opération enregistrée."}
        </p>
      )}
      {rows.length > PAGE_SIZE && (
        <div className="history-journal-footer">
          <span>{visibleRows.length} sur {rows.length} opérations affichées</span>
          {visibleRows.length < rows.length && (
            <button type="button" className="secondary" onClick={() => setVisibleCount((count) => count + PAGE_SIZE)}>
              Afficher la suite
            </button>
          )}
        </div>
      )}
    </section>
  );
}

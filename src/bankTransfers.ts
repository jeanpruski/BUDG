import { AccountTransfer, AppState, accountBalance, bankAccounts, budgetSummary, keepsReserve, nextPotOrder, today, validateState } from "./domain";
import { uid } from "./store";

/** Applied on both client and server: old bank entries are immutable; corrections append their inverse. */
export function checkAccountTransferChanges(before: AppState, after: AppState) {
  const encode = (entry: AccountTransfer) => JSON.stringify(entry);
  for (const old of before.accountTransfers) {
    if (!after.accountTransfers.some((entry) => entry.id === old.id && encode(entry) === encode(old)))
      throw new Error("Un virement confirmé est conservé. Annulez sa saisie pour le corriger.");
  }
  let working = { ...after, accountTransfers: [...before.accountTransfers] };
  for (const entry of after.accountTransfers.filter((entry) => !before.accountTransfers.some((old) => old.id === entry.id)).sort((a, b) => a.order - b.order)) {
    if (entry.month !== before.budget.id || before.budget.status !== "ACTIVE" || entry.order <= before.potSequence)
      throw new Error("Les virements doivent être enregistrés dans le mois ouvert et suivre les opérations existantes.");
    if (entry.direction === "TO_SAVINGS" && !entry.reversalOf) {
      const positions = bankAccounts(working);
      // A backdated confirmation cannot place money received later. Current limits also
      // keep funds needed for announced debits on the card account.
      const datedBudget = { ...after.budget,
        payments: after.budget.payments.filter((payment) => payment.date <= entry.date),
        expenses: after.budget.expenses.filter((expense) => expense.date <= entry.date),
        potTransfers: after.budget.potTransfers.filter((transfer) => transfer.date <= entry.date),
        billClosures: after.budget.billClosures.filter((closure) => closure.date <= entry.date).map((closure) =>
          closure.reopened && closure.reopened.date > entry.date ? { ...closure, reopened: undefined } : closure),
      };
      const datedLines = budgetSummary(datedBudget).lines;
      for (const allocation of entry.allocations) {
        const line = after.budget.lines.find((line) => line.id === allocation.lineId);
        const position = positions.lines.find((line) => line.id === allocation.lineId);
        const availableAtDate = datedLines.find((line) => line.id === allocation.lineId)?.available ?? 0;
        if (!line || !keepsReserve(line) || !position || allocation.amountCents > position.toPlaceCents || allocation.amountCents > availableAtDate - position.savedCents)
          throw new Error("Ce montant dépasse la réserve financée disponible à placer. Les paiements prévus restent sur le compte carte.");
      }
      const amount = entry.allocations.reduce((sum, allocation) => sum + allocation.amountCents, 0);
      const datedState = { ...working, budget: datedBudget,
        advancePayments: working.advancePayments.filter((payment) => payment.date <= entry.date),
        potExpenses: working.potExpenses.filter((expense) => expense.date <= entry.date),
      };
      if (amount > Math.min(positions.checkingCents, accountBalance(datedState) - positions.savingsCents))
        throw new Error("Le compte carte ne contient pas assez d’argent disponible pour ce virement.");
    }
    working = { ...working, accountTransfers: [...working.accountTransfers, entry] };
  }
}

export function saveAccountTransfer(state: AppState, input: Omit<AccountTransfer, "order" | "month" | "reversalOf">): AppState {
  const entry: AccountTransfer = { ...input, month: state.budget.id, order: nextPotOrder(state) };
  const next = validateState({ ...state, potSequence: entry.order, accountTransfers: [...state.accountTransfers, entry] });
  checkAccountTransferChanges(state, next);
  return next;
}

export function reverseAccountTransfer(state: AppState, id: string): AppState {
  const original = state.accountTransfers.find((entry) => entry.id === id);
  if (!original || original.month !== state.budget.id || original.reversalOf || state.accountTransfers.some((entry) => entry.reversalOf === id))
    throw new Error("Ce virement ne peut plus être annulé dans ce mois.");
  const date = [today(), `${state.budget.id}-${String(new Date(Number(state.budget.id.slice(0, 4)), Number(state.budget.id.slice(5)), 0).getDate())}`].sort()[0];
  const entry: AccountTransfer = { ...original, id: uid(), date, direction: original.direction === "TO_SAVINGS" ? "TO_CHECKING" : "TO_SAVINGS",
    note: "Annulation de la saisie", reversalOf: id, order: nextPotOrder(state) };
  const next = validateState({ ...state, potSequence: entry.order, accountTransfers: [...state.accountTransfers, entry] });
  checkAccountTransferChanges(state, next);
  return next;
}

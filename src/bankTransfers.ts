import { AccountTransfer, AppState, accountBalance, bankAccounts, bankAllocationKey, monthLabel, assignSavingsAtMonthOpen, nextMonth, stateSchema, potSummary, budgetSummary, keepsReserve, nextPotOrder, today, validateState } from "./domain";
import { uid } from "./store";
import { earlyReturnPlan } from "./futureBudget";

function earlyAllocations(plan: NonNullable<ReturnType<typeof earlyReturnPlan>>, amountCents: number) {
  if (!Number.isSafeInteger(amountCents) || amountCents < 1 || amountCents > plan.toReturnCents)
    throw new Error("Vérifiez le montant encore à rapatrier pour le mois prochain.");
  let remaining = amountCents;
  return plan.sources.flatMap((source) => {
    const amount = Math.min(remaining, source.amountCents);
    remaining -= amount;
    return amount ? [{ ...source, amountCents: amount }] : [];
  });
}

export function saveEarlyReturn(state: AppState, amountCents: number, date: string) {
  const plan = earlyReturnPlan(state);
  if (!plan || plan.date !== date) throw new Error("Le rapatriement anticipé n’est plus disponible. Actualisez la vue d’ensemble.");
  return saveAccountTransfer(state, { id: uid(), direction: "TO_CHECKING", date, earlyFor: plan.month,
    allocations: earlyAllocations(plan, amountCents), note: `Rapatriement anticipé pour ${monthLabel(plan.month)}` });
}

/** Applied on both client and server: old bank entries are immutable; corrections append their inverse. */
export function checkAccountTransferChanges(before: AppState, after: AppState) {
  const encode = (entry: AccountTransfer) => JSON.stringify(entry);
  for (const old of before.accountTransfers) {
    if (!after.accountTransfers.some((entry) => entry.id === old.id && encode(entry) === encode(old)))
      throw new Error("Un virement confirmé est conservé. Annulez sa saisie pour le corriger.");
  }
  for (const old of before.savingsAssignments) {
    if (!after.savingsAssignments.some((entry) => entry.id === old.id && JSON.stringify(entry) === JSON.stringify(old)))
      throw new Error("Une affectation du livret enregistrée à l’ouverture du mois est conservée.");
  }
  const addedAssignments = after.savingsAssignments.filter((entry) => !before.savingsAssignments.some((old) => old.id === entry.id));
  const opening = before.budget.status === "CLOSED" && after.budget.id === nextMonth(before.budget.id);
  if (addedAssignments.length && !opening) throw new Error("Les réserves issues des avances sont affectées uniquement à l’ouverture du mois.");
  if (opening) {
    const expected = assignSavingsAtMonthOpen({ ...after, accountTransfers: before.accountTransfers, savingsAssignments: before.savingsAssignments, potSequence: before.potSequence });
    const expectedAdded = expected.savingsAssignments.filter((entry) => !before.savingsAssignments.some((old) => old.id === entry.id));
    if (JSON.stringify(addedAssignments) !== JSON.stringify(stateSchema.shape.savingsAssignments.parse(expectedAdded))) throw new Error("L’affectation des avances aux réserves ne correspond pas au financement du nouveau mois.");
  }
  let working = { ...after, accountTransfers: [...before.accountTransfers] };
  const added = after.accountTransfers.filter((entry) => !before.accountTransfers.some((old) => old.id === entry.id)).sort((a, b) => a.order - b.order);
  for (const entry of added) {
    if (entry.earlyFor) {
      const expectedMonth = before.budget.status === "CLOSED" ? nextMonth(before.budget.id) : before.budget.id;
      if (added.length !== 1 || entry.month !== expectedMonth || entry.order <= before.potSequence ||
          before.budget.id !== after.budget.id || before.budget.status !== after.budget.status || entry.date !== today())
        throw new Error("Ce virement anticipé doit être confirmé le dernier jour du mois.");
      if (entry.reversalOf) {
        if (!before.accountTransfers.some((old) => old.id === entry.reversalOf && old.earlyFor === entry.earlyFor))
          throw new Error("Rapatriement à annuler introuvable.");
      } else {
        const plan = earlyReturnPlan(before);
        if (!plan || plan.month !== entry.earlyFor) throw new Error("Aucun rapatriement anticipé à effectuer.");
        const expected = earlyAllocations(plan, entry.allocations.reduce((total, a) => total + a.amountCents, 0));
        if (expected.length !== entry.allocations.length || expected.some((part, i) =>
          bankAllocationKey(part) !== bankAllocationKey(entry.allocations[i]) || part.amountCents !== entry.allocations[i].amountCents))
          throw new Error("Répartition du rapatriement anticipé invalide.");
      }
      continue;
    }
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
        if (allocation.pot) {
          const datedPot = potSummary({ ...working, budget: datedBudget, potIncomes: after.potIncomes.filter((income) => income.date <= entry.date), potExpenses: after.potExpenses.filter((expense) => expense.date <= entry.date), advanceUses: after.advanceUses.filter((use) => use.date <= entry.date) });
          if (allocation.amountCents > positions.pot.toPlaceCents || allocation.amountCents > datedPot.availableCents - positions.pot.savedCents)
            throw new Error("Ce montant dépasse le pot commun disponible à placer à cette date.");
          continue;
        }
        if (allocation.advanceId) {
          const advance = after.advancePayments.find((advance) => advance.id === allocation.advanceId);
          const position = positions.advances.find((advance) => advance.id === allocation.advanceId);
          const datedAvailable = advance ? advance.amountCents - after.advanceUses.filter((use) => use.advanceId === advance.id && use.date <= entry.date).reduce((sum, use) => sum + use.amountCents, 0) : 0;
          if (!advance || !position || advance.date > entry.date || allocation.amountCents > position.toPlaceCents || allocation.amountCents > datedAvailable - position.savedCents)
            throw new Error("Ce montant dépasse l’avance reçue encore disponible à placer pour le mois prochain.");
          continue;
        }
        const line = after.budget.lines.find((line) => line.id === allocation.lineId);
        const position = positions.lines.find((line) => line.id === allocation.lineId);
        const availableAtDate = datedLines.find((line) => line.id === allocation.lineId)?.available ?? 0;
        if (!line || !keepsReserve(line) || !position || allocation.amountCents > position.toPlaceCents || allocation.amountCents > availableAtDate - position.savedCents)
          throw new Error("Ce montant dépasse la réserve financée disponible à placer. Les paiements prévus restent sur le compte carte.");
      }
      const amount = entry.allocations.reduce((sum, allocation) => sum + allocation.amountCents, 0);
      const datedState = { ...working, budget: datedBudget,
        advancePayments: working.advancePayments.filter((payment) => payment.date <= entry.date),
        potIncomes: working.potIncomes.filter((income) => income.date <= entry.date),
        potExpenses: working.potExpenses.filter((expense) => expense.date <= entry.date),
      };
      if (amount > Math.min(positions.checkingCents, accountBalance(datedState) - positions.savingsCents))
        throw new Error("Le compte carte ne contient pas assez d’argent disponible pour ce virement.");
    }
    working = { ...working, accountTransfers: [...working.accountTransfers, entry] };
  }
}

export function saveAccountTransfer(state: AppState, input: Omit<AccountTransfer, "order" | "month" | "reversalOf">): AppState {
  const month = input.earlyFor && state.budget.status === "CLOSED" ? input.earlyFor : state.budget.id;
  const entry: AccountTransfer = { ...input, month, order: nextPotOrder(state) };
  const next = validateState({ ...state, potSequence: entry.order, accountTransfers: [...state.accountTransfers, entry] });
  checkAccountTransferChanges(state, next);
  return next;
}

export function canReverseAccountTransfer(state: AppState, entry: AccountTransfer) {
  return (state.budget.status === "ACTIVE" && entry.month === state.budget.id) ||
    (state.budget.status === "CLOSED" && entry.earlyFor === nextMonth(state.budget.id) && entry.month === entry.earlyFor && entry.date === today());
}

export function reverseAccountTransfer(state: AppState, id: string): AppState {
  const original = state.accountTransfers.find((entry) => entry.id === id);
  if (!original || !canReverseAccountTransfer(state, original) || original.reversalOf || state.accountTransfers.some((entry) => entry.reversalOf === id))
    throw new Error("Ce virement ne peut plus être annulé dans ce mois.");
  const date = [today(), `${state.budget.id}-${String(new Date(Number(state.budget.id.slice(0, 4)), Number(state.budget.id.slice(5)), 0).getDate())}`].sort()[0];
  const entry: AccountTransfer = { ...original, id: uid(), date, earlyFor: date === original.date ? original.earlyFor : undefined, direction: original.direction === "TO_SAVINGS" ? "TO_CHECKING" : "TO_SAVINGS",
    note: "Annulation de la saisie", reversalOf: id, order: nextPotOrder(state) };
  const next = validateState({ ...state, potSequence: entry.order, accountTransfers: [...state.accountTransfers, entry] });
  checkAccountTransferChanges(state, next);
  return next;
}

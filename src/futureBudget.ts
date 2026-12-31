import { AccountTransfer, today, lastDayOfMonth, AppState, advanceSummary, advanceSavingsPositions, amountForMonth, nextMonth, sharesFor, bankAccounts, savingsPositions, isMortgage, keepsReserve } from "./domain";
import { membersForMonth, projectNextMonth } from "./store";

/** Plans stay separate from actual receipts and never change the current month. */
export function nextMonthForecast(state: AppState) {
  const month = nextMonth(state.budget.id);
  const people = membersForMonth(state, month);
  const advances = advanceSummary(state, month);
  const lines = state.budget.lines.map((line) => {
    const plannedCents = amountForMonth(line, month);
    return { ...line, plannedCents,
      shares: sharesFor(plannedCents, line.allocationType, people, line.customPercentages) };
  });
  const members = people.map((member) => {
    const expectedCents = lines.reduce((sum, line) => sum + line.shares.find((share) => share.memberId === member.id)!.amountCents, 0);
    const payments = advances.payments.filter((payment) => payment.memberId === member.id);
    const advanceCents = payments.reduce((sum, payment) => sum + payment.amountCents, 0);
    const usedCents = payments.reduce((sum, payment) => sum + payment.usedCents, 0);
    const availableCents = advanceCents - usedCents;
    const remainingCents = Math.max(0, expectedCents - availableCents);
    return { ...member, expectedCents, advanceCents, usedCents, availableCents, remainingCents,
      personalRemainderCents: member.incomeCents - advanceCents - remainingCents };
  });
  return { month, members, lines, advances,
    scheduledExpenses: state.scheduledExpenses.filter((entry) => entry.month === month),
    preparedIncomes: state.incomeHistory.some((income) => income.effectiveFrom === month),
    plannedCents: lines.reduce((sum, line) => sum + line.plannedCents, 0),
    plannedPaymentsCents: lines.filter((line) => line.kind !== "RESERVE" || isMortgage(line)).reduce((sum, line) => sum + line.plannedCents, 0),
    plannedReservesCents: lines.filter((line) => line.kind === "RESERVE" && !isMortgage(line)).reduce((sum, line) => sum + line.plannedCents, 0),
    remainingCents: members.reduce((sum, member) => sum + member.remainingCents, 0),
  };
}


/** A preview only: no bank transfer or savings reassignment is recorded here. */
export function nextMonthBankPlan(state: AppState) {
  const forecast = nextMonthForecast(state);
  const projected = projectNextMonth(state);
  const accounts = bankAccounts(projected);
  const previous = savingsPositions(state);
  const parked = advanceSavingsPositions(state);
  const parkedCents = forecast.advances.payments.reduce((total, advance) => total + (parked.get(advance.id) ?? 0), 0);
  // Only count new provisions still on savings after the suggested return.
  const retainedCents = accounts.lines.reduce((total, line) => total + Math.max(0,
    line.savedCents - line.toReturnCents - (previous.get(line.id) ?? 0)
  ), 0);
  const plannedReservesCents = projected.budget.lines.filter((line) => keepsReserve(line) && !isMortgage(line))
    .reduce((sum, line) => sum + line.plannedCents, 0);
  return { month: forecast.month, parkedCents, retainedCents, toReturnCents: accounts.toReturnCents,
    mortgageReturnCents: accounts.mortgageReturnCents,
    remainingCents: forecast.remainingCents, receivedCents: forecast.advances.availableCents,
    plannedPaymentsCents: forecast.plannedCents - plannedReservesCents, plannedReservesCents,
    preparedIncomes: forecast.preparedIncomes };
}

/** Only return money already on the livret for the coming month. Before opening,
 * the mortgage is still part of the parked advances, not yet a line allocation. */
export function earlyReturnPlan(state: AppState, date = today()) {
  const calendar = date.slice(0, 7), month = nextMonth(calendar);
  if (date !== lastDayOfMonth(calendar)) return null;
  const opened = state.budget.id === month && state.budget.status === "ACTIVE" &&
    state.archivedBudgets.some((budget) => budget.id === calendar);
  if (!opened && state.budget.id !== calendar) return null;
  const accounts = bankAccounts(state);
  const sources: AccountTransfer["allocations"] = [];
  let mortgageReturnCents = 0;
  if (opened) {
    for (const line of accounts.lines) {
      if (line.toReturnCents > 0) sources.push({ lineId: line.id, amountCents: line.toReturnCents });
    }
    for (const advance of accounts.advances) {
      if (advance.month === month && advance.toReturnCents > 0)
        sources.push({ advanceId: advance.id, amountCents: advance.toReturnCents });
    }
    mortgageReturnCents = accounts.mortgageReturnCents;
  } else {
    const forecast = nextMonthBankPlan(state);
    let remaining = accounts.futureSavingsCents - forecast.retainedCents;
    for (const advance of accounts.advances) {
      if (advance.month !== month || advance.toReturnCents > 0) continue;
      const amountCents = Math.min(remaining, advance.savedCents);
      if (amountCents > 0) sources.push({ advanceId: advance.id, amountCents });
      remaining -= amountCents;
    }
    mortgageReturnCents = forecast.mortgageReturnCents;
  }
  const toReturnCents = sources.reduce((sum, part) => sum + part.amountCents, 0);
  return toReturnCents > 0 ? { date, month, sources, toReturnCents,
    mortgageReturnCents: Math.min(toReturnCents, mortgageReturnCents) } : null;
}

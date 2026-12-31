import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppState, bankAccounts, budgetSummary, euro } from "./domain";
import { checkAccountTransferChanges, saveAccountTransfer } from "./bankTransfers";
import { nextMonthBankPlan } from "./futureBudget";
import { applyDueScheduledPayments } from "./scheduledPayments";
import { closeMonth, configureHousehold, finishEnvelopeMonth, initialState, saveAdvancePayment, saveExpense, saveLine, saveLineAmount, savePayment, saveScheduledExpense, startNextMonth } from "./store";
import { MonthlyIncomeForm } from "./forms";
import { BankTransferForm } from "./BankTransferForm";

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2027-01-03T12:00:00+01:00")); });
afterEach(() => vi.useRealTimers());

function december(parked = 180000, saveBuffer = true) {
  const base = configureHousehold(initialState("2026-12"), ["Camille", "Alex"], [300000, 300000], "2026-12");
  let s: AppState = { ...base, budget: { ...base.budget, lines: [] } };
  s = saveLine(s, { id: "daily", name: "Courses", kind: "VARIABLE", expenseGroup: "DAILY_LIFE", plannedCents: 60000 });
  s = saveLine(s, { id: "credit", name: "Prêt immobilier", kind: "RESERVE", expenseGroup: "HOUSING", plannedCents: 20000 });
  s = saveLine(s, { id: "tax", name: "Taxe foncière", kind: "RESERVE", expenseGroup: "HOUSING", plannedCents: 20000 });
  s = saveLineAmount(s, "credit", 100000, "2027-01", "FROM_MONTH");
  for (const member of budgetSummary(s.budget).balances) {
    s = savePayment(s, { id: member.id, memberId: member.id, amountCents: member.remaining, date: "2026-12-01", note: "" });
    s = saveAdvancePayment(s, { id: "advance-" + member.id, memberId: member.id, amountCents: 90000, receivedMonth: "2026-12", month: "2027-01", date: "2026-12-23", note: "" });
  }
  s = finishEnvelopeMonth(s, "credit");
  return saveAccountTransfer(s, { id: "park", date: "2026-12-23", direction: "TO_SAVINGS", note: "", allocations: [
    { lineId: "tax", amountCents: 20000 },
    ...(saveBuffer ? [{ lineId: "credit", amountCents: 20000 }] : []),
    ...s.advancePayments.flatMap((advance, i) => parked > i * 90000 ? [{ advanceId: advance.id, amountCents: Math.min(90000, parked - i * 90000) }] : []),
  ] });
}
const open = (s: AppState) => startNextMonth(closeMonth(s));
const form = (state: AppState) => renderToStaticMarkup(<BankTransferForm state={state} direction="TO_CHECKING" busy={false} submit={vi.fn()} />);

describe("rapatriement proposé à la clôture", () => {
  it("inclut la mensualité du nouveau mois et ne crée aucun virement à la clôture ou à l’ouverture", () => {
    const s = december(), closed = closeMonth(s);
    for (const state of [s, closed]) expect(nextMonthBankPlan(state)).toMatchObject({
      parkedCents: 180000, toReturnCents: 160000, mortgageReturnCents: 100000, retainedCents: 20000,
      plannedPaymentsCents: 160000, plannedReservesCents: 20000,
    });
    const preview = renderToStaticMarkup(<MonthlyIncomeForm state={closed} mode="open" busy={false} submit={vi.fn()} />);
    expect(preview).toContain(euro(160000)); expect(preview).toContain("pour le prêt immobilier");
    const opened = startNextMonth(closed);
    checkAccountTransferChanges(closed, opened);
    expect(opened.accountTransfers).toEqual(s.accountTransfers);
    expect(opened.budget.expenses).toEqual([]);
    expect(bankAccounts(opened)).toMatchObject({ toReturnCents: 160000, mortgageReturnCents: 100000 });
    expect(form(opened)).toContain('name="allocation:line:credit"');
    expect(form(opened)).toContain('value="1000.00"');
    expect(form(opened)).toContain('disabled=""');
  });
  it.each([[0, 0], [20000, 0], [65000, 45000]])("optimise un placement partiel de %i centimes", (parked, expected) => {
    const state = december(parked);
    expect(nextMonthBankPlan(state).toReturnCents).toBe(expected);
    const accounts = bankAccounts(open(state));
    expect(accounts.mortgageReturnCents).toBe(expected);
    expect(accounts.toReturnCents).toBe(expected);
    expect(accounts.lines.find(line => line.id === "tax")?.savedCents).toBe(20000 + Math.min(20000, parked));
  });
  it("déduit les fonds du prêt déjà présents sur le compte carte", () => {
    const s = december(180000, false);
    expect(nextMonthBankPlan(s)).toMatchObject({ toReturnCents: 140000, mortgageReturnCents: 80000 });
    expect(bankAccounts(open(s))).toMatchObject({ toReturnCents: 140000, mortgageReturnCents: 80000 });
  });
  it("déduit le retour partiel, puis conserve le report après paiement de la mensualité", () => {
    const opened = open(december());
    const partial = saveAccountTransfer(opened, { id: "first", date: "2027-01-01", direction: "TO_CHECKING", note: "", allocations: [{ lineId: "credit", amountCents: 25000 }] });
    const accounts = bankAccounts(partial);
    expect(accounts).toMatchObject({ toReturnCents: 135000, mortgageReturnCents: 75000 });
    const returned = saveAccountTransfer(partial, { id: "rest", date: "2027-01-02", direction: "TO_CHECKING", note: "", allocations: [
      { lineId: "credit", amountCents: 75000 },
      ...accounts.advances.filter(a => a.toReturnCents > 0).map(a => ({ advanceId: a.id, amountCents: a.toReturnCents })),
    ] });
    expect(bankAccounts(returned).toReturnCents).toBe(0);
    const before = bankAccounts(returned).lines.find(l => l.id === "credit")!;
    expect(before.toPlaceCents).toBe(0);
    expect(before.savedCents).toBe(20000);
    const paid = saveExpense(returned, { id: "loan", lineId: "credit", amountCents: 100000, date: "2027-01-03", description: "Échéance" }, false);
    expect(bankAccounts(paid)).toMatchObject({ toReturnCents: 0, mortgageReturnCents: 0 });
    expect(bankAccounts(paid).lines.find(l => l.id === "credit")?.availableCents).toBe(20000);
  });
  it("substitue le prélèvement annoncé à l’estimation et préserve le montant à rapatrier après débit", () => {
    let s = december();
    s = saveScheduledExpense(s, { id: "loan", lineId: "credit", amountCents: 92345, date: "2027-01-05", description: "Prélèvement" });
    const expected = { toReturnCents: 152345, mortgageReturnCents: 92345 };
    expect(nextMonthBankPlan(s)).toMatchObject(expected);
    const opened = open(s);
    expect(bankAccounts(opened)).toMatchObject(expected);
    vi.setSystemTime(new Date("2027-01-06T12:00:00+01:00"));
    expect(bankAccounts(applyDueScheduledPayments(opened))).toMatchObject(expected);
  });
  it("n’autorise aucune confirmation avant le premier du mois ouvert", () => {
    vi.setSystemTime(new Date("2026-12-31T12:00:00+01:00"));
    const html = form(open(december()));
    expect(html).toContain("1er janvier 2027"); expect(html).toContain(euro(160000));
    expect(html).not.toContain("<form");
  });
});

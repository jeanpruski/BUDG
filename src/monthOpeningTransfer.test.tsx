import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppState, bankAccounts, budgetSummary, euro, lastDayOfMonth, savingsLedgerPositions, validateState } from "./domain";
import { checkAccountTransferChanges, saveAccountTransfer, reverseAccountTransfer, saveEarlyReturn } from "./bankTransfers";
import { earlyReturnPlan, nextMonthBankPlan } from "./futureBudget";
import { applyDueScheduledPayments } from "./scheduledPayments";
import { closeMonth, configureHousehold, finishEnvelopeMonth, initialState, saveAdvancePayment, saveExpense, saveLine, saveLineAmount, savePayment, saveScheduledExpense, startNextMonth } from "./store";
import { MonthlyIncomeForm } from "./forms";
import { historyJournalEntries } from "./HistoryJournal";
import { BankTransferForm, EarlyReturnForm } from "./BankTransferForm";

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

describe("rapatriement du dernier jour", () => {
  const date = "2026-12-31";
  beforeEach(() => vi.setSystemTime(new Date("2026-12-31T12:00:00+01:00")));
  it("suit le calendrier de Paris et les années bissextiles", () => {
    expect(lastDayOfMonth("2028-02")).toBe("2028-02-29");
    expect(lastDayOfMonth("2027-02")).toBe("2027-02-28");
    expect(lastDayOfMonth("2027-04")).toBe("2027-04-30");
    const s = december();
    vi.setSystemTime(new Date("2026-12-30T22:59:59Z"));
    expect(earlyReturnPlan(s)).toBeNull();
    vi.setSystemTime(new Date("2026-12-30T23:00:00Z"));
    expect(earlyReturnPlan(s)?.month).toBe("2027-01");
    vi.setSystemTime(new Date("2026-12-31T23:00:00Z"));
    expect(earlyReturnPlan(s)).toBeNull();
    expect(() => saveEarlyReturn(s, 100, date)).toThrow();
  });
  it.each(["active", "closed", "opened"])("garde le prêt et les réserves cohérents, étape %s", (step) => {
    const dec = december();
    const s = step === "opened" ? open(dec) : step === "closed" ? closeMonth(dec) : dec;
    const before = bankAccounts(s);
    expect(earlyReturnPlan(s)).toMatchObject({ toReturnCents: 160000, mortgageReturnCents: 100000 });
    expect(() => saveEarlyReturn(s, 160001, date)).toThrow();
    const partial = saveEarlyReturn(s, 50000, date);
    expect(earlyReturnPlan(partial)?.toReturnCents).toBe(110000);
    const returned = saveEarlyReturn(partial, 110000, date);
    expect(returned.budget).toEqual(s.budget);
    expect(validateState(JSON.parse(JSON.stringify(returned)))).toEqual(returned);
    expect(bankAccounts(returned)).toMatchObject({ advanceToPlaceCents: 0, checkingCents: before.checkingCents + 160000, savingsCents: before.savingsCents - 160000, totalCents: before.totalCents });
    expect(earlyReturnPlan(returned)).toBeNull();
    expect(() => saveEarlyReturn(returned, 1, date)).toThrow();
    if (step !== "opened") {
      expect(bankAccounts(returned).checkingExcludingAdvancesCents).toBe(before.checkingExcludingAdvancesCents);
      expect(nextMonthBankPlan(returned)).toMatchObject({ toReturnCents: 0, retainedCents: 20000 });
    }
    const january = step === "opened" ? returned : open(returned);
    expect(bankAccounts(january)).toMatchObject({ toReturnCents: 0, mortgageReturnCents: 0, savingsCents: 60000 });
    expect(january.budget.expenses).toHaveLength(0);
    expect(bankAccounts(january).lines.find(l => l.id === "credit")?.savedCents).toBe(20000);
  });
  it("préserve le bilan clôturé, laisse une trace datée et permet une correction", () => {
    const closed = closeMonth(december());
    const next = saveEarlyReturn(closed, 160000, date);
    expect(savingsLedgerPositions(next, "2026-12")).toEqual(savingsLedgerPositions(closed));
    expect(historyJournalEntries(next).some(row => row.date === date && row.month === "2027-01" && row.source === "bankTransfer")).toBe(true);
    const undone = reverseAccountTransfer(next, next.accountTransfers.at(-1)!.id);
    expect(bankAccounts(undone)).toEqual(bankAccounts(closed));
    expect(earlyReturnPlan(undone)?.toReturnCents).toBe(160000);
    const forged = structuredClone(next);
    forged.accountTransfers.at(-1)!.allocations[1].amountCents++;
    expect(() => checkAccountTransferChanges(closed, forged)).toThrow();
    expect(() => validateState({ ...next, accountTransfers: next.accountTransfers.map(a => a.earlyFor ? { ...a, date: "2026-12-30" } : a) })).toThrow();
  });
  it("ne retire rien si seules les réserves sont placées et demande une confirmation explicite", () => {
    expect(earlyReturnPlan(december(20000))).toBeNull();
    const html = renderToStaticMarkup(<EarlyReturnForm state={closeMonth(december())} busy={false} submit={vi.fn()} />);
    expect(html).toContain("31/12/2026");
    expect(html).toContain('value="1600.00"');
    expect(html).toContain('disabled=""');
  });
});

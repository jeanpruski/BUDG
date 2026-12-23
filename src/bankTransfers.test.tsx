import { MonthClosing } from "./MonthClosing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AccountTransfer, AppState, accountBalance, bankAccounts, budgetSummary, potSummary, validateState } from "./domain";
import { closeMonth, configureHousehold, initialState, saveExpense, saveLine, saveLineAmount, savePayment, saveScheduledExpense, startNextMonth } from "./store";
import { checkAccountTransferChanges, reverseAccountTransfer, saveAccountTransfer } from "./bankTransfers";
import { applyDueScheduledPayments } from "./scheduledPayments";
import { historyJournalEntries, filterHistoryJournal } from "./HistoryJournal";
import { BankAccounts, ReserveBankPanel } from "./BankAccounts";
import { BankTransferForm } from "./BankTransferForm";
import { Envelopes, type Actions } from "./screens";

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-21T12:00:00+01:00")); });
afterEach(() => vi.useRealTimers());
function setup(month = "2026-11") {
  const base = configureHousehold(initialState(month), ["Camille", "Alex"], [300000, 200000], month);
  let s: AppState = { ...base, budget: { ...base.budget, lines: [] } };
  s = saveLine(s, { id: "tax", name: "Taxe foncière", kind: "RESERVE", expenseGroup: "HOUSING", plannedCents: 10000 });
  return saveLine(s, { id: "holidays", name: "Vacances", kind: "RESERVE", expenseGroup: "DAILY_LIFE", plannedCents: 20000 });
}
function fund(s: AppState, date = `${s.budget.id}-01`) {
  for (const member of budgetSummary(s.budget).balances) if (member.remaining) s = savePayment(s, {
    id: `${s.budget.id}-${member.id}-${s.budget.payments.length}`, memberId: member.id, amountCents: member.remaining, date, note: "Contribution" });
  return s;
}
const transfer = (s: AppState, id = "deposit", amountCents = 10000, direction: AccountTransfer["direction"] = "TO_SAVINGS", lineId = "tax", date = `${s.budget.id}-02`) =>
  saveAccountTransfer(s, { id, date, direction, allocations: [{ lineId, amountCents }], note: "Virement réel" });
const actions = { accountTransfer: vi.fn(), reverseAccountTransfer: vi.fn() } as unknown as Actions;

describe("livret commun et virements confirmés", () => {
  it("migre V10 avec un livret vide sans modifier les finances, les réserves ou la source", () => {
    const before = fund(setup());
    const raw = { ...before, version: 10, accountTransfers: undefined };
    const s = validateState(raw);
    expect(s.version).toBe(12); expect(s.accountTransfers).toEqual([]);
    expect(bankAccounts(s)).toMatchObject({ savingsCents: 0, checkingCents: 30000, totalCents: 30000, toPlaceCents: 30000 });
    expect(s.budget).toEqual(before.budget); expect(raw.accountTransfers).toBeUndefined();
  });
  it("déplace une réserve partiellement puis groupe plusieurs réserves dans un seul virement", () => {
    const before = fund(setup());
    let s = transfer(before, "partial", 4000);
    expect(bankAccounts(s)).toMatchObject({ checkingCents: 26000, savingsCents: 4000, totalCents: 30000, toPlaceCents: 26000 });
    expect(bankAccounts(s).lines.find((line) => line.id === "tax")?.placed).toBe(false);
    s = saveAccountTransfer(s, { id: "grouped", date: "2026-11-03", direction: "TO_SAVINGS", note: "Virement groupé",
      allocations: [{ lineId: "tax", amountCents: 6000 }, { lineId: "holidays", amountCents: 20000 }] });
    expect(bankAccounts(s)).toMatchObject({ checkingCents: 0, savingsCents: 30000, totalCents: 30000, toPlaceCents: 0 });
    expect(bankAccounts(s).lines.every((line) => line.placed)).toBe(true);
    expect(s.budget).toEqual(before.budget); expect(potSummary(s)).toEqual(potSummary(before));
    expect(accountBalance(s)).toBe(accountBalance(before)); expect(s.accountTransfers).toHaveLength(2);
    expect(() => transfer(s, "duplicate", 1)).toThrow("disponible à placer");
    expect(validateState(JSON.parse(JSON.stringify(s)))).toEqual(s);
  });
  it("garde les 100 € déjà sur livret et demande la provision entière du mois suivant", () => {
    let s = transfer(fund(setup()));
    s = saveLineAmount(s, "tax", 60000, "2026-12", "FROM_MONTH");
    s = startNextMonth(closeMonth(s));
    expect(bankAccounts(s).savingsCents).toBe(10000);
    expect(budgetSummary(s.budget).lines.find((line) => line.id === "tax")).toMatchObject({ opening: 10000, plannedCents: 60000 });
    expect(bankAccounts(s).lines.find((line) => line.id === "tax")?.toPlaceCents).toBe(0);
    expect(budgetSummary(s.budget).missingCents).toBe(80000);
    s = fund(s);
    expect(bankAccounts(s).lines.find((line) => line.id === "tax")).toMatchObject({ savedCents: 10000, toPlaceCents: 60000, availableCents: 70000, placed: false });
    s = transfer(s, "december", 60000);
    expect(bankAccounts(s).lines.find((line) => line.id === "tax")).toMatchObject({ savedCents: 70000, placed: true });
  });
  it("permet un rapatriement partiel puis une dépense sans puiser dans les autres réserves", () => {
    let s = transfer(fund(setup()));
    s = transfer(s, "return", 3000, "TO_CHECKING", "tax", "2026-11-03");
    expect(bankAccounts(s)).toMatchObject({ checkingCents: 23000, savingsCents: 7000, totalCents: 30000 });
    s = saveExpense(s, { id: "tax-payment", lineId: "tax", date: "2026-11-04", amountCents: 3000, description: "Taxe payée" }, false);
    expect(bankAccounts(s)).toMatchObject({ checkingCents: 20000, savingsCents: 7000, totalCents: 27000 });
    expect(bankAccounts(s).lines.find((line) => line.id === "tax")).toMatchObject({ availableCents: 7000, savedCents: 7000, toPlaceCents: 0 });
    expect(() => transfer(s, "too-much", 7001, "TO_CHECKING")).toThrow("livret");
    expect(() => transfer(s, "wrong-envelope", 1, "TO_CHECKING", "holidays")).toThrow("livret");
  });
  it("conserve le solde réel du livret même si une dépense est saisie avant son rapatriement", () => {
    let s = transfer(fund(setup()));
    s = saveExpense(s, { id: "paid", lineId: "tax", date: "2026-11-04", amountCents: 3000, description: "Débit" }, false);
    expect(bankAccounts(s)).toMatchObject({ checkingCents: 17000, savingsCents: 10000, toReturnCents: 3000 });
    expect(bankAccounts(s).lines.find((line) => line.id === "tax")).toMatchObject({ savedCents: 10000, availableCents: 7000, toReturnCents: 3000 });
    s = transfer(s, "catch-up", 3000, "TO_CHECKING", "tax", "2026-11-05");
    expect(bankAccounts(s)).toMatchObject({ savingsCents: 7000, checkingCents: 20000, toReturnCents: 0 });
  });
  it("ne propose pas de placer la part nécessaire aux paiements prévus et signale le retour nécessaire", () => {
    let s = fund(setup("2026-12"));
    s = saveScheduledExpense(s, { id: "plan", lineId: "tax", date: "2026-12-22", amountCents: 3000, description: "Prochain débit" });
    expect(bankAccounts(s).lines.find((line) => line.id === "tax")?.toPlaceCents).toBe(7000);
    expect(() => transfer(s, "over-plan", 10000)).toThrow("disponible à placer");
    s = transfer(s, "safe-deposit", 7000);
    expect(bankAccounts(s).toReturnCents).toBe(0);
    let parked = transfer(fund(setup("2026-12")));
    parked = saveScheduledExpense(parked, { id: "plan", lineId: "tax", date: "2026-12-22", amountCents: 3000, description: "Prochain débit" });
    expect(bankAccounts(parked).toReturnCents).toBe(3000);
    vi.setSystemTime(new Date("2026-12-22T12:00:00+01:00"));
    const due = applyDueScheduledPayments(parked);
    expect(bankAccounts(due).savingsCents).toBe(10000);
    expect(bankAccounts(due).toReturnCents).toBe(3000);
  });
  it("n’invente aucun financement et refuse les virements futurs, hors mois et avant réception", () => {
    expect(() => transfer(setup())).toThrow("disponible à placer");
    const s = fund(setup(), "2026-11-10");
    expect(() => transfer(s)).toThrow("disponible à placer");
    expect(() => transfer(s, "future", 10000, "TO_SAVINGS", "tax", "2027-01-01")).toThrow();
    expect(() => transfer(closeMonth(s))).toThrow();
    const nonReserve = saveLine(s, { id: "courses", name: "Courses", plannedCents: 10000, kind: "VARIABLE", expenseGroup: "DAILY_LIFE" });
    expect(() => transfer(nonReserve, "bad", 1, "TO_SAVINGS", "courses")).toThrow();
  });
  it("fige les virements, conserve une annulation explicite et empêche un retrait antidaté", () => {
    const before = transfer(fund(setup()));
    expect(() => checkAccountTransferChanges(before, { ...before, accountTransfers: [] })).toThrow("conservé");
    const altered = structuredClone(before); altered.accountTransfers[0].note = "Modifiée";
    expect(() => checkAccountTransferChanges(before, altered)).toThrow("conservé");
    expect(() => transfer(before, "backdated", 1000, "TO_CHECKING", "tax", "2026-11-01")).toThrow("livret");
    const reversed = reverseAccountTransfer(before, "deposit");
    expect(reversed.accountTransfers).toHaveLength(2); expect(bankAccounts(reversed).savingsCents).toBe(0);
    expect(() => reverseAccountTransfer(reversed, "deposit")).toThrow();
    expect(() => validateState({ ...before, accountTransfers: [...before.accountTransfers, before.accountTransfers[0]] })).toThrow();
    expect(() => validateState({ ...before, accountTransfers: [{ ...before.accountTransfers[0], allocations: [...before.accountTransfers[0].allocations, ...before.accountTransfers[0].allocations] }] })).toThrow();
  });
  it("garde les virements dans le journal des transferts et hors des dépenses filtrées", () => {
    const s = transfer(fund(setup()));
    const entries = historyJournalEntries(s);
    expect(filterHistoryJournal(entries, { kind: "expenses" })).toEqual([]);
    expect(filterHistoryJournal(entries, { kind: "transfers", envelope: "envelope:tax" })).toHaveLength(1);
    expect(entries[0]).toMatchObject({ source: "bankTransfer", amountCents: 10000, envelopeLabel: "Taxe foncière" });
  });
  it("affiche Mis de côté après placement réel et garde les lecteurs sans actions", () => {
    const before = fund(setup());
    expect(renderToStaticMarkup(<Envelopes state={before} budget={before.budget} actions={actions} />)).not.toContain('>Mis de côté<');
    const s = transfer(before);
    expect(renderToStaticMarkup(<Envelopes state={s} budget={s.budget} actions={actions} />)).toContain('>Mis de côté<');
    const html = renderToStaticMarkup(<BankAccounts state={s} actions={actions} readOnly />);
    expect(html).toContain("Livret commun"); expect(html).toContain("Compte commun avec carte"); expect(html).not.toContain("<button");
    const panel = renderToStaticMarkup(<ReserveBankPanel budget={s.budget} position={bankAccounts(s).lines[0]} actions={actions} readOnly />);
    expect(panel).not.toContain("<button");
    const form = renderToStaticMarkup(<BankTransferForm state={before} direction="TO_SAVINGS" busy={false} submit={vi.fn()} />);
    expect(form).toContain('name="confirmed"'); expect(form).toContain('disabled=""');
  });
  it("ne redemande pas de placer les réserves déjà transférées dans le récapitulatif de clôture", () => {
    let s = setup();
    for (const id of ["bill-a", "bill-b"]) s = saveLine(s, { id, name: id, kind: "FIXED", expenseGroup: "HOUSING", plannedCents: 1000 });
    s = fund(s);
    const render = () => renderToStaticMarkup(<MonthClosing state={s} budget={s.budget} actions={actions} />);
    expect(render()).toContain("de réserves à placer sur le livret");
    s = saveAccountTransfer(s, { id: "all-reserves", date: "2026-11-02", direction: "TO_SAVINGS", note: "Virement effectué",
      allocations: [{ lineId: "tax", amountCents: 10000 }, { lineId: "holidays", amountCents: 20000 }] });
    expect(render()).toContain("2 factures à confirmer");
    expect(render()).not.toContain("réserves");
    expect(render()).not.toContain("à placer");
    expect(render()).not.toContain("à rapatrier");
    const placed = s;
    s = transfer(s, "partial-return", 3000, "TO_CHECKING", "tax", "2026-11-03");
    expect(render()).toContain("30,00");
    expect(render()).toContain("de réserves à placer sur le livret");
    s = saveExpense(placed, { id: "expense-before-return", lineId: "tax", amountCents: 3000, date: "2026-11-03", description: "Débit" }, false);
    expect(render()).toContain("à rapatrier sur le compte carte");
    expect(render()).not.toContain("de réserves à placer");
    expect(renderToStaticMarkup(<MonthClosing state={s} budget={s.budget} actions={actions} readOnly />)).toBe("");
  });

});

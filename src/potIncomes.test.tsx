import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppState, accountBalance, bankAccounts, budgetSummary, potSummary, validateState } from "./domain";
import { closeMonth, configureHousehold, initialState, saveLine, saveLineAmount, savePotIncome, removePotIncome, savePotExpense, savePotTransfer, removePotTransfer, startNextMonth } from "./store";
import { saveAccountTransfer } from "./bankTransfers";
import { filterHistoryJournal, historyJournalEntries, HistoryJournal } from "./HistoryJournal";
import { CommonPot, type Actions } from "./screens";
import { PotIncomeForm } from "./PotIncomeForm";
import { BankTransferForm } from "./BankTransferForm";

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-28T12:00:00+01:00")); });
afterEach(() => vi.useRealTimers());
function setup() {
  const base = configureHousehold(initialState("2026-12"), ["Camille", "Alex"], [300000, 200000], "2026-12");
  let s: AppState = { ...base, budget: { ...base.budget, lines: [] } };
  s = saveLine(s, { id: "daily", name: "Courses", kind: "VARIABLE", expenseGroup: "DAILY_LIFE", plannedCents: 0 });
  return saveLine(s, { id: "reserve", name: "Sécurité", kind: "RESERVE", expenseGroup: "DAILY_LIFE", plannedCents: 0 });
}
function receipts(s = setup()) {
  s = savePotIncome(s, { id: "notary-a", date: "2026-12-26", amountCents: 50123, description: "Notaire · premier virement" });
  return savePotIncome(s, { id: "notary-b", date: "2026-12-27", amountCents: 49877, description: "Notaire · second virement" });
}
function move(s: AppState, amountCents = 100000, direction: "TO_SAVINGS" | "TO_CHECKING" = "TO_SAVINGS", date = "2026-12-27") {
  return saveAccountTransfer(s, { id: `${direction}-${s.accountTransfers.length}`, date, direction, note: "Virement du pot", allocations: [{ pot: true, amountCents }] });
}
const actions = { potIncome: vi.fn(), removePotIncome: vi.fn(), accountTransfer: vi.fn() } as unknown as Actions;

describe("entrées exceptionnelles et pot sur livret", () => {
  it("enregistre deux remboursements exacts immédiatement dans le pot sans modifier les contributions", () => {
    const before = setup(), s = receipts(before);
    expect(s.potIncomes.map((entry) => entry.amountCents)).toEqual([50123, 49877]);
    expect(potSummary(s)).toMatchObject({ receivedCents: 100000, availableCents: 100000, spentCents: 0 });
    expect(bankAccounts(s)).toMatchObject({ checkingCents: 100000, savingsCents: 0, checkingExcludingAdvancesCents: 100000 });
    expect(s.budget).toEqual(before.budget); expect(s.members).toEqual(before.members); expect(s.incomeHistory).toEqual(before.incomeHistory);
    expect(budgetSummary(s.budget).spentCents).toBe(0); expect(s.budget.payments).toEqual([]);
    expect(validateState(JSON.parse(JSON.stringify(s)))).toEqual(s);
  });
  it("place le pot puis en rapatrie une partie sans créer une dépense ni changer le pot", () => {
    const before = receipts(); let s = move(before);
    expect(bankAccounts(s)).toMatchObject({ savingsCents: 100000, checkingCents: 0, pot: { savedCents: 100000, onCheckingCents: 0 } });
    expect(potSummary(s)).toEqual(potSummary(before)); expect(accountBalance(s)).toBe(accountBalance(before));
    s = move(s, 20000, "TO_CHECKING");
    expect(bankAccounts(s)).toMatchObject({ savingsCents: 80000, checkingCents: 20000 });
    expect(potSummary(s).availableCents).toBe(100000);
    s = savePotExpense(s, { id: "paid", date: "2026-12-28", amountCents: 20000, description: "Achat commun" });
    expect(bankAccounts(s)).toMatchObject({ savingsCents: 80000, checkingCents: 0, pot: { savedCents: 80000, toReturnCents: 0 } });
    expect(potSummary(s).availableCents).toBe(80000); expect(accountBalance(s)).toBe(80000);
  });
  it("signale le rapatriement nécessaire si l’achat est saisi avant le retour du livret", () => {
    let s = savePotExpense(move(receipts()), { id: "paid", date: "2026-12-28", amountCents: 20000, description: "Achat" });
    expect(bankAccounts(s)).toMatchObject({ checkingCents: -20000, savingsCents: 100000, toReturnCents: 20000 });
    s = move(s, 20000, "TO_CHECKING", "2026-12-28");
    expect(bankAccounts(s).checkingCents).toBe(0); expect(bankAccounts(s).pot.savedCents).toBe(80000);
  });
  it("affecte une partie du pot à une réserve sans déplacer l’argent en banque", () => {
    const before = move(receipts());
    let s = savePotTransfer(before, { id: "to-reserve", lineId: "reserve", amountCents: 50000, date: "2026-12-28", note: "Renfort" });
    expect(s.budget.potTransfers[0].savingsCents).toBe(50000);
    expect(s.accountTransfers).toEqual(before.accountTransfers);
    expect(bankAccounts(s)).toMatchObject({ savingsCents: 100000, checkingCents: 0, pot: { savedCents: 50000, availableCents: 50000, toReturnCents: 0 } });
    expect(bankAccounts(s).lines.find((entry) => entry.id === "reserve")).toMatchObject({ savedCents: 50000, availableCents: 50000, placed: true });
    expect(accountBalance(s)).toBe(accountBalance(before));
    s = removePotTransfer(s, "to-reserve");
    expect(bankAccounts(s).pot.savedCents).toBe(100000); expect(potSummary(s).availableCents).toBe(100000);
  });
  it("n’affecte sur le livret que la part du renfort qui y était réellement conservée", () => {
    const s = savePotTransfer(move(receipts(), 70000), { id: "mixed", lineId: "reserve", amountCents: 50000, date: "2026-12-28", note: "" });
    expect(s.budget.potTransfers[0].savingsCents).toBe(20000);
    expect(bankAccounts(s)).toMatchObject({ savingsCents: 70000, checkingCents: 30000, pot: { savedCents: 50000, onCheckingCents: 0 } });
    expect(bankAccounts(s).lines.find((entry) => entry.id === "reserve")).toMatchObject({ savedCents: 20000, toPlaceCents: 30000 });
  });
  it("demande le retour sur le compte carte pour alimenter un budget courant", () => {
    const s = savePotTransfer(move(receipts()), { id: "daily", lineId: "daily", amountCents: 30000, date: "2026-12-28", note: "" });
    expect(s.budget.potTransfers[0].savingsCents).toBeUndefined(); expect(bankAccounts(s).pot.toReturnCents).toBe(30000);
  });
  it("refuse les placements avant réception, les retraits sans épargne et les montants excessifs", () => {
    expect(() => move(setup(), 1)).toThrow("pot commun");
    expect(() => move(receipts(), 100001)).toThrow("pot commun");
    expect(() => move(receipts(), 1, "TO_SAVINGS", "2026-12-25")).toThrow("pot commun");
    expect(() => move(receipts(), 1, "TO_CHECKING")).toThrow("livret");
    const s = move(receipts());
    expect(() => move(s, 100001, "TO_CHECKING")).toThrow("livret");
  });
  it("conserve l’ordre des corrections et empêche de supprimer des fonds déjà utilisés", () => {
    let s = receipts(); const old = s.potIncomes[0];
    s = savePotIncome(s, { ...old, amountCents: 60123 });
    expect(s.potIncomes[0].order).toBe(old.order); expect(potSummary(s).availableCents).toBe(110000);
    s = removePotIncome(s, old.id); expect(potSummary(s).availableCents).toBe(49877);
    s = savePotExpense(s, { id: "spent", date: "2026-12-28", amountCents: 49877, description: "Payé" });
    expect(() => removePotIncome(s, "notary-b")).toThrow();
  });
  it("refuse les dates futures, les doublons et les destinations ambiguës", () => {
    const s = receipts();
    expect(() => savePotIncome(s, { id: "future", amountCents: 1, date: "2026-12-29", description: "Pas encore reçu" })).toThrow();
    expect(() => savePotIncome(s, { id: "zero", amountCents: 0, date: "2026-12-28", description: "" })).toThrow();
    expect(() => validateState({ ...s, potIncomes: [...s.potIncomes, s.potIncomes[0]] })).toThrow("dupliquées");
    expect(() => saveAccountTransfer(s, { id: "ambiguous", date: "2026-12-28", direction: "TO_SAVINGS", allocations: [{ pot: true, lineId: "reserve", amountCents: 1 }], note: "" })).toThrow();
  });
  it("reporte le pot sans réduire les provisions personnelles du mois suivant", () => {
    let s = move(receipts()); s = saveLineAmount(s, "reserve", 10000, "2027-01", "FROM_MONTH");
    s = startNextMonth(closeMonth(s));
    expect(bankAccounts(s).pot.savedCents).toBe(100000); expect(potSummary(s).availableCents).toBe(100000);
    expect(budgetSummary(s.budget).missingCents).toBe(10000);
    expect(() => removePotIncome(s, "notary-a")).toThrow("mois");
  });
  it("migre V12 sans inventer d’entrée ni changer les soldes", () => {
    const before = setup(), s = validateState({ ...before, version: 12, potIncomes: undefined });
    expect(s.version).toBe(13); expect(s.potIncomes).toEqual([]); expect(s.budget).toEqual(before.budget);
  });
  it("distingue les entrées des dépenses et propose les commandes sans autoriser le lecteur", () => {
    const s = move(receipts());
    const entries = historyJournalEntries(s);
    expect(filterHistoryJournal(entries, { kind: "incomes" })).toHaveLength(2);
    expect(filterHistoryJournal(entries, { kind: "expenses" })).toHaveLength(0);
    expect(filterHistoryJournal(entries, { kind: "transfers" })).toHaveLength(1);
    const journal = renderToStaticMarkup(<HistoryJournal state={s} />); expect(journal).toContain("Entrées exceptionnelles");
    const readOnly = renderToStaticMarkup(<CommonPot state={s} actions={actions} readOnly />); expect(readOnly).not.toContain("<button");
    const editor = renderToStaticMarkup(<CommonPot state={s} actions={actions} />); expect(editor).toContain("Ajouter de l’argent au pot"); expect(editor).toContain("Rapatrier une partie du pot");
    const form = renderToStaticMarkup(<PotIncomeForm state={setup()} busy={false} submit={vi.fn()} />); expect(form).toContain('name="received"'); expect(form).toContain('disabled=""');
    const bankForm = renderToStaticMarkup(<BankTransferForm state={s} potOnly direction="TO_CHECKING" busy={false} submit={vi.fn()} />); expect(bankForm).toContain('name="allocation:pot"'); expect(bankForm).not.toContain("allocation:advance:");
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { AppState, accountBalance, bankAccounts, budgetSummary, potSummary, validateState } from "./domain";
import { closeMonth, configureHousehold, initialState, saveAdvancePayment, useAdvance, removeAdvanceUse, removeAdvancePayment, saveLine, saveLineAmount, savePayment, startNextMonth } from "./store";
import { checkAccountTransferChanges, saveAccountTransfer, reverseAccountTransfer } from "./bankTransfers";
import { nextMonthBankPlan } from "./futureBudget";
import { monthOverview } from "./monthOverview";
import { BankAccounts } from "./BankAccounts";
import { BankTransferForm } from "./BankTransferForm";
import { historyJournalEntries, filterHistoryJournal } from "./HistoryJournal";
import { Dashboard, type Actions } from "./screens";

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2027-02-20T12:00:00+01:00")); });
afterEach(() => vi.useRealTimers());
function setup() {
  const base = configureHousehold(initialState("2026-12"), ["Camille", "Alex"], [300000, 200000], "2026-12");
  let s: AppState = { ...base, budget: { ...base.budget, lines: [] } };
  s = saveLine(s, { id: "daily", name: "Courses", allocationType: "PRO_RATA", kind: "VARIABLE", expenseGroup: "DAILY_LIFE", plannedCents: 60000 });
  s = saveLine(s, { id: "tax", name: "Taxe foncière", kind: "RESERVE", expenseGroup: "HOUSING", plannedCents: 40000 });
  for (const member of budgetSummary(s.budget).balances) s = savePayment(s, { id: member.id, memberId: member.id, amountCents: member.remaining, date: "2026-12-01", note: "Décembre" });
  s = saveAccountTransfer(s, { id: "december-reserve", date: "2026-12-02", direction: "TO_SAVINGS", allocations: [{ lineId: "tax", amountCents: 40000 }], note: "Réserve de décembre" });
  for (const [i, member] of s.members.entries()) s = saveAdvancePayment(s, { id: `advance-${i}`, memberId: member.id, amountCents: i === 0 ? 60000 : 40000, receivedMonth: "2026-12", month: "2027-01", date: "2026-12-23", note: "Janvier" });
  return s;
}
const park = (s: AppState, amounts = [60000, 40000]) => saveAccountTransfer(s, { id: `park-${s.accountTransfers.length}`, date: "2026-12-23", direction: "TO_SAVINGS", note: "Avances placées", allocations: amounts.flatMap((amountCents, i) => amountCents > 0 ? [{ advanceId: `advance-${i}`, amountCents }] : []) });
const actions = { accountTransfer: vi.fn(), reverseAccountTransfer: vi.fn() } as unknown as Actions;

describe("avances placées sur le livret", () => {
  it("sépare le solde carte hors avances selon leur emplacement réel sans changer décembre", () => {
    const before = setup(), overview = monthOverview(before);
    expect(bankAccounts(before)).toMatchObject({ checkingCents: 160000, savingsCents: 40000, advancesOnCheckingCents: 100000, checkingExcludingAdvancesCents: 60000, advanceToPlaceCents: 100000 });
    const s = park(before, [30000, 10000]);
    expect(bankAccounts(s)).toMatchObject({ checkingCents: 120000, savingsCents: 80000, futureSavingsCents: 40000, advancesOnCheckingCents: 60000, checkingExcludingAdvancesCents: 60000, advanceToPlaceCents: 60000 });
    expect(monthOverview(s)).toEqual(overview); expect(s.budget).toEqual(before.budget);
    expect(potSummary(s)).toEqual(potSummary(before)); expect(accountBalance(s)).toBe(accountBalance(before));
    expect(validateState(JSON.parse(JSON.stringify(s)))).toEqual(s);
  });
  it("annonce 600 € à rapatrier et 400 € à laisser pour les nouvelles réserves", () => {
    const s = park(setup());
    expect(nextMonthBankPlan(s)).toMatchObject({ month: "2027-01", parkedCents: 100000, retainedCents: 40000, toReturnCents: 60000, remainingCents: 0 });
    expect(s.savingsAssignments).toEqual([]);
    expect(bankAccounts(s)).toMatchObject({ checkingCents: 60000, savingsCents: 140000, reserveSavingsCents: 40000, futureSavingsCents: 100000, checkingExcludingAdvancesCents: 60000 });
  });
  it("affecte les réserves à l’ouverture manuelle, sans virement ni nouvelle contribution", () => {
    const before = closeMonth(park(setup()));
    const s = startNextMonth(before);
    checkAccountTransferChanges(before, s);
    expect(s.accountTransfers).toEqual(before.accountTransfers);
    expect(bankAccounts(s)).toMatchObject({ checkingCents: 60000, savingsCents: 140000, reserveSavingsCents: 80000, advanceSavingsCents: 60000, futureSavingsCents: 0, toReturnCents: 60000, reserveToPlaceCents: 0 });
    expect(budgetSummary(s.budget).lines.find((line) => line.id === "tax")).toMatchObject({ plannedCents: 40000, opening: 40000, available: 80000 });
    expect(budgetSummary(s.budget).missingCents).toBe(0);
    expect(s.budget.payments).toHaveLength(2); expect(s.budget.expenses).toEqual([]);
    expect(accountBalance(s)).toBe(accountBalance(before)); expect(potSummary(s)).toEqual(potSummary(before));
    expect(s.savingsAssignments.flatMap((entry) => entry.allocations).reduce((sum, allocation) => sum + allocation.amountCents, 0)).toBe(40000);
    const returned = saveAccountTransfer(s, { id: "january-return", date: "2027-01-02", direction: "TO_CHECKING", note: "Dépenses de janvier", allocations: bankAccounts(s).advances.filter((entry) => entry.toReturnCents > 0).map((entry) => ({ advanceId: entry.id, amountCents: entry.toReturnCents })) });
    expect(bankAccounts(returned)).toMatchObject({ checkingCents: 120000, savingsCents: 80000, toReturnCents: 0 });
    expect(returned.budget).toEqual(s.budget);
  });
  it("mutualise les placements partiels pour éviter des allers-retours entre les deux comptes", () => {
    const before = park(setup(), [30000, 10000]);
    expect(nextMonthBankPlan(before)).toMatchObject({ parkedCents: 40000, retainedCents: 40000, toReturnCents: 0 });
    const s = startNextMonth(closeMonth(before));
    expect(bankAccounts(s)).toMatchObject({ reserveSavingsCents: 80000, advanceSavingsCents: 0, toReturnCents: 0, reserveToPlaceCents: 0, checkingCents: 120000 });
    expect(s.budget.lines.map((line) => line.shares)).toEqual(setup().budget.lines.map((line) => line.shares));
  });
  it("garde la nouvelle provision complète malgré les anciennes réserves et les exceptions", () => {
    let s = park(setup());
    s = saveLineAmount(s, "tax", 70000, "2027-01", "MONTH");
    expect(nextMonthBankPlan(s).retainedCents).toBe(53846);
    const opened = startNextMonth(closeMonth(s));
    expect(budgetSummary(opened.budget).lines.find((line) => line.id === "tax")?.plannedCents).toBe(70000);
    expect(budgetSummary(opened.budget).missingCents).toBe(30000);
    expect(bankAccounts(opened).reserveSavingsCents).toBe(40000 + nextMonthBankPlan(s).retainedCents);
  });
  it("signale une avance utilisée sur le livret, sans retirer l’argent automatiquement", () => {
    const before = park(setup());
    let s = useAdvance(before, { id: "use", advanceId: "advance-0", amountCents: 10000, date: "2026-12-24", note: "Besoin de décembre" });
    expect(bankAccounts(s)).toMatchObject({ savingsCents: 140000, futureSavingsCents: 90000, toReturnCents: 10000, checkingExcludingAdvancesCents: 60000 });
    expect(nextMonthBankPlan(s).remainingCents).toBe(10000);
    s = saveAccountTransfer(s, { id: "return-used", date: "2026-12-24", direction: "TO_CHECKING", allocations: [{ advanceId: "advance-0", amountCents: 10000 }], note: "Rapatriement" });
    expect(bankAccounts(s)).toMatchObject({ savingsCents: 130000, checkingCents: 70000, toReturnCents: 0 });
    s = removeAdvanceUse(s, "use");
    expect(bankAccounts(s)).toMatchObject({ advanceToPlaceCents: 10000, advancesOnCheckingCents: 10000, checkingExcludingAdvancesCents: 60000 });
  });
  it("permet de rapatrier une avance anticipée tout en la gardant réservée au mois suivant", () => {
    let s = park(setup());
    s = saveAccountTransfer(s, { id: "partial-return", date: "2026-12-24", direction: "TO_CHECKING", allocations: [{ advanceId: "advance-0", amountCents: 20000 }], note: "Sur le compte carte" });
    expect(bankAccounts(s)).toMatchObject({ advanceToPlaceCents: 20000, checkingExcludingAdvancesCents: 60000, futureSavingsCents: 80000 });
    expect(budgetSummary(s.budget).spentCents).toBe(0);
    expect(bankAccounts(reverseAccountTransfer(s, "partial-return")).futureSavingsCents).toBe(100000);
  });
  it("refuse les faux financements, les dates avant réception et les références ambiguës", () => {
    const s = setup();
    const input = { id: "bad", date: "2026-12-23", direction: "TO_SAVINGS" as const, allocations: [{ advanceId: "advance-0", amountCents: 60001 }], note: "" };
    expect(() => saveAccountTransfer(s, input)).toThrow("avance reçue");
    expect(() => saveAccountTransfer(s, { ...input, date: "2026-12-22", allocations: [{ advanceId: "advance-0", amountCents: 1 }] })).toThrow();
    expect(() => saveAccountTransfer(s, { ...input, allocations: [{ advanceId: "advance-0", lineId: "tax", amountCents: 1 }] })).toThrow();
    expect(() => removeAdvancePayment(park(s), "advance-0")).toThrow("historique");
  });
  it("verrouille les affectations mensuelles et détecte une ouverture qui oublie les réserves", () => {
    const before = closeMonth(park(setup())), opened = startNextMonth(before);
    expect(() => checkAccountTransferChanges(before, { ...opened, savingsAssignments: [] })).toThrow("affectation");
    expect(() => checkAccountTransferChanges(opened, { ...opened, savingsAssignments: [] })).toThrow("conservée");
    const forged = structuredClone(opened); forged.savingsAssignments[0].allocations[0].amountCents++;
    expect(() => checkAccountTransferChanges(before, forged)).toThrow("affectation");
    expect(() => saveAccountTransfer(opened, { id: "too-much", date: "2027-01-02", direction: "TO_CHECKING", note: "", allocations: [{ advanceId: "advance-0", amountCents: 60000 }] })).toThrow("livret");
  });
  it("migre V11 en conservant les virements et sans déplacer les avances automatiquement", () => {
    const before = setup();
    const raw = { ...before, version: 11, savingsAssignments: undefined };
    const s = validateState(raw);
    expect(s.version).toBe(13); expect(s.accountTransfers).toEqual(before.accountTransfers); expect(s.savingsAssignments).toEqual([]);
    expect(bankAccounts(s).futureSavingsCents).toBe(0); expect(s.budget).toEqual(before.budget);
  });
  it("masque le solde hors avances uniquement quand les deux soldes carte sont identiques", () => {
    const render = (state: AppState) => renderToStaticMarkup(<BankAccounts state={state} actions={actions} />);
    const parked = park(setup());
    for (const state of [parked, startNextMonth(closeMonth(parked))]) {
      const html = render(state);
      expect(html).toContain("Compte commun avec carte");
      expect(html).toContain("Livret commun");
      expect(html).not.toContain("Compte carte hors avances");
      expect(html).not.toContain("d’avances pour le mois prochain");
    }
    const returned = saveAccountTransfer(parked, { id: "one-cent", direction: "TO_CHECKING", date: "2026-12-24",
      allocations: [{ advanceId: "advance-0", amountCents: 1 }], note: "" });
    expect(render(returned)).toContain("Compte carte hors avances");
  });
  it("affiche les trois soldes en premier et le plan de virements, sans écriture pour les lecteurs", () => {
    const s = park(setup(), [30000, 10000]);
    const html = renderToStaticMarkup(<Dashboard state={s} actions={actions} readOnly />);
    expect(html).toContain("Virements à faire"); expect(html).toContain("janvier 2027");
    expect(html.indexOf("Compte carte hors avances")).toBeLessThan(html.indexOf("Répartition du mois"));
    expect(html.match(/Compte carte hors avances/g)).toHaveLength(1);
    const bank = renderToStaticMarkup(<BankAccounts state={s} actions={actions} readOnly />);
    expect(bank).not.toContain("<button");
    const form = renderToStaticMarkup(<BankTransferForm state={s} direction="TO_SAVINGS" busy={false} submit={vi.fn()} />);
    expect(form).toContain("allocation:advance:advance-0"); expect(form).toContain("Avance pour janvier 2027");
    const reserveForm = renderToStaticMarkup(<BankTransferForm state={s} lineId="tax" direction="TO_CHECKING" busy={false} submit={vi.fn()} />);
    expect(reserveForm).not.toContain("allocation:advance:");
  });
  it("garde les placements et affectations hors des dépenses dans le journal", () => {
    const s = startNextMonth(closeMonth(park(setup())));
    const entries = historyJournalEntries(s);
    expect(filterHistoryJournal(entries, { kind: "expenses" })).toEqual([]);
    expect(entries.some((entry) => entry.description.includes("aucun virement bancaire"))).toBe(true);
    expect(entries.some((entry) => entry.envelopeLabel.includes("Avance pour janvier"))).toBe(true);
  });
  it("ne considère pas une provision comme financée tant que la part de chaque personne n’a pas été reçue", () => {
    let s = setup();
    const advance = s.advancePayments.find((entry) => entry.id === "advance-1")!;
    s = saveAdvancePayment(s, { ...advance, amountCents: 10000 });
    s = park(s, [60000, 10000]);
    expect(nextMonthBankPlan(s)).toMatchObject({ remainingCents: 30000, retainedCents: 28000, toReturnCents: 42000 });
    const opened = startNextMonth(closeMonth(s));
    expect(budgetSummary(opened.budget).missingCents).toBe(30000);
    expect(bankAccounts(opened).reserveSavingsCents).toBe(68000);
  });

});

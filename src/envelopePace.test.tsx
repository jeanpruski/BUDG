import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { envelopePace } from "./envelopePace";
import { EnvelopePaceDelta } from "./EnvelopePaceIndicator";
import { EnvelopeCard } from "./EnvelopeCard";
import { budgetSummary, euro } from "./domain";
import { configureHousehold, initialState, saveExpense, saveLine, saveScheduledExpense } from "./store";
import type { Actions } from "./screens";

const budget = { id: "2026-11", status: "ACTIVE" as const };
const line = { name: "Courses", kind: "VARIABLE" as const, expenseGroup: "DAILY_LIFE" as const, capacity: 60000, spent: 32500 };
const midpoint = new Date("2026-11-16T00:00:00+01:00");
afterEach(() => vi.useRealTimers());

describe("rythme horaire des dépenses", () => {
  it("place le repère à mi-mois et mesure précisément l’avance ou la marge", () => {
    expect(envelopePace(budget, line, midpoint)).toMatchObject({ positionPercent: 50, referenceCents: 30000, spentCents: 32500, deltaCents: 2500, ahead: true });
    expect(envelopePace(budget, { ...line, name: "Sorties à deux", capacity: 20000, spent: 7500 }, midpoint)).toMatchObject({ positionPercent: 50, referenceCents: 10000, deltaCents: -2500, ahead: false });
    expect(envelopePace(budget, { ...line, spent: 30000 }, midpoint)).toMatchObject({ deltaCents: 0, ahead: false });
  });
  it("suit les heures et les minutes, avec 31 jours plutôt qu’un mois forfaitaire de 30 jours", () => {
    const december = { ...budget, id: "2026-12" }, envelope = { ...line, capacity: 74400 };
    const at11 = envelopePace(december, envelope, new Date("2026-12-09T11:00:00+01:00"))!;
    const at12 = envelopePace(december, envelope, new Date("2026-12-09T12:00:00+01:00"))!;
    const at1230 = envelopePace(december, envelope, new Date("2026-12-09T12:30:00+01:00"))!;
    expect(at12.referenceCents - at11.referenceCents).toBe(100);
    expect(at1230.referenceCents - at12.referenceCents).toBe(50);
    expect(at12.referenceCents).toBe(20400);
  });
  it("utilise Paris au passage de mois, y compris au changement d’année", () => {
    const december = { ...budget, id: "2026-12" };
    expect(envelopePace(december, line, new Date("2026-11-30T22:59:59Z"))).toBeNull();
    expect(envelopePace(december, line, new Date("2026-11-30T23:00:00Z"))).toMatchObject({ referenceCents: 0, positionPercent: 0 });
    const last = envelopePace(december, line, new Date("2026-12-31T22:59:59Z"))!;
    expect(last.positionPercent).toBeGreaterThan(99.99);
    expect(last.positionPercent).toBeLessThan(100);
    expect(envelopePace(december, line, new Date("2026-12-31T23:00:00Z"))).toBeNull();
    expect(envelopePace({ ...budget, id: "2027-01" }, line, new Date("2026-12-31T23:00:00Z"))).toMatchObject({ positionPercent: 0 });
  });
  it("prend en compte les mois de février ordinaires et bissextiles", () => {
    expect(envelopePace({ ...budget, id: "2026-02" }, line, new Date("2026-02-15T00:00:00+01:00"))).toMatchObject({ positionPercent: 50, referenceCents: 30000 });
    expect(envelopePace({ ...budget, id: "2028-02" }, line, new Date("2028-02-15T12:00:00+01:00"))).toMatchObject({ positionPercent: 50, referenceCents: 30000 });
  });
  it("compte la durée réelle des mois avec changement d’heure", () => {
    const march = { ...budget, id: "2026-03" }, marchLine = { ...line, capacity: 74300 };
    expect(envelopePace(march, marchLine, new Date("2026-03-16T00:00:00+01:00"))!.referenceCents).toBe(36000);
    const before = envelopePace(march, marchLine, new Date("2026-03-29T00:00:00+01:00"))!;
    const after = envelopePace(march, marchLine, new Date("2026-03-30T00:00:00+02:00"))!;
    expect(after.referenceCents - before.referenceCents).toBe(2300);
    const october = { ...budget, id: "2026-10" }, octoberLine = { ...line, capacity: 74500 };
    expect(envelopePace(october, octoberLine, new Date("2026-10-26T00:00:00+01:00"))!.referenceCents -
      envelopePace(october, octoberLine, new Date("2026-10-25T00:00:00+02:00"))!.referenceCents).toBe(2500);
  });
  it("réserve le repère aux deux budgets ouverts du mois courant, avec un budget positif", () => {
    for (const change of [{ name: "Vacances" }, { kind: "RESERVE" as const }, { kind: "FIXED" as const }, { expenseGroup: "HOUSING" as const }, { capacity: 0 }, { billClosure: {} }])
      expect(envelopePace(budget, { ...line, ...change }, midpoint)).toBeNull();
    expect(envelopePace({ ...budget, status: "CLOSED" }, line, midpoint)).toBeNull();
    expect(envelopePace({ ...budget, id: "2026-10" }, line, midpoint)).toBeNull();
    expect(envelopePace({ ...budget, id: "2026-12" }, line, midpoint)).toBeNull();
    expect(envelopePace(budget, line, new Date(NaN))).toBeNull();
    expect(envelopePace(budget, { ...line, name: "  SORTIES   À DEUX " }, midpoint)).not.toBeNull();
  });
  it("garde le paiement prévu distinct du rythme réel et ne rajoute aucun libellé aux cartes", () => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(midpoint);
    let s = configureHousehold(initialState("2026-11"), ["Camille", "Alex"], [300000, 200000], "2026-11");
    s = { ...s, budget: { ...s.budget, lines: [] } };
    s = saveLine(s, { id: "courses", name: "Courses", kind: "VARIABLE", expenseGroup: "DAILY_LIFE", plannedCents: 10000 });
    s = saveExpense(s, { id: "paid", lineId: "courses", amountCents: 4000, date: "2026-11-02", description: "" }, false);
    s = saveScheduledExpense(s, { id: "future", lineId: "courses", amountCents: 3500, date: "2026-11-29", description: "" });
    const html = renderToStaticMarkup(<EnvelopeCard budget={s.budget} line={budgetSummary(s.budget).lines[0]} actions={{} as Actions} readOnly compact={false} potAvailableCents={0} scheduledExpenses={s.scheduledExpenses} />);
    expect(html).toContain('class="envelope-pace-marker" style="left:50%"');
    expect(html).not.toContain('class="envelope-pace-marker is-ahead"');
    expect(html).toContain('class="envelope-usage-planned" style="width:35%"');
    expect(html).toContain(`Repère à cette heure : ${euro(5000)}`);
    const legend = html.slice(html.indexOf('<span class="envelope-usage">'));
    expect(legend).not.toContain("payés");
    expect(legend).not.toContain("Budget ");
  });
  it("ajoute seulement l’écart aux chiffres du mois et signale les valeurs positives", () => {
    const html = renderToStaticMarkup(<dl><EnvelopePaceDelta pace={envelopePace(budget, line, midpoint)!} /></dl>);
    expect(html).toContain("Écart au rythme");
    expect(html).toContain(`+${euro(2500)}`);
    expect(html).toContain('envelope-pace-delta is-ahead');
    expect(html).not.toContain("Votre rythme à cette heure");
    expect(html).not.toContain("Repère conseillé");
    const within = renderToStaticMarkup(<dl><EnvelopePaceDelta pace={envelopePace(budget, { ...line, spent: 27500 }, midpoint)!} /></dl>);
    expect(within).toContain(euro(-2500));
    expect(within).not.toContain("is-ahead");
  });
});

import { describe, expect, it } from "vitest";
import { calendarMonthProgress } from "./calendarMonth";

describe("écoulement du mois calendaire à Paris", () => {
  it("reproduit les instants de la maquette avec une précision horaire", () => {
    for (const [date, hours] of [["2026-12-01T12:00:00+01:00", 12], ["2026-12-16T12:00:00+01:00", 372],
      ["2026-12-18T12:00:00+01:00", 420], ["2026-12-28T12:00:00+01:00", 660]] as const) {
      const progress = calendarMonthProgress(new Date(date))!;
      expect(progress.month).toBe("2026-12");
      expect(progress.fraction).toBeCloseTo(hours / 744, 10);
      expect(progress.positionPercent).toBeCloseTo(hours / 744 * 100, 8);
    }
  });
  it("repart à zéro au changement de mois parisien, même avant minuit UTC et au nouvel an", () => {
    const before = calendarMonthProgress(new Date("2026-12-31T22:59:59Z"))!;
    expect(before.month).toBe("2026-12");
    expect(before.positionPercent).toBeGreaterThan(99.99);
    const next = calendarMonthProgress(new Date("2026-12-31T23:00:00Z"))!;
    expect(next).toMatchObject({ month: "2027-01", fraction: 0, positionPercent: 0 });
    expect(calendarMonthProgress(new Date("2027-01-01T00:00:00Z"))!.fraction).toBeCloseTo(1 / 744, 10);
  });
  it("écarte une horloge invalide", () => {
    expect(calendarMonthProgress(new Date(NaN))).toBeNull();
  });
});

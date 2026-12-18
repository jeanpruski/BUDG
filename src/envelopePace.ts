import { calendarMonthProgress } from "./calendarMonth";
import type { Budget, BudgetLine } from "./domain";

type PaceLine = Pick<BudgetLine, "name" | "kind" | "expenseGroup"> & {
  capacity: number; spent: number; billClosure?: unknown;
};
export function hasEnvelopePace(line: PaceLine) {
  const name = line.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .trim().toLowerCase().replace(/\s+/g, " ");
  return line.kind === "VARIABLE" && line.expenseGroup === "DAILY_LIFE" &&
    /^(courses?|sorties? a deux)$/.test(name) && line.capacity > 0 && !line.billClosure;
}
export function envelopePace(budget: Pick<Budget, "id" | "status">, line: PaceLine, now = new Date()) {
  if (budget.status !== "ACTIVE" || !hasEnvelopePace(line) || !Number.isFinite(now.getTime())) return null;
  const progress = calendarMonthProgress(now);
  if (!progress || budget.id !== progress.month) return null;
  const { fraction } = progress;
  const referenceCents = Math.round(line.capacity * fraction);
  const deltaCents = line.spent - referenceCents;
  return { positionPercent: fraction * 100, referenceCents, spentCents: line.spent,
    deltaCents, ahead: deltaCents > 0, calculatedAt: now.getTime() };
}
export type EnvelopePace = NonNullable<ReturnType<typeof envelopePace>>;

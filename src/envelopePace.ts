import type { Budget, BudgetLine } from "./domain";

type PaceLine = Pick<BudgetLine, "name" | "kind" | "expenseGroup"> & {
  capacity: number; spent: number; billClosure?: unknown;
};
const parisCalendar = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});
function calendarParts(date: Date) {
  return Object.fromEntries(parisCalendar.formatToParts(date)
    .filter(part => part.type !== "literal").map(part => [part.type, Number(part.value)]));
}
function monthStart(year: number, month: number) {
  // At UTC midnight on the first, Paris is already on that date. Resolve its
  // offset separately at each boundary, including months with a DST change.
  const utc = Date.UTC(year, month - 1, 1);
  const p = calendarParts(new Date(utc));
  const offset = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - utc;
  return utc - offset;
}
export function hasEnvelopePace(line: PaceLine) {
  const name = line.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .trim().toLowerCase().replace(/\s+/g, " ");
  return line.kind === "VARIABLE" && line.expenseGroup === "DAILY_LIFE" &&
    /^(courses?|sorties? a deux)$/.test(name) && line.capacity > 0 && !line.billClosure;
}
export function envelopePace(budget: Pick<Budget, "id" | "status">, line: PaceLine, now = new Date()) {
  if (budget.status !== "ACTIVE" || !hasEnvelopePace(line) || !Number.isFinite(now.getTime())) return null;
  const p = calendarParts(now);
  if (budget.id !== `${p.year}-${String(p.month).padStart(2, "0")}`) return null;
  const start = monthStart(p.year, p.month), end = monthStart(p.year, p.month + 1);
  const fraction = Math.max(0, Math.min(1, (now.getTime() - start) / (end - start)));
  const referenceCents = Math.round(line.capacity * fraction);
  const deltaCents = line.spent - referenceCents;
  return { positionPercent: fraction * 100, referenceCents, spentCents: line.spent,
    deltaCents, ahead: deltaCents > 0, calculatedAt: now.getTime() };
}
export type EnvelopePace = NonNullable<ReturnType<typeof envelopePace>>;

const parisCalendar = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});
function calendarParts(date: Date) {
  return Object.fromEntries(parisCalendar.formatToParts(date)
    .filter(part => part.type !== "literal").map(part => [part.type, Number(part.value)]));
}
function monthStart(year: number, month: number) {
  // Resolve Paris midnight at each boundary independently, including DST months.
  const utc = Date.UTC(year, month - 1, 1);
  const p = calendarParts(new Date(utc));
  const offset = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - utc;
  return utc - offset;
}
export function calendarMonthProgress(now = new Date()) {
  if (!Number.isFinite(now.getTime())) return null;
  const p = calendarParts(now);
  const start = monthStart(p.year, p.month), end = monthStart(p.year, p.month + 1);
  const fraction = Math.max(0, Math.min(1, (now.getTime() - start) / (end - start)));
  return { month: `${p.year}-${String(p.month).padStart(2, "0")}`, fraction,
    positionPercent: fraction * 100, calculatedAt: now.getTime() };
}

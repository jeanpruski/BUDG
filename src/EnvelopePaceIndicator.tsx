import { useMinuteClock } from "./useMinuteClock";
import { euro, type Budget } from "./domain";
import { envelopePace, hasEnvelopePace, type EnvelopePace } from "./envelopePace";

export function useEnvelopePace(budget: Pick<Budget, "id" | "status">, line: Parameters<typeof envelopePace>[1]) {
  const enabled = budget.status === "ACTIVE" && hasEnvelopePace(line);
  const now = useMinuteClock(enabled, budget.id);
  return envelopePace(budget, line, new Date(now));
}
export function EnvelopePaceDelta({ pace }: { pace: EnvelopePace }) {
  return <div className={`envelope-pace-delta${pace.ahead ? " is-ahead" : ""}`}>
    <dt>Écart au rythme</dt><dd>{pace.ahead ? "+" : ""}{euro(pace.deltaCents)}</dd>
  </div>;
}

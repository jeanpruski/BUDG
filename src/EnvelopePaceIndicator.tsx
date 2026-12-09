import { useEffect, useState } from "react";
import { euro, type Budget } from "./domain";
import { envelopePace, hasEnvelopePace, type EnvelopePace } from "./envelopePace";

export function useEnvelopePace(budget: Pick<Budget, "id" | "status">, line: Parameters<typeof envelopePace>[1]) {
  const [now, setNow] = useState(Date.now);
  const enabled = budget.status === "ACTIVE" && hasEnvelopePace(line);
  useEffect(() => {
    if (!enabled) return;
    const update = () => setNow(Date.now());
    const onVisibility = () => { if (document.visibilityState === "visible") update(); };
    update();
    const timer = window.setInterval(update, 60_000);
    window.addEventListener("focus", update);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", update);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [enabled, budget.id]);
  return envelopePace(budget, line, new Date(now));
}
export function EnvelopePaceDelta({ pace }: { pace: EnvelopePace }) {
  return <div className={`envelope-pace-delta${pace.ahead ? " is-ahead" : ""}`}>
    <dt>Écart au rythme</dt><dd>{pace.ahead ? "+" : ""}{euro(pace.deltaCents)}</dd>
  </div>;
}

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
export function EnvelopePaceDetails({ pace }: { pace: EnvelopePace }) {
  return <section className={`envelope-popup-section envelope-pace-details${pace.ahead ? " is-ahead" : ""}`} aria-label="Rythme des dépenses">
    <h3>Votre rythme à cette heure</h3>
    <dl>
      <div><dt>Repère conseillé</dt><dd>{euro(pace.referenceCents)}</dd></div>
      <div><dt>Déjà dépensé</dt><dd>{euro(pace.spentCents)}</dd></div>
      <div className="envelope-pace-delta"><dt>Écart</dt><dd>{pace.ahead ? "+" : ""}{euro(pace.deltaCents)}</dd></div>
    </dl>
  </section>;
}

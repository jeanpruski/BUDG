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
const timeFormat = new Intl.DateTimeFormat("fr-FR", {
  timeZone: "Europe/Paris", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit",
});
export function EnvelopePaceDetails({ pace }: { pace: EnvelopePace }) {
  return <section className={`envelope-popup-section envelope-pace-details${pace.ahead ? " is-ahead" : ""}`} aria-label="Rythme des dépenses">
    <h3>Votre rythme à cette heure</h3>
    <dl>
      <div><dt>Repère conseillé</dt><dd>{euro(pace.referenceCents)}</dd></div>
      <div><dt>Déjà dépensé</dt><dd>{euro(pace.spentCents)}</dd></div>
      <div className="envelope-pace-delta"><dt>Écart</dt><dd>{pace.ahead ? "+" : ""}{euro(pace.deltaCents)}</dd></div>
    </dl>
    <p className="envelope-pace-status">{pace.ahead ? `${euro(pace.deltaCents)} au-dessus du rythme` :
      pace.deltaCents === 0 ? "Dans le rythme" : `${euro(-pace.deltaCents)} de marge sur le rythme`}</p>
    <p className="envelope-pace-note">Calculé selon le temps écoulé dans le mois, à l’heure de Paris. Les paiements prévus restent hors dépenses enregistrées.</p>
    <time dateTime={new Date(pace.calculatedAt).toISOString()}>Actualisé le {timeFormat.format(pace.calculatedAt)}</time>
  </section>;
}

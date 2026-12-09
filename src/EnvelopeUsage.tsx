import type { EnvelopePace } from "./envelopePace";
import { euro } from "./domain";
import "./envelope-usage.css";

export function EnvelopeUsage({ name, spentCents, capacityCents, scheduledCents = 0, showLabels = true, pace }: {
  name: string; spentCents: number; capacityCents: number; scheduledCents?: number; showLabels?: boolean; pace?: EnvelopePace | null;
}) {
  const maximum = Math.max(1, capacityCents);
  const paid = Math.min(maximum, Math.max(0, spentCents));
  const planned = Math.min(maximum - paid, Math.max(0, scheduledCents));
  const remaining = capacityCents - spentCents - scheduledCents;
  const description = `${euro(spentCents)} payés, ${euro(scheduledCents)} prévus, ${remaining < 0 ? `${euro(-remaining)} de dépassement` : `${euro(remaining)} restants`} sur ${euro(capacityCents)} de budget`;
  const paceDescription = pace ? ` · Repère à cette heure : ${euro(pace.referenceCents)} · ${pace.ahead ? `${euro(pace.deltaCents)} au-dessus du rythme` : `${euro(-pace.deltaCents)} de marge sur le rythme`}` : "";
  return <span className="envelope-usage-block">
    <span className="envelope-usage-track" role="meter" aria-label={`Utilisation de ${name}`}
      aria-valuemin={0} aria-valuemax={maximum} aria-valuenow={paid + planned} aria-valuetext={description + paceDescription} title={description + paceDescription}>
      <span className="envelope-usage-fill" aria-hidden="true">
        <span className="envelope-usage-paid" style={{ width: `${paid / maximum * 100}%` }} />
        <span className="envelope-usage-planned" style={{ width: `${planned / maximum * 100}%` }} />
      </span>
      {pace && <span className={`envelope-pace-marker${pace.ahead ? " is-ahead" : ""}`} style={{ left: `${pace.positionPercent}%` }} aria-hidden="true" />}
    </span>
    <span className="envelope-usage">
      <span className="envelope-usage-paid-label">{euro(spentCents)}{showLabels && " payés"}</span>
      {scheduledCents > 0 && <span className="envelope-usage-planned-label">{euro(scheduledCents)}{showLabels && " prévus"}</span>}
      <span>{showLabels && "Budget "}{euro(capacityCents)}</span>
    </span>
    {scheduledCents > 0 && remaining < 0 && <span className="envelope-usage-warning">Dépassement prévu : {euro(-remaining)}</span>}
  </span>;
}

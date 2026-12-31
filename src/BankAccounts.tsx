import { canReverseAccountTransfer } from "./bankTransfers";
import { earlyReturnPlan, nextMonthBankPlan } from "./futureBudget";
import { ArrowDownLeft, ArrowUpRight, CheckCircle2, Landmark, Wallet } from "lucide-react";
import { AppState, Budget, ReserveBankPosition, bankAccounts, bankAllocationLabel, budgetSummary, euro, monthLabel } from "./domain";
import { Metric, displayDate } from "./ui";
import type { Actions } from "./screens";
import "./bank-accounts.css";

export function ReserveBankPanel({ budget, position, actions, readOnly = false }: {
  budget: Budget; position: ReserveBankPosition; actions: Actions; readOnly?: boolean;
}) {
  const editable = !readOnly && budget.status === "ACTIVE";
  return <div className="reserve-bank-panel">
    <div className="reserve-bank-heading"><Landmark size={18} aria-hidden="true" /><strong>{position.placed ? "Mis de côté" : "Votre réserve"}</strong>{position.placed && <CheckCircle2 size={17} aria-hidden="true" />}</div>
    <dl><div><dt>Sur le livret</dt><dd>{euro(position.savedCents)}</dd></div><div><dt>Encore sur le compte carte</dt><dd>{euro(position.onCheckingCents)}</dd></div></dl>
    {position.toReturnCents > 0 && <p className="bank-return-note">{euro(position.toReturnCents)} à rapatrier pour {position.mortgage ? "le prêt immobilier" : "les dépenses payées ou prévues"}.</p>}
    {position.estimatedCents > 0 && <p className="bank-note">Mensualité estimée à {euro(position.estimatedCents)} d’après la provision financée. Saisissez le prélèvement prévu pour préciser le montant.</p>}
    {editable && <div className="reserve-bank-actions">
      {position.toPlaceCents > 0 && actions.accountTransfer && <button type="button" className="primary full" onClick={() => actions.accountTransfer?.("TO_SAVINGS", position.id)}><ArrowUpRight size={17} aria-hidden="true" />Mettre de côté sur le livret</button>}
      {position.savedCents > 0 && actions.accountTransfer && <button type="button" className="secondary full" onClick={() => actions.accountTransfer?.("TO_CHECKING", position.id)}><ArrowDownLeft size={17} aria-hidden="true" />Rapatrier sur le compte carte</button>}
    </div>}
    <p className="bank-note">{position.pendingCents > 0 ? "Les sommes prévues pour les paiements restent sur le compte carte. " : ""}La prochaine provision reste due en totalité.</p>
  </div>;
}

export function PotBankPanel({ state, actions, readOnly = false }: { state: AppState; actions: Actions; readOnly?: boolean }) {
  const pot = bankAccounts(state).pot, editable = !readOnly && state.budget.status === "ACTIVE";
  return <section className="panel pot-bank-panel" aria-label="Emplacement du pot commun">
    <div><h2>Où est votre pot commun ?</h2><p>Le pot reste disponible pour vos projets, quel que soit le compte où il est conservé.</p></div>
    <dl><div><dt>Sur le compte carte</dt><dd>{euro(pot.onCheckingCents)}</dd></div><div><dt>Sur le livret</dt><dd>{euro(pot.savedCents)}</dd></div></dl>
    {pot.toReturnCents > 0 && <p className="bank-return-note">{euro(pot.toReturnCents)} à rapatrier pour les dépenses ou les enveloppes alimentées.</p>}
    {editable && actions.accountTransfer && <div className="bank-accounts-actions">
      {pot.toPlaceCents > 0 && <button className="primary" onClick={() => actions.accountTransfer?.("TO_SAVINGS", undefined, true)}><ArrowUpRight size={17} />Placer le pot sur le livret</button>}
      {pot.savedCents > 0 && <button className="secondary" onClick={() => actions.accountTransfer?.("TO_CHECKING", undefined, true)}><ArrowDownLeft size={17} />Rapatrier une partie du pot</button>}
    </div>}
  </section>;
}

export function BankAccounts({ state, actions, readOnly = false }: { state: AppState; actions?: Actions; readOnly?: boolean }) {
  const accounts = bankAccounts(state), future = nextMonthBankPlan(state), summary = budgetSummary(state.budget);
  const early = earlyReturnPlan(state);
  const alreadyOpened = early?.month === state.budget.id;
  const plans = state.scheduledExpenses.filter((entry) => entry.month === state.budget.id).reduce((sum, entry) => sum + entry.amountCents, 0);
  const editable = !readOnly && state.budget.status === "ACTIVE";
  const entries = [...state.accountTransfers].sort((a, b) => b.order - a.order);
  const inUseOnSavings = accounts.advanceSavingsCents - accounts.futureSavingsCents;
  const showExcludingAdvances = accounts.checkingCents !== accounts.checkingExcludingAdvancesCents;
  return <section className="bank-accounts" aria-label="Comptes bancaires">
    <div className={showExcludingAdvances ? "bank-account-metrics has-advances" : "bank-account-metrics"}>
      <Metric icon={Wallet} label="Compte commun avec carte" value={euro(accounts.checkingCents)} tone={accounts.checkingCents < 0 ? "amber" : "green"}
        detail={showExcludingAdvances ? `Dont ${euro(accounts.advancesOnCheckingCents)} d’avances pour le mois prochain` : undefined}
        projection={plans > 0 ? { label: "Après paiements prévus ce mois", value: euro(accounts.checkingCents - plans), negative: accounts.checkingCents - plans < 0 } : undefined} />
      {showExcludingAdvances && <Metric icon={Wallet} label="Compte carte hors avances" value={euro(accounts.checkingExcludingAdvancesCents)} tone={accounts.checkingExcludingAdvancesCents < 0 ? "amber" : "green"}
        detail="Enveloppes et pot commun disponibles sur ce compte"
        projection={plans > 0 ? { label: "Après paiements prévus ce mois", value: euro(accounts.checkingExcludingAdvancesCents - plans), negative: accounts.checkingExcludingAdvancesCents - plans < 0 } : undefined} />}
      <Metric icon={Landmark} label="Livret commun" value={euro(accounts.savingsCents)} tone="green"
        detail={`${euro(accounts.reserveSavingsCents)} de réserves · ${euro(accounts.potSavingsCents)} de pot commun · ${euro(accounts.futureSavingsCents)} pour le mois prochain${inUseOnSavings > 0 ? ` · ${euro(inUseOnSavings)} pour le mois courant` : ""}`} />
    </div>
    <div className="bank-accounts-footer"><span>Total commun <strong>{euro(accounts.totalCents)}</strong></span>
      <span>Encore à verser ce mois <strong>{euro(summary.missingCents)}</strong></span></div>
    <section className="bank-transfer-plan" aria-labelledby="bank-transfer-plan-title">
      <div className="bank-plan-heading"><div><span className="eyebrow">LES COMPTES AU CLAIR</span><h2 id="bank-transfer-plan-title">Virements à faire</h2></div>
        {!early && accounts.toPlaceCents === 0 && accounts.toReturnCents === 0 && <span className="bank-plan-done"><CheckCircle2 size={16} aria-hidden="true" />Tout est à jour</span>}</div>
      {(accounts.toPlaceCents > 0 || accounts.toReturnCents > 0) && <div className="bank-plan-now">
        {accounts.toPlaceCents > 0 && <div className="bank-plan-operation"><span className="bank-plan-icon"><ArrowUpRight size={20} aria-hidden="true" /></span><div><h3>Compte carte → Livret</h3>
          <p>{euro(accounts.reserveToPlaceCents)} de réserves · {euro(accounts.advanceToPlaceCents)} d’avances · {euro(accounts.pot.toPlaceCents)} de pot commun</p></div><strong>{euro(accounts.toPlaceCents)}</strong>
          {editable && actions?.accountTransfer && <button type="button" className="primary" onClick={() => actions.accountTransfer?.("TO_SAVINGS")}>Placer sur le livret</button>}</div>}
        {accounts.toReturnCents > 0 && <div className="bank-plan-operation bank-plan-return"><span className="bank-plan-icon"><ArrowDownLeft size={20} aria-hidden="true" /></span><div><h3>Livret → Compte carte</h3>
          <p>{accounts.mortgageReturnCents > 0 ? `Dont ${euro(accounts.mortgageReturnCents)} pour le prêt immobilier` : "Pour les dépenses du mois et les paiements prévus"}</p></div><strong>{euro(accounts.toReturnCents)}</strong>
          {alreadyOpened ? !readOnly && actions?.earlyReturn && <button type="button" className="primary" onClick={actions.earlyReturn}>Rapatrier pour {monthLabel(early.month)}</button>
            : editable && actions?.accountTransfer && <button type="button" className="primary" onClick={() => actions.accountTransfer?.("TO_CHECKING")}>Rapatrier vers le compte carte</button>}</div>}
      </div>}
      <div className="bank-plan-next"><div className="bank-plan-next-heading"><h3>À l’ouverture de {monthLabel(future.month)}</h3><span>Selon les avances déjà reçues et placées</span></div>
        <p className="bank-plan-budget">Budget prévu : {euro(future.plannedPaymentsCents)} pour le courant · {euro(future.plannedReservesCents)} de nouvelles réserves.</p>
        <dl><div><dt>À rapatrier pour le compte carte</dt><dd>{euro(future.toReturnCents)}{future.mortgageReturnCents > 0 && <small>dont {euro(future.mortgageReturnCents)} pour le prêt immobilier</small>}</dd></div>
          <div><dt>À laisser pour les nouvelles réserves</dt><dd>{euro(future.retainedCents)}</dd></div>
          <div><dt>Encore à verser pour ce mois</dt><dd>{euro(future.remainingCents)}</dd></div></dl>
        {early && !alreadyOpened && !readOnly && actions?.earlyReturn &&
          <button type="button" className="primary bank-early-return" onClick={actions.earlyReturn}>
            <ArrowDownLeft size={17} aria-hidden="true" />Rapatrier pour {monthLabel(early.month)}
          </button>}
        <p>Les nouvelles réserves s’ajoutent aux sommes déjà sur le livret. Le montant à rapatrier tient compte des prélèvements prévus et de l’argent déjà sur le compte carte.</p>
      </div>
      {editable && actions?.accountTransfer && accounts.savingsCents > 0 && accounts.toReturnCents === 0 && <button type="button" className="text-button bank-other-transfer" onClick={() => actions.accountTransfer?.("TO_CHECKING")}>Rapatrier un autre montant</button>}
      {editable && (accounts.toPlaceCents > 0 || accounts.toReturnCents > 0) && <p className="bank-note">Effectuez les virements dans votre banque, puis confirmez-les dans BUDG.</p>}
    </section>
    {entries.length > 0 && <details className="bank-transfer-history"><summary>Virements entre les comptes ({entries.length})</summary>
      <ol>{entries.map((entry) => {
        const reversed = state.accountTransfers.some((other) => other.reversalOf === entry.id);
        return <li key={entry.id}><div><strong>{entry.direction === "TO_SAVINGS" ? "Compte carte → Livret" : "Livret → Compte carte"}</strong><time dateTime={entry.date}>{displayDate(entry.date)}</time>
          <p>{entry.allocations.map((allocation) => `${bankAllocationLabel(state, allocation, entry.month)} : ${euro(allocation.amountCents)}`).join(" · ")}</p>
          {entry.note && <p>{entry.note}</p>}{reversed && <small>Saisie annulée</small>}
        </div><div className="bank-history-amount"><strong>{euro(entry.allocations.reduce((sum, allocation) => sum + allocation.amountCents, 0))}</strong>
          {!readOnly && !reversed && !entry.reversalOf && canReverseAccountTransfer(state, entry) && actions?.reverseAccountTransfer && <button type="button" className="text-button" aria-label={`Annuler la saisie du virement du ${displayDate(entry.date)} · ${entry.id}`} onClick={() => actions.reverseAccountTransfer?.(entry.id)}>Annuler la saisie</button>}
        </div></li>;
      })}</ol>
    </details>}
    {state.savingsAssignments.length > 0 && <details className="bank-transfer-history"><summary>Affectations aux réserves sur le livret ({state.savingsAssignments.length})</summary><ol>
      {[...state.savingsAssignments].reverse().map((entry) => <li key={entry.id}><div><strong>{monthLabel(entry.month)} · Avance affectée aux réserves</strong>
        <p>{entry.allocations.map((allocation) => `${bankAllocationLabel(state, allocation, entry.month)} : ${euro(allocation.amountCents)}`).join(" · ")}</p><small>Aucun virement bancaire : l’argent reste sur le livret.</small></div></li>)}
    </ol></details>}
  </section>;
}

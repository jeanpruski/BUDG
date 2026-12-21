import { ArrowDownLeft, ArrowUpRight, CheckCircle2, Landmark, Wallet } from "lucide-react";
import { AppState, Budget, ReserveBankPosition, bankAccounts, euro } from "./domain";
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
    {position.toReturnCents > 0 && <p className="bank-return-note">{euro(position.toReturnCents)} à rapatrier pour les dépenses payées ou prévues.</p>}
    {editable && <div className="reserve-bank-actions">
      {position.toPlaceCents > 0 && actions.accountTransfer && <button type="button" className="primary full" onClick={() => actions.accountTransfer?.("TO_SAVINGS", position.id)}><ArrowUpRight size={17} aria-hidden="true" />Mettre de côté sur le livret</button>}
      {position.savedCents > 0 && actions.accountTransfer && <button type="button" className="secondary full" onClick={() => actions.accountTransfer?.("TO_CHECKING", position.id)}><ArrowDownLeft size={17} aria-hidden="true" />Rapatrier sur le compte carte</button>}
    </div>}
    <p className="bank-note">{position.pendingCents > 0 ? "Les sommes prévues pour les paiements restent sur le compte carte. " : ""}La prochaine provision reste due en totalité.</p>
  </div>;
}

export function BankAccounts({ state, actions, readOnly = false }: { state: AppState; actions?: Actions; readOnly?: boolean }) {
  const accounts = bankAccounts(state);
  const plans = state.scheduledExpenses.filter((entry) => entry.month === state.budget.id).reduce((sum, entry) => sum + entry.amountCents, 0);
  const editable = !readOnly && state.budget.status === "ACTIVE";
  const entries = [...state.accountTransfers].sort((a, b) => b.order - a.order);
  return <section className="bank-accounts" aria-label="Comptes bancaires">
    <div className="bank-account-metrics">
      <Metric icon={Wallet} label="Compte commun avec carte" value={euro(accounts.checkingCents)} tone={accounts.checkingCents < 0 ? "amber" : "green"}
        detail="Solde calculé à partir des opérations enregistrées"
        projection={plans > 0 ? { label: "Après paiements prévus ce mois", value: euro(accounts.checkingCents - plans), negative: accounts.checkingCents - plans < 0 } : undefined} />
      <Metric icon={Landmark} label="Livret commun" value={euro(accounts.savingsCents)} tone="green" detail="Virements confirmés, répartis entre vos réserves" />
    </div>
    <div className="bank-accounts-footer"><span>Total commun <strong>{euro(accounts.totalCents)}</strong></span><span>À mettre de côté <strong>{euro(accounts.toPlaceCents)}</strong></span>
      {accounts.toReturnCents > 0 && <span className="bank-return-note">À rapatrier <strong>{euro(accounts.toReturnCents)}</strong></span>}
    </div>
    {editable && actions?.accountTransfer && <div className="bank-accounts-actions">
      <button type="button" className="primary" disabled={accounts.toPlaceCents <= 0} onClick={() => actions.accountTransfer?.("TO_SAVINGS")}><ArrowUpRight size={17} aria-hidden="true" />Mettre les réserves sur le livret</button>
      {accounts.savingsCents > 0 && <button type="button" className="secondary" onClick={() => actions.accountTransfer?.("TO_CHECKING")}><ArrowDownLeft size={17} aria-hidden="true" />Rapatrier vers le compte carte</button>}
    </div>}
    {entries.length > 0 && <details className="bank-transfer-history"><summary>Virements entre les comptes ({entries.length})</summary>
      <ol>{entries.map((entry) => {
        const reversed = state.accountTransfers.some((other) => other.reversalOf === entry.id);
        const budget = [state.budget, ...state.archivedBudgets].find((budget) => budget.id === entry.month)!;
        return <li key={entry.id}><div><strong>{entry.direction === "TO_SAVINGS" ? "Compte carte → Livret" : "Livret → Compte carte"}</strong><time dateTime={entry.date}>{displayDate(entry.date)}</time>
          <p>{entry.allocations.map((allocation) => `${budget.lines.find((line) => line.id === allocation.lineId)?.name ?? "Ancienne enveloppe"} : ${euro(allocation.amountCents)}`).join(" · ")}</p>
          {entry.note && <p>{entry.note}</p>}{reversed && <small>Saisie annulée</small>}
        </div><div className="bank-history-amount"><strong>{euro(entry.allocations.reduce((sum, allocation) => sum + allocation.amountCents, 0))}</strong>
          {editable && !reversed && !entry.reversalOf && entry.month === state.budget.id && actions?.reverseAccountTransfer && <button type="button" className="text-button" aria-label={`Annuler la saisie du virement du ${displayDate(entry.date)} · ${entry.id}`} onClick={() => actions.reverseAccountTransfer?.(entry.id)}>Annuler la saisie</button>}
        </div></li>;
      })}</ol>
    </details>}
  </section>;
}

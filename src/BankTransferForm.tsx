import { useId, useState } from "react";
import { AccountTransfer, AppState, bankAccounts, euro, parseMoney, today } from "./domain";
import { Form } from "./ui";
import "./bank-accounts.css";

export function BankTransferForm({ state, lineId, direction, busy, submit }: {
  state: AppState; lineId?: string; direction: AccountTransfer["direction"]; busy: boolean;
  submit: (data: FormData) => void;
}) {
  const accounts = bankAccounts(state), depositing = direction === "TO_SAVINGS";
  const lines = accounts.lines.filter((line) => (!lineId || line.id === lineId) && (depositing ? line.toPlaceCents > 0 : line.savedCents > 0));
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(lines.map((line) =>
    [line.id, ((depositing ? line.toPlaceCents : (line.toReturnCents || (lineId ? line.savedCents : 0))) / 100).toFixed(2)])));
  const [confirmed, setConfirmed] = useState(false);
  const previewId = useId();
  const month = state.budget.id;
  const maxDate = [today(), `${month}-${new Date(Number(month.slice(0, 4)), Number(month.slice(5)), 0).getDate()}`].sort()[0];
  let amountCents = 0, error = "";
  for (const line of lines) {
    try {
      const value = values[line.id]?.trim() ? parseMoney(values[line.id], true) : 0;
      if (value > (depositing ? line.toPlaceCents : line.savedCents)) error = `Montant trop élevé pour ${line.name}.`;
      amountCents += value;
    } catch { error = "Saisissez des montants valides, avec deux décimales maximum."; }
  }
  if (depositing && amountCents > accounts.checkingCents) error = "Le montant dépasse le solde du compte carte.";
  return <div className="bank-transfer-form">
    <p>{depositing ? "Faites le virement dans votre banque, puis confirmez ici la répartition entre vos réserves." : "Virez la somme du livret vers le compte carte dans votre banque, puis confirmez ici. Vous pourrez ensuite saisir la dépense normalement."}</p>
    <Form busy={busy} canSubmit={confirmed && !error && amountCents > 0 && state.budget.status === "ACTIVE"} submit={submit} button="Confirmer le virement effectué">
      <div className="bank-allocations">{lines.map((line) => <label className="field bank-allocation" key={line.id}>
        <span>{line.name}<small>{depositing ? "Disponible à placer" : "Sur le livret"} : {euro(depositing ? line.toPlaceCents : line.savedCents)}</small></span>
        <input aria-label={`Montant · ${line.name} (€)`} aria-describedby={previewId} name={`allocation:${line.id}`} type="text" inputMode="decimal" maxLength={20}
          value={values[line.id] ?? ""} onChange={(event) => setValues((previous) => ({ ...previous, [line.id]: event.target.value }))} />
      </label>)}</div>
      {!lines.length && <p>Aucun montant disponible pour ce virement.</p>}
      <label className="field">Date du virement effectué<input name="date" type="date" min={`${month}-01`} max={maxDate} defaultValue={maxDate} required /></label>
      <label className="field">Note (facultatif)<input name="note" type="text" maxLength={200} /></label>
      <div className="bank-transfer-preview" id={previewId} aria-live="polite">
        <strong>Total du virement : {euro(amountCents)}</strong>
        <dl><div><dt>Compte carte après virement</dt><dd>{euro(accounts.checkingCents + (depositing ? -amountCents : amountCents))}</dd></div>
          <div><dt>Livret après virement</dt><dd>{euro(accounts.savingsCents + (depositing ? amountCents : -amountCents))}</dd></div></dl>
        {error && <p className="text-red" role="alert">{error}</p>}
      </div>
      <label className="bank-confirm"><input name="confirmed" type="checkbox" required checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} /><span>Le virement a été effectué dans la banque.</span></label>
      <p className="bank-note">Ce transfert conserve les soldes des enveloppes et leur prochaine provision. Il n’ajoute ni dépense ni revenu.</p>
    </Form>
  </div>;
}

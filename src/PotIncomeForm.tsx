import { useState } from "react";
import { AppState, PotIncome, bankAccounts, euro, parseMoney, potSummary, today } from "./domain";
import { Form } from "./ui";

export function PotIncomeForm({ state, income, busy, submit }: {
  state: AppState; income?: PotIncome; busy: boolean; submit: (data: FormData) => void;
}) {
  const [amount, setAmount] = useState(income ? (income.amountCents / 100).toFixed(2) : "");
  const [description, setDescription] = useState(income?.description ?? "");
  const [confirmed, setConfirmed] = useState(false);
  let value = 0, error = "";
  if (amount.trim()) { try { value = parseMoney(amount); } catch { error = "Saisissez un montant positif avec deux décimales maximum."; } }
  const difference = value - (income?.amountCents ?? 0), bank = bankAccounts(state), pot = potSummary(state);
  const month = state.budget.id;
  const end = `${month}-${new Date(Number(month.slice(0, 4)), Number(month.slice(5)), 0).getDate()}`;
  const maxDate = [today(), end].sort()[0];
  return <div className="pot-income-form">
    <p>Enregistrez une somme réellement reçue sur le compte carte. Elle rejoint immédiatement le pot commun, sans modifier vos salaires ni vos contributions.</p>
    <Form busy={busy} canSubmit={confirmed && value > 0 && !error && !!description.trim() && state.budget.status === "ACTIVE"} submit={submit} button={income ? "Enregistrer la correction" : "Ajouter cette entrée au pot"}>
      <label className="field">Libellé<input name="description" value={description} required maxLength={200} placeholder="Ex. Remboursement du notaire · premier virement" onChange={(event) => setDescription(event.target.value)} /></label>
      <div className="form-grid"><label className="field">Montant reçu (€)<input name="amount" type="text" inputMode="decimal" required maxLength={20} value={amount} aria-invalid={!!error} onChange={(event) => setAmount(event.target.value)} /></label>
        <label className="field">Date de réception<input name="date" type="date" required min={`${month}-01`} max={maxDate} defaultValue={income?.date ?? (today().startsWith(month) ? today() : "")} /></label></div>
      {error && <p className="text-red" role="alert">{error}</p>}
      <div className="bank-transfer-preview" aria-live="polite"><dl><div><dt>Pot commun après enregistrement</dt><dd>{euro(pot.availableCents + difference)}</dd></div><div><dt>Compte carte après enregistrement</dt><dd>{euro(bank.checkingCents + difference)}</dd></div></dl></div>
      <label className="bank-confirm"><input name="received" type="checkbox" required checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} /><span>Cette somme a été reçue sur le compte carte.</span></label>
      <p className="bank-note">Pour deux virements bancaires, créez deux entrées avec leurs montants et dates exacts. Le placement sur le livret se confirme ensuite séparément.</p>
    </Form>
  </div>;
}

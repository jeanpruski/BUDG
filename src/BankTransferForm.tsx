import { useId, useState } from "react";
import { AccountTransfer, AppState, bankAccounts, bankAllocationKey, euro, monthLabel, parseMoney, today } from "./domain";
import { earlyReturnPlan } from "./futureBudget";
import { Form, displayDate } from "./ui";
import "./bank-accounts.css";

export function ReturnSummary({ accounts, month }: {
  accounts: Pick<ReturnType<typeof bankAccounts>, "toReturnCents" | "mortgageReturnCents">;
  month: string;
}) {
  if (!accounts.toReturnCents) return null;
  return <div className="bank-return-summary" aria-live="polite">
    <span>Livret → Compte carte · {monthLabel(month)}</span>
    <strong>{euro(accounts.toReturnCents)} à rapatrier</strong>
    {accounts.mortgageReturnCents > 0 && <span>dont {euro(accounts.mortgageReturnCents)} pour le prêt immobilier</span>}
  </div>;
}

export function BankTransferForm({ state, lineId, potOnly = false, direction, busy, submit }: {
  state: AppState; lineId?: string; potOnly?: boolean; direction: AccountTransfer["direction"]; busy: boolean;
  submit: (data: FormData) => void;
}) {
  const accounts = bankAccounts(state), depositing = direction === "TO_SAVINGS";
  const entries = [
    ...(!potOnly ? accounts.lines.map((line) => ({ ...line, allocation: { lineId: line.id } })) : []),
    ...(!lineId && !potOnly ? accounts.advances.map((advance) => ({ ...advance, allocation: { advanceId: advance.id } })) : []),
    ...(!lineId ? [{ ...accounts.pot, allocation: { pot: true as const } }] : []),
  ].filter((entry) => (!lineId || entry.id === lineId) && (depositing ? entry.toPlaceCents > 0 : entry.savedCents > 0))
    .sort((a, b) => depositing ? 0 : b.toReturnCents - a.toReturnCents)
    .map((entry) => ({ ...entry, key: bankAllocationKey(entry.allocation) }));
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(entries.map((entry) =>
    [entry.key, ((depositing ? entry.toPlaceCents : (entry.toReturnCents || (lineId || potOnly ? entry.savedCents : 0))) / 100).toFixed(2)])));
  const [confirmed, setConfirmed] = useState(false);
  const previewId = useId();
  const month = state.budget.id;
  const maxDate = [today(), `${month}-${new Date(Number(month.slice(0, 4)), Number(month.slice(5)), 0).getDate()}`].sort()[0];
  let amountCents = 0, error = "";
  for (const line of entries) {
    try {
      const value = values[line.key]?.trim() ? parseMoney(values[line.key], true) : 0;
      if (value > (depositing ? line.toPlaceCents : line.savedCents)) error = `Montant trop élevé pour ${line.name}.`;
      amountCents += value;
    } catch { error = "Saisissez des montants valides, avec deux décimales maximum."; }
  }
  if (depositing && amountCents > accounts.checkingCents) error = "Le montant dépasse le solde du compte carte.";
  const groupedReturn = !depositing && !lineId && !potOnly && accounts.toReturnCents > 0;
  if (month > today().slice(0, 7)) return <div className="bank-transfer-form">
    {groupedReturn && <ReturnSummary accounts={accounts} month={month} />}
    <p>Vous pourrez confirmer ce virement à partir du 1er {monthLabel(month)} dans <strong>Vue d’ensemble → Virements à faire</strong>.</p>
  </div>;
  return <div className="bank-transfer-form">
    {groupedReturn && <ReturnSummary accounts={accounts} month={month} />}
    <p>{depositing ? "Faites le virement dans votre banque, puis confirmez ici la répartition entre vos réserves, vos avances du mois prochain et votre pot commun." : "Virez la somme du livret vers le compte carte dans votre banque, puis confirmez ici. Vous pourrez ensuite saisir la dépense normalement."}</p>
    <Form busy={busy} canSubmit={confirmed && !error && amountCents > 0 && state.budget.status === "ACTIVE"} submit={submit} button="Confirmer le virement effectué">
      <div className="bank-allocations">{entries.map((line) => <label className="field bank-allocation" key={line.key}>
        <span>{line.name}<small>{depositing ? "Disponible à placer" : "Sur le livret"} : {euro(depositing ? line.toPlaceCents : line.savedCents)}</small></span>
        <input aria-label={`Montant · ${line.name} (€)`} aria-describedby={previewId} name={`allocation:${line.key}`} type="text" inputMode="decimal" maxLength={20}
          value={values[line.key] ?? ""} onChange={(event) => setValues((previous) => ({ ...previous, [line.key]: event.target.value }))} />
      </label>)}</div>
      {!entries.length && <p>Aucun montant disponible pour ce virement.</p>}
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

export function EarlyReturnForm({ state, busy, submit }: {
  state: AppState; busy: boolean; submit: (amountCents: number, date: string) => void;
}) {
  const plan = earlyReturnPlan(state);
  const [amount, setAmount] = useState(() => ((plan?.toReturnCents ?? 0) / 100).toFixed(2));
  const [confirmed, setConfirmed] = useState(false);
  if (!plan) return <p>Le rapatriement anticipé n’est plus disponible. Consultez la vue d’ensemble pour les virements restants.</p>;
  const accounts = bankAccounts(state);
  let cents = 0;
  try { cents = parseMoney(amount); } catch { /* Invalid while editing. */ }
  const valid = cents > 0 && cents <= plan.toReturnCents;
  return <div className="bank-transfer-form">
    <ReturnSummary accounts={plan} month={plan.month} />
    <p>Effectuez le virement dans votre banque, puis confirmez ici le montant viré le {displayDate(plan.date)}. Il restera réservé à {monthLabel(plan.month)}.</p>
    <Form busy={busy} canSubmit={valid && confirmed} button="Confirmer le virement effectué"
      submit={() => { if (valid && confirmed) submit(cents, plan.date); }}>
      <label className="field">Montant viré (€)
        <input type="text" name="amount" inputMode="decimal" maxLength={20} required value={amount}
          onChange={(event) => { setAmount(event.target.value); setConfirmed(false); }} />
      </label>
      {valid ? <div className="bank-transfer-preview" aria-live="polite">
        <dl>
          <div><dt>Compte carte après virement</dt><dd>{euro(accounts.checkingCents + cents)}</dd></div>
          <div><dt>Livret après virement</dt><dd>{euro(accounts.savingsCents - cents)}</dd></div>
          <div><dt>Reste à rapatrier</dt><dd>{euro(plan.toReturnCents - cents)}</dd></div>
        </dl>
      </div> : <p className="text-red" role="alert">Saisissez un montant entre 0,01 € et {euro(plan.toReturnCents)}.</p>}
      <label className="bank-confirm"><input type="checkbox" required checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
        <span>Le virement a été effectué dans la banque.</span></label>
    </Form>
  </div>;
}

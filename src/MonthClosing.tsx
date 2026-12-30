import { AppState, Budget, bankAccounts, budgetSummary, euro } from "./domain";
import type { Actions } from "./screens";

export function MonthClosing({
  state,
  budget,
  actions,
  readOnly = false,
}: {
  state?: AppState;
  budget: Budget;
  actions: Actions;
  readOnly?: boolean;
}) {
  if (readOnly) return null;
  const summary = budgetSummary(budget);
  const closed = budget.status === "CLOSED";
  const accounts = state?.budget.id === budget.id ? bankAccounts(state) : undefined;
  const reminders = [summary.unpaidBills.length > 0
    ? `${summary.unpaidBills.length} facture${summary.unpaidBills.length > 1 ? "s" : ""} à confirmer`
    : "Aucune facture à confirmer"];
  if (accounts) {
    if (accounts.reserveToPlaceCents > 0) reminders.push(`${euro(accounts.reserveToPlaceCents)} de réserves à placer sur le livret`);
    if (accounts.pot.toPlaceCents > 0) reminders.push(`${euro(accounts.pot.toPlaceCents)} de pot commun à placer sur le livret`);
    if (accounts.advanceToPlaceCents > 0) reminders.push(`${euro(accounts.advanceToPlaceCents)} d’avances à placer sur le livret`);
    if (accounts.toReturnCents > 0) reminders.push(`${euro(accounts.toReturnCents)} à rapatrier sur le compte carte`);
  } else if (summary.reservedCents > 0) {
    reminders.push(`${euro(summary.reservedCents)} dans les réserves`);
  }
  return (
    <div className="panel closing-panel">
      <div>
        <h2>{closed ? "Mois clôturé" : "Terminer le mois"}</h2>
        <p>
          {closed
            ? "Le surplus reste dans votre pot commun. Vous pouvez préparer le mois suivant."
            : reminders.join(" · ")}
        </p>
      </div>
      <button className="primary" onClick={closed ? actions.next : actions.close}>
        {closed ? "Préparer le mois suivant" : "Vérifier et clôturer"}
      </button>
    </div>
  );
}

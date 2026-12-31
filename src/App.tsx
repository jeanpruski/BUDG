import { PotIncomeForm } from "./PotIncomeForm";
import { BankTransferForm, EarlyReturnForm } from "./BankTransferForm";
import { earlyReturnPlan, nextMonthBankPlan } from "./futureBudget";
import { saveAccountTransfer, saveEarlyReturn, reverseAccountTransfer } from "./bankTransfers";
import { MonthProgress } from "./MonthProgress";
import { AuthenticationGate, SessionControls } from "./auth";
import { BrandMark } from "./BrandMark";
import { BACKUP_WARNING_EVENT, RemoteUser, serverStorageMode } from "./remote";
import { readAllocation } from "./AllocationFields";
import { MobileMenu } from "./MobileMenu";
import { MonthClosing } from "./MonthClosing";
import { MonthlyIncomePanel } from "./MonthlyIncomePanel";
import { FutureBudgetPanel } from "./FutureBudgetPanel";
import { AdvanceUseForm } from "./AdvanceUseForm";
import { EnvelopeAmountForm } from "./EnvelopeAmountForm";
import { PotTransferForm } from "./PotTransferForm";
import { BillCloseForm, BillReopenForm, activeBillClosure } from "./BillClosing";
import { TrackingStartForm, TrackingStartPanel } from "./TrackingStart";
import { startTrackingAtMonth } from "./budgetStart";
import { EnvelopeCoach } from "./guide";
import { HeroArt, LoadingScreen, Spinner, Toast } from "./visuals";
import {
  HouseholdForm,
  MonthlyIncomeForm,
  LineForm,
  ExpenseForm,
  PaymentForm,
} from "./forms";
import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  LockKeyhole,
  Sparkles,
  CheckCircle2,
  Download,
  History as HistoryIcon,
  Home,
  Plus,
  Settings,
  Users,
  WalletCards,
} from "lucide-react";
import {
  AppState,
  AdvancePayment,
  AmountScope,
  BudgetLine,
  Expense,
  ScheduledExpense,
  Payment,
  PotExpense,
  PotIncome,
  potSummary,
  bankAccounts,
  budgetSummary,
  euro,
  monthLabel,
  nextMonth,
  parseMoney,
  today,
  validateState,
} from "./domain";
import {
  closeMonth,
  finishEnvelopeMonth,
  reopenEnvelopeMonth,
  closeBill,
  reopenBill,
  configureHousehold,
  initialState,
  savePotExpense,
  savePotIncome,
  removePotIncome,
  removePotExpense,
  savePotTransfer,
  removePotTransfer,
  removeExpense,
  removeLine,
  removePayment,
  resetState,
  resetEverything,
  saveExpense,
  saveScheduledExpense,
  removeScheduledExpense,
  confirmScheduledExpense,
  saveLine,
  saveLineAmount,
  removeLineAmount,
  savePayment,
  saveAdvancePayment,
  removeAdvancePayment,
  useAdvance,
  removeAdvanceUse,
  setSettled,
  confirmMonthlyIncomes,
  saveMonthlyIncomes,
  uid,
} from "./store";
import { Backup, exportBackup, repository, storageLabel } from "./repository";
import {
  Actions,
  Dashboard,
  Envelopes,
  History,
  Members,
  CommonPot,
  Transactions,
} from "./screens";
import { Field, Form, Metric, Modal } from "./ui";

type View =
  | "dashboard"
  | "budget"
  | "payments"
  | "pot"
  | "history"
  | "settings";
type Dialog =
  | { type: "earlyReturn" }
  | { type: "accountTransfer"; direction: "TO_SAVINGS" | "TO_CHECKING"; lineId?: string; potOnly?: boolean }
  | { type: "line"; line?: BudgetLine; template?: BudgetLine }
  | { type: "lineAmount"; lineId: string }
  | { type: "trackingStart" }
  | { type: "expense"; lineId?: string; expense?: Expense; scheduled?: ScheduledExpense; confirmDebit?: boolean }
  | { type: "payment"; memberId?: string; payment?: Payment; advance?: AdvancePayment; month?: string }
  | { type: "advanceUse"; advanceId: string }
  | { type: "close" }
  | { type: "monthlyIncome"; mode: "current" | "schedule" | "open" }
  | { type: "coach" }
  | { type: "potIncome"; income?: PotIncome }
  | { type: "potExpense"; expense?: PotExpense }
  | { type: "potTransfer"; lineId?: string }
  | { type: "billClose" | "billReopen"; lineId: string }
  | {
      type: "confirm";
      title: string;
      message: string;
      action: (s: AppState) => AppState;
      intent?: "restore";
    };
const navigation = [
  ["budget", "Enveloppes", WalletCards],
  ["dashboard", "Vue d’ensemble", Home],
  ["payments", "Versements", Users],
  ["pot", "Pot commun", ArrowRight],
  ["history", "Historique", HistoryIcon],
  ["settings", "Paramètres", Settings],
] as const;
const errorMessage = (error: unknown) =>
  error instanceof Error
    ? error.name === "ZodError"
      ? "Certaines données sont invalides. Vérifiez les montants, les dates et les champs obligatoires."
      : error.message
    : String(error);

export default function App() {
  return (
    <>
      {serverStorageMode ? (
        <AuthenticationGate>
          {(user, logout) => <BudgetApp key={`${user.id}:${user.role}`} user={user} logout={logout} />}
        </AuthenticationGate>
      ) : <BudgetApp />}
      <MonthProgress />
    </>
  );
}
function BudgetApp({ user, logout }: { user?: RemoteUser; logout?: () => void }) {
  const readOnly = user?.role === "viewer";
  const [desktopLayout, setDesktopLayout] = useState(() =>
    typeof window !== "undefined" && window.matchMedia("(min-width: 761px)").matches);
  useEffect(() => {
    const media = window.matchMedia("(min-width: 761px)");
    const update = () => setDesktopLayout(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  const [state, setState] = useState<AppState | null>(null);
  const current = useRef<AppState | null>(null),
    locked = useRef(false);
  const [view, setView] = useState<View>("budget"),
    [dialog, setDialog] = useState<Dialog | null>(null);
  const [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(true);
  const [loadingTask, setLoadingTask] = useState<"import" | "backups" | null>(
    null,
  );
  const [backups, setBackups] = useState<Backup[]>([]);
  const [backupWarnings, setBackupWarnings] = useState<string[]>([]);
  useEffect(() => {
    if (!serverStorageMode) return;
    const onBackupWarning = (event: Event) => {
      setBackupWarnings((event as CustomEvent<string[]>).detail);
    };
    window.addEventListener(BACKUP_WARNING_EVENT, onBackupWarning);
    return () => window.removeEventListener(BACKUP_WARNING_EVENT, onBackupWarning);
  }, []);
  useEffect(() => {
    let active = true;
    repository
      .load()
      .then((saved) => {
        if (active) {
          const s = saved ?? initialState();
          current.current = s;
          setState(s);
        }
      })
      .catch((e) => {
        if (active) setError(errorMessage(e));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    if (!serverStorageMode || (!readOnly && dialog)) return;
    let active = true;
    let refreshing = false;
    async function refresh() {
      if (refreshing || locked.current) return;
      refreshing = true;
      const startingState = current.current;
      try {
        const saved = await repository.load();
        if (active && !locked.current && current.current === startingState) {
          const next = saved ?? initialState();
          current.current = next;
          setState(next);
          setError("");
        }
      } catch (e) {
        if (active) setError(errorMessage(e));
      } finally { refreshing = false; }
    }
    const onFocus = () => { void refresh(); };
    const timer = window.setInterval(onFocus, 30_000);
    window.addEventListener("focus", onFocus);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [readOnly, dialog]);
  async function commit(
    change: (s: AppState) => AppState,
    message = "Modification enregistrée",
    intent?: "restore",
  ) {
    if (readOnly) {
      setError("Votre compte est en lecture seule. Seul un compte éditeur peut modifier le budget.");
      return false;
    }
    if (locked.current || !current.current) return false;
    locked.current = true;
    setBusy(true);
    setNotice("");
    setError("");
    try {
      const previous = current.current;
      const next = await repository.save(change(previous), previous.revision, intent ? { intent } : undefined);
      current.current = next;
      setState(next);
      if (!next.configured) {
        setView("budget");
        setBackups([]);
      }
      setNotice(message);
      return true;
    } catch (e) {
      setError(errorMessage(e));
      return false;
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }
  async function submit(change: (s: AppState) => AppState, message?: string, intent?: "restore") {
    const ok = await commit(change, message, intent);
    if (ok) setDialog(null);
    return ok;
  }
  function attempt(action: () => void) {
    try {
      action();
    } catch (e) {
      setError(errorMessage(e));
    }
  }
  function open(next: Dialog) {
    if (readOnly) {
      setError("Votre compte est en lecture seule.");
      return;
    }
    setError("");
    setDialog(next);
  }
  function confirm(
    title: string,
    message: string,
    action: (s: AppState) => AppState,
    intent?: "restore",
  ) {
    open({ type: "confirm", title, message, action, intent });
  }
  function go(next: View) {
    setView(next);
    setNotice("");
    setError("");
  }
  const actions: Actions = {
    line: (line) => open({ type: "line", line }),
    amount: (line) => open({ type: "lineAmount", lineId: line.id }),
    expense: (lineId, expense) => open({ type: "expense", lineId, expense }),
    scheduledExpense: (scheduled, confirmDebit) => open({ type: "expense", scheduled, confirmDebit }),
    removeScheduledExpense: (id) => confirm("Annuler ce paiement prévu ?", "Il sera retiré des prévisions. Aucun débit ni mouvement bancaire ne sera créé.", (s) => removeScheduledExpense(s, id)),
    payment: (memberId, payment) =>
      open({ type: "payment", memberId, payment }),
    removeLine: (id) =>
      confirm(
        "Supprimer cette enveloppe ?",
        "Seules les enveloppes sans dépenses, sans réserve reportée et sans transfert du pot peuvent être supprimées.",
        (s) => removeLine(s, id),
      ),
    removeExpense: (id) =>
      confirm(
        "Supprimer cette dépense ?",
        "Le montant sera rendu disponible dans l’enveloppe. Une facture sera à nouveau marquée comme restant à régler.",
        (s) => removeExpense(s, id),
      ),
    removePayment: (id) =>
      confirm(
        "Supprimer ce versement ?",
        "Le solde du compte et les contributions seront recalculés.",
        (s) => removePayment(s, id),
      ),
    settle: (id, settled) =>
      confirm(
        settled
          ? "Confirmer la facture réglée ?"
          : "Remettre cette facture à régler ?",
        settled
          ? "Confirmez qu’aucun paiement supplémentaire n’est attendu pour cette facture ce mois-ci. Cette action n’ajoute aucune dépense."
          : "Cette facture devra être confirmée à nouveau avant la clôture.",
        (s) => setSettled(s, id, settled),
      ),
    close: () => open({ type: "close" }),
    finishEnvelopeMonth: (lineId) => confirm(
      "Terminer cette enveloppe pour ce mois ?",
      "Le solde restera dans cette enveloppe, sans dépense ni transfert vers le pot commun. Il sera reporté tant qu’il n’est pas dépensé. Le mois suivant demandera la totalité de sa nouvelle provision, en plus du report. Un paiement réel rouvrira automatiquement le suivi du mois.",
      (s) => finishEnvelopeMonth(s, lineId),
    ),
    reopenEnvelopeMonth: (lineId) => confirm(
      "Rouvrir le suivi de cette enveloppe ?",
      "Le suivi du mois sera de nouveau ouvert. Aucun paiement ni virement n’est créé. Les réserves provenant des mois précédents restent conservées.",
      (s) => reopenEnvelopeMonth(s, lineId),
    ),
    closeBill: (lineId) => open({ type: "billClose", lineId }),
    reopenBill: (lineId) => open({ type: "billReopen", lineId }),
    next: () => open({ type: "monthlyIncome", mode: "open" }),
    potIncome: (income) => open({ type: "potIncome", income }),
    removePotIncome: (id) => confirm("Supprimer cette entrée du pot ?", "Cette correction retire la somme des soldes calculés. Sa trace reste dans le journal. Une entrée déjà utilisée ne peut pas être retirée si elle rend le pot négatif.", (s) => removePotIncome(s, id)),
    potExpense: (expense) => open({ type: "potExpense", expense }),
    earlyReturn: () => open({ type: "earlyReturn" }),
    accountTransfer: (direction, lineId, potOnly) => open({ type: "accountTransfer", direction, lineId, potOnly }),
    reverseAccountTransfer: (id) => confirm("Annuler cette saisie de virement ?", "Cette correction sera conservée dans le journal. Aucun virement bancaire ne sera effectué. Utilisez-la uniquement si la saisie ne correspond pas au mouvement réel.", (s) => reverseAccountTransfer(s, id)),
    potTransfer: (lineId) => open({ type: "potTransfer", lineId }),
    removePotTransfer: (id) => confirm(
      "Annuler ce transfert ?",
      "Le montant sera rendu au pot commun et retiré de l’enveloppe. Aucun mouvement bancaire n’est effectué.",
      (s) => removePotTransfer(s, id),
    ),
    removePotExpense: (id) =>
      confirm(
        "Supprimer cette dépense du pot commun ?",
        "Le montant redeviendra disponible dans le pot commun. Aucun mouvement bancaire n’est effectué.",
        (s) => removePotExpense(s, id),
      ),
  };
  async function readImport(file?: File) {
    if (readOnly || !file || loadingTask) return;
    setLoadingTask("import");
    try {
      if (file.size > 10_000_000)
        throw new Error("Le fichier est trop volumineux (10 Mo maximum).");
      const restored = validateState(JSON.parse(await file.text()));
      confirm(
        "Restaurer cette sauvegarde ?",
        `Elle contient ${restored.budget.label}, ${restored.archivedBudgets.length} mois archivé(s) et remplacera les données actuelles. Une copie automatique des données actuelles sera conservée.`,
        (s) => ({ ...restored, revision: s.revision }),
        "restore",
      );
    } catch (e) {
      setError(`Import impossible. ${errorMessage(e)}`);
    } finally {
      setLoadingTask(null);
    }
  }
  async function listBackups() {
    if (loadingTask) return;
    setLoadingTask("backups");
    try {
      setBackups(await repository.backups());
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoadingTask(null);
    }
  }
  if (loading) return <LoadingScreen />;
  if (!state) return serverStorageMode ? (
    <main className="auth-stage"><section className="panel auth-card">
      {user && logout && <SessionControls user={user} signOut={logout} />}
      <h1>Budget indisponible</h1>
      <p className="alert error" role="alert">{error}</p>
      <p>Les données du serveur n’ont pas été remplacées.</p>
      <button className="primary" onClick={() => window.location.reload()}>Réessayer</button>
    </section></main>
  ) : <Recovery error={error} />;
  const b = state.budget,
    summary = budgetSummary(b);
  const closeDialog = () => {
    if (!busy) {
      setDialog(null);
      setError("");
    }
  };
  const budgetActions = !readOnly && view === "budget" && state.configured && b.status === "ACTIVE" ? (
    <div className="budget-actions budget-toolbar">
      <button className="secondary" disabled={busy} onClick={() => actions.line()}>
        <WalletCards size={17} aria-hidden="true" /> Nouvelle enveloppe
      </button>
      <button
        className="primary"
        disabled={busy || !b.lines.some((line) => !activeBillClosure(b, line.id))}
        onClick={() => actions.expense()}
      >
        <Plus size={17} aria-hidden="true" /> Une dépense
      </button>
    </div>
  ) : null;
  const activeDialogError = error ? (
    <p className="alert error" role="alert">
      {error}
    </p>
  ) : null;
  return (
    <div className="app-shell">
      <MobileMenu
        home={() => go("budget")}
        footer={user && logout ? <SessionControls user={user} signOut={logout} /> : undefined}
      >
        {(close) =>
          navigation.map(([id, title, Icon]) => (
            <button
              key={id}
              className={view === id ? "active" : ""}
              aria-current={view === id ? "page" : undefined}
              onClick={() => {
                go(id);
                close();
              }}
            >
              <Icon size={20} />
              <span>{title}</span>
            </button>
          ))
        }
      </MobileMenu>
      <aside>
        <a
          className="logo"
          href="#"
          onClick={(e) => {
            e.preventDefault();
            go("budget");
          }}
        >
          <span className="brand-symbol">
            <BrandMark />
          </span>
          <b>BUDG</b>
        </a>
        <nav aria-label="Navigation principale">
          {navigation.map(([id, title, Icon]) => (
            <button
              key={id}
              className={view === id ? "active" : ""}
              aria-current={view === id ? "page" : undefined}
              onClick={() => go(id)}
            >
              <Icon size={19} />
              <span>{title}</span>
            </button>
          ))}
        </nav>
        <div className="sidebar-note">
          <div className="sidebar-note-line" />
        </div>
        <div className="sidebar-footer">
          {user && logout ? <SessionControls user={user} signOut={logout} /> : <>
            <span className="privacy-label">
              <LockKeyhole size={12} />
              Local · vos données restent ici
            </span>
            <small>{state.members.map((m) => m.name).join(" & ")}</small>
          </>}
        </div>
      </aside>
      <main className={view === "budget" ? "envelopes-view" : undefined}>
        <header>
          <div>
            <p className="eyebrow">
              {b.label}{" "}
              <span className={`badge ${b.status === "CLOSED" ? "green" : ""}`}>
                {b.status === "CLOSED" ? "Clôturé" : "En cours"}
              </span>
            </p>
            <h1>{navigation.find((n) => n[0] === view)?.[1]}</h1>
          </div>
          <div className="header-actions">
            {desktopLayout && budgetActions}
            {!(user && logout) && (
              <span className="saved">
                {busy ? <Spinner small /> : <CheckCircle2 size={15} />}
                {busy ? "Enregistrement…" : "En local"}
              </span>
            )}
          </div>
        </header>
        {readOnly && <p className="remote-viewer-notice">Lecture seule · Les changements du budget sont actualisés automatiquement.</p>}
        {!dialog && error && (
          <p className="alert error" role="alert">
            {error}
          </p>
        )}
        {backupWarnings.length > 0 && (
          <div className="alert warning" role="alert">
            <strong>Le budget a bien été enregistré.</strong>
            <p>Une archive mensuelle reste en attente de sauvegarde ou de vérification.</p>
            <ul>{backupWarnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul>
          </div>
        )}
        {notice && <Toast message={notice} dismiss={() => setNotice("")} />}
        {loadingTask === "import" && (
          <div className="task-indicator" role="status">
            <Spinner small />
            Lecture de votre sauvegarde…
          </div>
        )}
        <fieldset
          className="workspace"
          disabled={busy}
          aria-busy={busy}
          key={view}
        >
          {!state.configured && readOnly ? (
            <section className="panel remote-waiting"><h2>Votre budget sera bientôt disponible</h2><p>Un compte éditeur doit d’abord préparer le foyer et les enveloppes. Cette page se mettra à jour automatiquement.</p></section>
          ) : !state.configured ? (
            <section className="panel onboarding">
              <div className="onboarding-story">
                <span className="eyebrow">VOTRE NOUVEAU RITUEL À DEUX</span>
                <h2>
                  Les comptes au clair.
                  <br />
                  <em>Les projets en tête.</em>
                </h2>
                <HeroArt />
                <div className="onboarding-trust">
                  <LockKeyhole size={15} />
                  <span>Un espace privé, juste pour vous.</span>
                </div>
              </div>
              <div className="onboarding-form">
                <span className="eyebrow">Étape 1 · Faisons connaissance</span>
                <h2>Préparons votre budget à deux</h2>
                <p>
                  On commence par vos prénoms et vos salaires mensuels nets.
                  Ensuite, je vous accompagne pour le logement, les courses et
                  vos projets. Quelques petites étapes, et chacun saura quelle
                  est sa part.
                </p>
                <HouseholdForm
                  state={state}
                  busy={busy}
                  submit={(data) =>
                    attempt(() => {
                      const month = String(data.get("month"));
                      void commit(
                        (s) =>
                          configureHousehold(
                            s,
                            s.members.map((m) =>
                              String(data.get(`name-${m.id}`)),
                            ),
                            s.members.map((m) =>
                              parseMoney(data.get(`income-${m.id}`), true),
                            ),
                            month,
                            month,
                          ),
                        "Votre foyer est prêt. Renseignez maintenant les montants des enveloppes.",
                      ).then((ok) => {
                        if (ok) {
                          go("budget");
                          open({ type: "coach" });
                        }
                      });
                    })
                  }
                />
                <hr />
                <label className="field">
                  Vous avez déjà une sauvegarde BUDG ?
                  <input
                    type="file"
                    disabled={loadingTask !== null}
                    accept=".json,application/json"
                    onChange={(e) => {
                      void readImport(e.target.files?.[0]);
                      e.target.value = "";
                    }}
                  />
                </label>
              </div>
            </section>
          ) : (
            <>
              {view === "budget" && <TrackingStartPanel state={state} readOnly={readOnly} open={() => open({ type: "trackingStart" })} />}
              {view === "dashboard" && <Dashboard state={state} actions={actions} readOnly={readOnly} />}
              {view === "budget" && (
                <>
                  {!desktopLayout && budgetActions}
                  <Envelopes state={state} budget={b} actions={actions} readOnly={readOnly} potAvailableCents={potSummary(state).availableCents} scheduledExpenses={state.scheduledExpenses} />
                  <MonthClosing state={state} budget={b} actions={actions} readOnly={readOnly} />
                </>
              )}
              {view === "payments" && (
                <>
                  <MonthlyIncomePanel
                    state={state}
                    readOnly={readOnly}
                    edit={() => open({ type: "monthlyIncome", mode: "current" })}
                    prepare={() => open({ type: "monthlyIncome", mode: "schedule" })}
                  />
                  <FutureBudgetPanel state={state} readOnly={readOnly}
                    add={() => open({ type: "payment", month: nextMonth(b.id) })}
                    edit={(advance) => open({ type: "payment", advance })}
                    use={(advanceId) => open({ type: "advanceUse", advanceId })}
                    remove={(id) => confirm("Supprimer cette avance ?", "Le montant sera retiré du solde réel et de la somme réservée au mois prochain.", (s) => removeAdvancePayment(s, id))}
                    returnUse={(id) => confirm("Rendre cette somme à l’avance ?", "La somme sera retirée du pot commun et à nouveau réservée au mois prochain. Si elle est encore dans une enveloppe, annulez d’abord son transfert vers cette enveloppe.", (s) => removeAdvanceUse(s, id))}
                  />
                  <Members budget={b} actions={actions} readOnly={readOnly} />
                  <Transactions budget={b} actions={actions} mode="payments" readOnly={readOnly} />
                </>
              )}
              {view === "pot" && <CommonPot state={state} actions={actions} readOnly={readOnly} />}
              {view === "history" && <History state={state} />}
              {view === "settings" && (
                <div className="settings-layout">
                  <section className="panel">
                    <h2>Votre foyer et vos salaires</h2>
                    <p>
                      Le mois d’effet conserve les anciennes répartitions. Une
                      modification ne change jamais un mois clôturé.
                    </p>
                    {readOnly ? (
                      <dl>{b.members.map((member) => <div key={member.id}><dt>{member.name}</dt><dd>{euro(member.incomeCents)}</dd></div>)}</dl>
                    ) : (
                    <HouseholdForm
                      state={state}
                      busy={busy}
                      submit={(data) =>
                        attempt(() => {
                          void commit((s) =>
                            configureHousehold(
                              s,
                              s.members.map((m) =>
                                String(data.get(`name-${m.id}`)),
                              ),
                              s.members.map((m) =>
                                parseMoney(data.get(`income-${m.id}`), true),
                              ),
                              String(data.get("month")),
                            ),
                          );
                        })
                      }
                    />
                    )}
                    <details>
                      <summary>Historique et changements programmés</summary>
                      {[...state.incomeHistory]
                        .sort((a, c) =>
                          c.effectiveFrom.localeCompare(a.effectiveFrom),
                        )
                        .map((h) => (
                          <p key={`${h.memberId}-${h.effectiveFrom}`}>
                            {
                              state.members.find((m) => m.id === h.memberId)
                                ?.name
                            }{" "}
                            · {euro(h.amountCents)} · à partir de{" "}
                            {monthLabel(h.effectiveFrom)}
                          </p>
                        ))}
                    </details>
                  </section>
                  <section className="panel">
                    <h2>Sauvegardes</h2>
                    <p>
                      {storageLabel}. Les 20 versions précédentes sont
                      conservées automatiquement.
                    </p>
                    <p className="hint">
                      {serverStorageMode
                        ? "Conservez aussi un export dans un dossier sauvegardé indépendamment du serveur."
                        : "Exportez aussi un fichier dans un dossier sauvegardé : les copies locales ne protègent pas d’une perte de l’ordinateur ou d’un effacement du navigateur."}
                    </p>
                    <div className="stack">
                      <button
                        className="secondary"
                        onClick={() => exportBackup(state)}
                      >
                        <Download size={17} />
                        Exporter une sauvegarde
                      </button>
                      {!readOnly && <>
                      <label className="field">
                        Importer une sauvegarde BUDG
                        <input
                          type="file"
                          disabled={loadingTask !== null}
                          accept=".json,application/json"
                          onChange={(e) => {
                            void readImport(e.target.files?.[0]);
                            e.target.value = "";
                          }}
                        />
                      </label>
                      </>}
                      <button
                        className="secondary"
                        disabled={loadingTask !== null}
                        aria-busy={loadingTask === "backups"}
                        onClick={() => {
                          void listBackups();
                        }}
                      >
                        {loadingTask === "backups" && <Spinner small />}
                        {loadingTask === "backups"
                          ? "Chargement des copies…"
                          : "Afficher les copies automatiques"}
                      </button>
                      {backups.map((copy) => (
                        <div className="backup-row" key={copy.id}>
                          <span>
                            {copy.createdAt
                              ? new Date(copy.createdAt).toLocaleString("fr-FR")
                              : `Version ${copy.state.revision}`}{" "}
                            · {copy.state.budget.label}
                          </span>
                          {readOnly ? <button className="text-button" onClick={() => exportBackup(copy.state)}>Exporter</button> : (
                          <button
                            className="text-button"
                            onClick={() =>
                              attempt(() => {
                                const restored = validateState(copy.state);
                                confirm(
                                  "Restaurer cette version ?",
                                  "Les données actuelles seront remplacées et conservées dans une nouvelle copie automatique.",
                                  (s) => ({
                                    ...restored,
                                    revision: s.revision,
                                  }),
                                  "restore",
                                );
                              })
                            }
                          >
                            Restaurer
                          </button>
                          )}
                        </div>
                      ))}
                    </div>
                    {!readOnly && <>
                    <hr />
                    <h3>Repartir sans opérations</h3>
                    <p>
                      Conserve vos noms, vos revenus et vos enveloppes. Supprime
                      les dépenses, versements, réserves reportées et archives.
                    </p>
                    <button
                      className="danger-button"
                      onClick={() =>
                        confirm(
                          "Effacer les opérations financières ?",
                          "Les opérations, le pot commun et les archives seront effacés. Vos enveloppes et vos revenus sont conservés. Une copie automatique sera créée.",
                          resetState,
                          "restore",
                        )
                      }
                    >
                      Effacer les opérations
                    </button>
                    <hr />
                    <h3>Recommencer depuis le début</h3>
                    <p>
                      Remet les salaires à zéro, efface vos prénoms, vos
                      enveloppes personnalisées et toutes les opérations. Vous
                      retrouvez le guide de démarrage et les enveloppes
                      proposées, sans montant.
                    </p>
                    <button
                      className="danger-button"
                      onClick={() =>
                        confirm(
                          "Tout réinitialiser ?",
                          "Vos prénoms, salaires, changements de revenus programmés, enveloppes personnalisées, dépenses, versements, réserves, pot commun et archives seront retirés du budget actif. Vous reviendrez au premier écran. Une sauvegarde automatique sera conservée pour pouvoir revenir en arrière ; les sauvegardes existantes ne sont pas supprimées.",
                          resetEverything,
                          "restore",
                        )
                      }
                    >
                      Tout réinitialiser
                    </button>
                    </>}
                  </section>
                  <section className="panel usage">
                    <h2>Votre routine en quatre étapes</h2>
                    <ol>
                      <li>
                        Préparez les enveloppes et vérifiez la contribution de
                        chacun.
                      </li>
                      <li>
                        Enregistrez les virements reçus sur le compte commun.
                      </li>
                      <li>
                        Saisissez les achats et prélèvements réellement
                        effectués.
                      </li>
                      <li>
                        Clôturez le mois pour garder le surplus dans le pot
                        commun, puis préparez le suivant.
                      </li>
                    </ol>
                    <p>
                      Le solde affiché est calculé à partir de vos saisies.
                      Aucune connexion bancaire ni aucun virement automatique.
                    </p>
                  </section>
                </div>
              )}
            </>
          )}
        </fieldset>
      </main>
      {!readOnly && dialog?.type === "line" && (
        <Modal
          title={dialog.line ? "Modifier l’enveloppe" : "Nouvelle enveloppe"}
          close={closeDialog}
        >
          {activeDialogError}
          <LineForm
            line={dialog.line ?? dialog.template}
            members={b.members}
            busy={busy}
            submit={(data) =>
              attempt(() => {
                const day = String(data.get("dueDay") ?? "");
                void submit((s) =>
                  saveLine(s, {
                    id: dialog.line?.id ?? uid(),
                    name: String(data.get("name")),
                    plannedCents: parseMoney(data.get("amount"), true),
                    ...readAllocation(data, s.budget.members),
                    expenseGroup: String(
                      data.get("group"),
                    ) as BudgetLine["expenseGroup"],
                    kind: String(data.get("kind")) as BudgetLine["kind"],
                    dueDay: day ? Number(day) : undefined,
                  }, dialog.line ? { scope: String(data.get("amountScope")) as AmountScope } : undefined),
                );
              })
            }
          />
        </Modal>
      )}
      {!readOnly && dialog?.type === "lineAmount" && (() => {
        const line = b.lines.find((entry) => entry.id === dialog.lineId);
        if (!line) return null;
        return (
          <Modal title={`Montants par mois · ${line.name}`} close={closeDialog}>
            {activeDialogError}
            <EnvelopeAmountForm
              line={line}
              budgetMonth={b.id}
              busy={busy}
              closedBill={!!activeBillClosure(b, line.id)}
              submit={(data) => attempt(() => {
                const amount = parseMoney(data.get("amount"), true);
                void commit(
                  (s) => saveLineAmount(s, line.id, amount, String(data.get("amountMonth")), String(data.get("amountScope")) as AmountScope),
                  "Montant enregistré et contributions recalculées. Vous pouvez programmer un autre mois.",
                );
              })}
              remove={(month, scope) => {
                void commit((s) => removeLineAmount(s, line.id, month, scope), "Programmation retirée et contributions recalculées.");
              }}
            />
          </Modal>
        );
      })()}
      {!readOnly && dialog?.type === "trackingStart" && (
        <Modal title="Démarrer le suivi après la préparation" close={closeDialog}>
          {activeDialogError}
          <TrackingStartForm state={state} busy={busy} submit={(data) => {
            void submit(
              (s) => startTrackingAtMonth(s, String(data.get("startMonth"))),
              "Le suivi est démarré. Votre préparation est sauvegardée et ne compte pas dans les bilans.",
            );
          }} />
        </Modal>
      )}
      {!readOnly && dialog?.type === "expense" && (
        <Modal
          title={
            dialog.confirmDebit ? "Confirmer le débit réel" : dialog.scheduled ? "Modifier le paiement prévu" : dialog.expense ? "Modifier la dépense" : "Enregistrer une dépense"
          }
          close={closeDialog}
        >
          {activeDialogError}
          <ExpenseForm
            state={state}
            lineId={dialog.lineId}
            expense={dialog.expense}
            scheduled={dialog.scheduled}
            confirmDebit={dialog.confirmDebit}
            busy={busy}
            submit={(data) =>
              attempt(() => {
                void submit(
                  (s) => {
                    const expense = { id: dialog.scheduled?.id ?? dialog.expense?.id ?? uid(),
                      lineId: String(data.get("lineId")), amountCents: parseMoney(data.get("amount")),
                      date: String(data.get("date")), description: String(data.get("description")),
                    };
                    if (data.get("scheduled") === "true") return saveScheduledExpense(s, expense);
                    return dialog.scheduled ? confirmScheduledExpense(s, dialog.scheduled.id, expense, data.get("settled") === "on") : saveExpense(s, expense, data.get("settled") === "on");
                  },
                  data.get("scheduled") === "true" ? dialog.expense ? "Paiement remis dans les prévisions et soldes recalculés." : String(data.get("date")) <= today() ? "Paiement enregistré et traitement automatique actualisé." : "Paiement prévu enregistré, sans débit immédiat du compte." : "Dépense enregistrée et déduite de l’enveloppe.",
                );
              })
            }
          />
        </Modal>
      )}
      {!readOnly && dialog?.type === "payment" && (
        <Modal
          title={
            dialog.payment || dialog.advance
              ? "Modifier le versement"
              : "Enregistrer un versement reçu"
          }
          close={closeDialog}
        >
          {activeDialogError}
          <PaymentForm
            state={state}
            memberId={dialog.memberId}
            payment={dialog.payment}
            advance={dialog.advance}
            defaultMonth={dialog.month}
            busy={busy}
            submit={(data) =>
              attempt(() => {
                void submit(
                  (s) => {
                    const payment = {
                      id: dialog.advance?.id ?? dialog.payment?.id ?? uid(),
                      memberId: String(data.get("memberId")),
                      amountCents: parseMoney(data.get("amount")),
                      date: String(data.get("date")), note: String(data.get("note")),
                    };
                    const month = String(data.get("month"));
                    if (month === nextMonth(s.budget.id)) return saveAdvancePayment(s, { ...payment, receivedMonth: s.budget.id, month });
                    if (month !== s.budget.id) throw new Error("Choisissez le mois courant ou le mois prochain.");
                    return savePayment(s, payment);
                  },
                  String(data.get("month")) === nextMonth(b.id) ? "Avance enregistrée et réservée au mois prochain." : "Versement enregistré : les enveloppes sont actualisées.",
                );
              })
            }
          />
        </Modal>
      )}
      {!readOnly && dialog?.type === "advanceUse" && (
        <Modal title="Utiliser une partie de l’avance" close={closeDialog}>
          {activeDialogError}
          <AdvanceUseForm state={state} advanceId={dialog.advanceId} busy={busy} submit={(data) => attempt(() => {
            void submit((s) => useAdvance(s, { id: uid(), advanceId: dialog.advanceId,
              amountCents: parseMoney(data.get("amount")), date: String(data.get("date")), note: String(data.get("note")),
            }, String(data.get("lineId")) || undefined), "Somme rendue disponible ce mois. La prévision du mois prochain est actualisée.");
          })} />
        </Modal>
      )}
      {!readOnly && dialog?.type === "coach" && (
        <Modal title="Construisons vos enveloppes" close={closeDialog}>
          {activeDialogError}
          <EnvelopeCoach
            state={state}
            busy={busy}
            save={(line, amount) =>
              commit(
                (s) => saveLine(s, { ...line, plannedCents: amount }),
                "Une enveloppe de plus, votre budget prend forme !",
              )
            }
            finish={() => {
              setDialog(null);
              go("budget");
            }}
            custom={() => {
              setDialog(null);
              go("budget");
            }}
          />
        </Modal>
      )}
      {!readOnly && dialog?.type === "monthlyIncome" && (
        <Modal title={`Salaires pour ${monthLabel(dialog.mode === "current" ? b.id : nextMonth(b.id))}`} close={closeDialog}>
          {activeDialogError}
          <MonthlyIncomeForm
            state={state}
            busy={busy}
            mode={dialog.mode}
            submit={(data) =>
              attempt(() => {
                const incomes = state.members.map((m) =>
                  parseMoney(data.get(`income-${m.id}`), true),
                );
                void submit(
                  (s) => dialog.mode === "open"
                    ? confirmMonthlyIncomes(s, incomes)
                    : saveMonthlyIncomes(s, incomes, dialog.mode === "current" ? s.budget.id : nextMonth(s.budget.id)),
                  dialog.mode === "current"
                    ? "Salaires du mois enregistrés et contributions recalculées."
                    : dialog.mode === "schedule"
                      ? "Salaires du prochain mois enregistrés."
                      : "Salaires confirmés et nouveau mois préparé.",
                ).then((ok) => {
                  if (ok && dialog.mode === "open" && current.current) {
                    const needsReturn = bankAccounts(current.current).toReturnCents > 0;
                    setView(needsReturn ? "dashboard" : "budget");
                    if (earlyReturnPlan(current.current)) actions.earlyReturn?.();
                    else if (needsReturn) actions.accountTransfer?.("TO_CHECKING");
                  }
                });
              })
            }
          />
        </Modal>
      )}
      {!readOnly && dialog?.type === "close" && (
        <Modal title={`Clôturer ${b.label}`} close={closeDialog}>
          {activeDialogError}
          <p>
            Vérifiez que tous les achats et prélèvements du mois ont été saisis.
            La clôture fige les dépenses et les versements.
          </p>
          <div className="metrics two">
            <Metric
              label="Encore à verser"
              value={euro(summary.missingCents)}
            />
            <Metric
              label="Réserves reportées au mois suivant"
              value={euro(summary.reservedCents)}
              detail="L’argent reste sur son compte actuel, sans nouveau virement."
            />
          </div>
          {summary.unpaidBills.length > 0 && (
            <div className="alert warning">
              Factures à confirmer :{" "}
              {summary.unpaidBills.map((l) => l.name).join(", ")}. Enregistrez
              leur paiement ou confirmez qu’il ne reste rien à régler dans
              Enveloppes.
            </div>
          )}
          <Metric
            label="Surplus à conserver dans le pot commun"
            value={euro(summary.surplusCents)}
            detail="Les réserves affectées sont exclues de ce montant"
            tone="green"
          />
          <p className="hint">
            Cette somme reste sur le compte commun. Elle sera identifiée « Pot
            commun », sans remboursement personnel et sans nouveau virement.
            Elle s’ajoute au pot existant de{" "}
            {euro(potSummary(state).availableCents)}.
          </p>
          {state.scheduledExpenses.some((entry) => entry.month === b.id) && <p className="alert warning">Des paiements sont encore prévus pour ce mois. Confirmez-les, reportez-les ou annulez-les depuis leur enveloppe avant de clôturer.</p>}
          <Form
            busy={busy}
            canSubmit={!state.scheduledExpenses.some((entry) => entry.month === b.id)}
            button="Clôturer et conserver le surplus"
            submit={() => {
              void submit(
                closeMonth,
                "Mois clôturé. Le surplus a rejoint votre pot commun.",
              ).then((ok) => {
                if (!ok || !current.current) return;
                if (nextMonthBankPlan(current.current).toReturnCents > 0) {
                  setView("budget");
                  actions.next();
                } else setView("pot");
              });
            }}
          >
            <label className="checkbox">
              <input type="checkbox" required />
              Toutes les dépenses du mois sont enregistrées.
            </label>
          </Form>
        </Modal>
      )}
      {!readOnly && (dialog?.type === "billClose" || dialog?.type === "billReopen") && (() => {
        const line = summary.lines.find((entry) => entry.id === dialog.lineId);
        if (!line || line.kind === "RESERVE") return null;
        const closure = activeBillClosure(b, line.id);
        return (
          <Modal title={`${dialog.type === "billClose" ? "Clôturer" : "Rouvrir"} ${line.kind === "FIXED" ? "la facture" : "le budget du mois"} · ${line.name}`} close={closeDialog}>
            {activeDialogError}
            {dialog.type === "billClose" && !closure && <BillCloseForm line={line} busy={busy} submit={() => {
              void submit((s) => closeBill(s, line.id), `${line.kind === "FIXED" ? "Facture clôturée" : "Budget clôturé"}. Son surplus est disponible dans le pot commun.`);
            }} />}
            {dialog.type === "billReopen" && closure && <BillReopenForm isBill={line.kind === "FIXED"} amountCents={closure.amountCents}
              potAvailableCents={potSummary(state).availableCents} busy={busy} submit={() => {
                void submit((s) => reopenBill(s, line.id), `${line.kind === "FIXED" ? "Facture rouverte" : "Budget rouvert"}. Son surplus a été repris du pot commun.`);
              }} />}
          </Modal>
        );
      })()}
      {!readOnly && dialog?.type === "earlyReturn" && (
        <Modal title="Rapatrier pour le mois prochain" close={closeDialog}>
          {activeDialogError}
          <EarlyReturnForm state={state} busy={busy} submit={(amount, date) => {
            void submit((s) => saveEarlyReturn(s, amount, date), "Virement confirmé. La somme est réservée au mois prochain.");
          }} />
        </Modal>
      )}
      {!readOnly && dialog?.type === "accountTransfer" && (
        <Modal title={dialog.direction === "TO_SAVINGS" ? "Mettre de côté sur le livret" : "Rapatrier sur le compte carte"} close={closeDialog}>
          {activeDialogError}
          <BankTransferForm state={state} direction={dialog.direction} lineId={dialog.lineId} potOnly={dialog.potOnly} busy={busy} submit={(data) => attempt(() => {
            if (data.get("confirmed") !== "on") throw new Error("Confirmez d’abord que le virement a été effectué dans la banque.");
            const allocations = Array.from(data.entries()).filter(([key, value]) => key.startsWith("allocation:") && String(value).trim())
              .map(([key, value]) => ({ ...(key.slice(11) === "pot" ? { pot: true as const } : key.slice(11).startsWith("advance:") ? { advanceId: key.slice(19) } : { lineId: key.slice(16) }), amountCents: parseMoney(value, true) })).filter((allocation) => allocation.amountCents > 0);
            void submit((s) => saveAccountTransfer(s, { id: uid(), direction: dialog.direction, date: String(data.get("date")), note: String(data.get("note") ?? ""), allocations }), "Virement confirmé. Les soldes des deux comptes ont été mis à jour.");
          })} />
        </Modal>
      )}
      {!readOnly && dialog?.type === "potTransfer" && (
        <Modal title="Alimenter depuis le pot commun" close={closeDialog}>
          {activeDialogError}
          <PotTransferForm state={state} lineId={dialog.lineId} busy={busy} submit={(data) => attempt(() => {
            void submit((s) => savePotTransfer(s, {
              id: uid(),
              lineId: String(data.get("lineId")),
              amountCents: parseMoney(data.get("amount")),
              date: String(data.get("date")),
              note: String(data.get("note") ?? ""),
            }), "Transfert enregistré : le renfort est disponible dans l’enveloppe.");
          })} />
        </Modal>
      )}
      {!readOnly && dialog?.type === "potIncome" && (
        <Modal title={dialog.income ? "Modifier l’entrée du pot" : "Ajouter de l’argent au pot"} close={closeDialog}>
          {activeDialogError}
          <PotIncomeForm state={state} income={dialog.income} busy={busy} submit={(data) => attempt(() => {
            if (data.get("received") !== "on") throw new Error("Confirmez que cette somme a été réellement reçue sur le compte carte.");
            void submit((s) => savePotIncome(s, { id: dialog.income?.id ?? uid(), amountCents: parseMoney(data.get("amount")), date: String(data.get("date")), description: String(data.get("description")) }), "Entrée enregistrée dans le pot commun.");
          })} />
        </Modal>
      )}
      {!readOnly && dialog?.type === "potExpense" && (
        <Modal
          title={
            dialog.expense
              ? "Modifier la dépense du pot commun"
              : "Utiliser le pot commun"
          }
          close={closeDialog}
        >
          {activeDialogError}
          <p>
            Disponible :{" "}
            <b>
              {euro(
                potSummary(state).availableCents +
                  (dialog.expense?.amountCents ?? 0),
              )}
            </b>
            . Enregistrez un achat déjà payé depuis le compte commun ; il sera
            identifié « Pot commun ».
          </p>
          <Form
            busy={busy}
            submit={(data) =>
              attempt(() => {
                void submit(
                  (s) =>
                    savePotExpense(s, {
                      id: dialog.expense?.id ?? uid(),
                      amountCents: parseMoney(data.get("amount")),
                      date: String(data.get("date")),
                      description: String(data.get("description")),
                    }),
                  "Dépense enregistrée dans le pot commun.",
                );
              })
            }
          >
            <Field
              label="Montant payé (€)"
              name="amount"
              value={dialog.expense ? dialog.expense.amountCents / 100 : ""}
            />
            <Field
              label="Date de la dépense"
              name="date"
              type="date"
              value={dialog.expense?.date ?? today()}
              max={today()}
            />
            <Field
              label="Description"
              name="description"
              value={dialog.expense?.description}
              placeholder="Ex. Sortie à deux"
            />
          </Form>
        </Modal>
      )}
      {!readOnly && dialog?.type === "confirm" && (
        <Modal title={dialog.title} close={closeDialog}>
          {activeDialogError}
          <p>{dialog.message}</p>
          <div className="actions">
            <button className="secondary" disabled={busy} onClick={closeDialog}>
              Annuler
            </button>
            <button
              className="primary"
              disabled={busy}
              onClick={() => {
                void submit(dialog.action, undefined, dialog.intent);
              }}
            >
              {busy && <Spinner />}
              {busy ? "Enregistrement…" : "Confirmer"}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
function Recovery({ error }: { error: string }) {
  const [message, setMessage] = useState(error),
    [copies, setCopies] = useState<Backup[]>([]);
  const [candidate, setCandidate] = useState<AppState | null>(null),
    [busy, setBusy] = useState(false);
  async function choose(file?: File) {
    if (!file) return;
    try {
      if (file.size > 10_000_000) throw new Error("Fichier trop volumineux.");
      setCandidate(validateState(JSON.parse(await file.text())));
    } catch (e) {
      setMessage(errorMessage(e));
    }
  }
  async function restore() {
    if (!candidate || busy) return;
    setBusy(true);
    try {
      await repository.recover(candidate);
      window.location.reload();
    } catch (e) {
      setMessage(errorMessage(e));
      setBusy(false);
    }
  }
  return (
    <div className="loading panel">
      <h1>Récupérer votre budget</h1>
      <p className="alert error" role="alert">
        {message}
      </p>
      <p>
        Vos données n’ont pas été remplacées. Vous pouvez réessayer ou choisir
        une sauvegarde à restaurer.
      </p>
      <div className="stack">
        <button className="secondary" onClick={() => window.location.reload()}>
          Réessayer
        </button>
        <label className="field">
          Choisir une sauvegarde
          <input
            type="file"
            accept=".json,application/json"
            disabled={busy}
            onChange={(e) => {
              void choose(e.target.files?.[0]);
            }}
          />
        </label>
        <button
          className="secondary"
          disabled={busy}
          onClick={() => {
            void repository
              .backups()
              .then(setCopies)
              .catch((e) => setMessage(errorMessage(e)));
          }}
        >
          Afficher les copies automatiques
        </button>
        {copies.map((copy) => (
          <button
            className="secondary"
            key={copy.id}
            disabled={busy}
            onClick={() => {
              try {
                setCandidate(validateState(copy.state));
              } catch (e) {
                setMessage(errorMessage(e));
              }
            }}
          >
            Version {copy.state.revision} · {copy.state.budget.label}
          </button>
        ))}
        {candidate && (
          <div className="notice">
            <p>
              Restaurer {candidate.budget.label}, avec{" "}
              {candidate.archivedBudgets.length} mois archivé(s) ? Cette
              sauvegarde remplacera les données locales actuelles.
            </p>
            <button
              className="primary"
              disabled={busy}
              onClick={() => {
                void restore();
              }}
            >
              {busy && <Spinner />}
              {busy ? "Restauration…" : "Confirmer la restauration"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

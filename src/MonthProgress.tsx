import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { calendarMonthProgress } from "./calendarMonth";
import { useMinuteClock } from "./useMinuteClock";
import "./month-progress.css";

const dateFormat = new Intl.DateTimeFormat("fr-FR", {
  timeZone: "Europe/Paris", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit",
});
const percentFormat = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 });

export function MonthProgress() {
  const now = useMinuteClock(), progress = calendarMonthProgress(new Date(now));
  const ref = useRef<HTMLDivElement>(null), tooltipId = useId();
  const [host, setHost] = useState<HTMLElement | null>(() => typeof document === "undefined" ? null : document.body);
  const [pinned, setPinned] = useState(false), [dismissed, setDismissed] = useState(false);
  useEffect(() => {
    let stack: HTMLDialogElement[] = [];
    const sync = (records: MutationRecord[] = []) => {
      // DOM order can differ from opening order when a form opens over an envelope.
      for (const record of records) if (record.type === "attributes" && record.target instanceof HTMLDialogElement) {
        const dialog = record.target;
        stack = stack.filter(entry => entry !== dialog);
        if (dialog.isConnected && dialog.matches(":modal")) stack.push(dialog);
      }
      stack = stack.filter(dialog => dialog.isConnected && dialog.matches(":modal"));
      for (const dialog of document.querySelectorAll<HTMLDialogElement>("dialog:modal"))
        if (!stack.includes(dialog)) stack.push(dialog);
      setHost(stack.at(-1) ?? document.body);
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["open"] });
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const node = ref.current;
    if (!node || typeof node.showPopover !== "function") return;
    // A nonmodal top-layer surface stays fixed to the viewport, even inside
    // animated dialogs. Parenting it to the active dialog also preserves touch/focus.
    node.setAttribute("popover", "manual");
    node.showPopover();
    return () => { if (node.isConnected && node.matches(":popover-open")) node.hidePopover(); };
  }, [host]);
  useEffect(() => {
    if (!pinned) return;
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !ref.current?.contains(event.target)) setPinned(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [pinned]);
  if (!host || !progress) return null;
  const date = dateFormat.format(now), percent = percentFormat.format(progress.positionPercent);
  return createPortal(<div ref={ref} className="month-progress" role="progressbar" tabIndex={0}
    aria-label="Temps écoulé dans le mois" aria-valuemin={0} aria-valuemax={100}
    aria-valuenow={Number(progress.positionPercent.toFixed(2))} aria-valuetext={`${date}, ${percent} % du mois écoulé, heure de Paris`}
    aria-describedby={tooltipId} data-pinned={pinned} data-dismissed={dismissed}
    style={{ "--month-progress": `${progress.positionPercent}%` } as CSSProperties}
    onFocus={() => setDismissed(false)} onBlur={() => setPinned(false)}
    onPointerEnter={() => setDismissed(false)}
    onClick={event => { event.stopPropagation(); setDismissed(false); setPinned(value => !value); }}
    onKeyDown={event => {
      if (event.key === "Escape" && (!dismissed || pinned)) {
        event.preventDefault(); event.stopPropagation(); setPinned(false); setDismissed(true);
      }
    }}>
    <span className="month-progress-fill" aria-hidden="true" />
    <span className="month-progress-tooltip" id={tooltipId} role="tooltip">
      <span>{date}</span><strong>{percent} % du mois écoulé</strong>
    </span>
  </div>, host);
}

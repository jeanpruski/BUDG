import { BrandMark } from "./BrandMark";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Ellipsis, X } from "lucide-react";
import { moreNavigation, primaryNavigation, type View } from "./navigation";

export function MobileMenu({ view, navigate, footer }: {
  view: View;
  navigate: (view: View) => void;
  footer?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const inMore = moreNavigation.some(([id]) => id === view);

  useEffect(() => {
    if (!open) return;
    const panel = dialog.current!;
    panel.showModal();
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      panel.close();
      document.body.style.overflow = previous;
    };
  }, [open]);

  function select(id: View) {
    setOpen(false);
    navigate(id);
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  return (
    <>
      <div className="mobile-topbar">
        <button type="button" className="mobile-brand" onClick={() => select("budget")} aria-label="BUDG — accueil">
          <BrandMark /> <strong>BUDG</strong>
        </button>
      </div>
      <nav className="mobile-bottom-nav" aria-label="Navigation mobile">
        {primaryNavigation.map(([id, title, Icon]) => (
          <button type="button" key={id} aria-current={view === id ? "page" : undefined} onClick={() => select(id)}>
            <Icon size={21} aria-hidden="true" />
            <span>{title}</span>
          </button>
        ))}
        <button type="button" aria-expanded={open} aria-haspopup="dialog" aria-controls="mobile-navigation"
          aria-current={inMore && !open ? "true" : undefined} onClick={() => setOpen(true)}>
          <Ellipsis size={21} aria-hidden="true" />
          <span>Plus</span>
        </button>
      </nav>
      <dialog
        ref={dialog}
        id="mobile-navigation"
        className="mobile-drawer"
        aria-labelledby="mobile-menu-title"
        onCancel={(event) => {
          event.preventDefault();
          setOpen(false);
        }}
        onClick={(event) => {
          if (event.target !== event.currentTarget) return;
          const box = event.currentTarget.getBoundingClientRect();
          if (event.clientX < box.left || event.clientX > box.right ||
              event.clientY < box.top || event.clientY > box.bottom) setOpen(false);
        }}
      >
        <div className="mobile-drawer-heading">
          <h2 id="mobile-menu-title">Plus</h2>
          <button type="button" className="mobile-menu-toggle" aria-label="Fermer le menu" onClick={() => setOpen(false)}>
            <X size={21} aria-hidden="true" />
          </button>
        </div>
        <nav aria-label="Autres pages">
          {moreNavigation.map(([id, title, Icon]) => (
            <button type="button" key={id} className={view === id ? "active" : ""}
              aria-current={view === id ? "page" : undefined} onClick={() => select(id)}>
              <Icon size={20} aria-hidden="true" />
              <span>{title}</span>
            </button>
          ))}
        </nav>
        {footer && <div className="mobile-drawer-footer">{footer}</div>}
      </dialog>
    </>
  );
}

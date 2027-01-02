import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { MobileMenu } from "./MobileMenu";
import { navigation, type View } from "./navigation";

function render(view: View) {
  const html = renderToStaticMarkup(
    <MobileMenu view={view} navigate={vi.fn()} footer={<button>Déconnexion</button>} />,
  );
  const [bar, sheet] = html.split("<dialog");
  return { bar: bar.slice(bar.indexOf("<nav")), sheet };
}

describe("navigation mobile", () => {
  it("donne un accès direct aux deux pages principales et regroupe le reste dans Plus", () => {
    const { bar, sheet } = render("budget");
    expect(bar.match(/<button /g)).toHaveLength(3);
    expect(bar).toMatch(/Enveloppes.*Vue d’ensemble.*Plus/);
    expect(bar).toContain('aria-haspopup="dialog"');
    expect(sheet).not.toMatch(/Enveloppes|Vue d’ensemble/);
    expect(sheet).toMatch(/Versements.*Pot commun.*Historique.*Paramètres.*Déconnexion/);
    for (const [, title] of navigation) {
      expect((bar + sheet).split(`<span>${title}</span>`)).toHaveLength(2);
    }
  });

  it.each(navigation)("indique la page active pour %s", (id, label) => {
    const { bar, sheet } = render(id);
    const direct = id === "budget" || id === "dashboard";
    const current = bar.match(/<button [^>]*aria-current="[^"]+"[^>]*>.*?<span>(.*?)<\/span>/);
    expect(current?.[1]).toBe(direct ? label : "Plus");
    if (direct) expect(sheet).not.toContain("aria-current");
    else expect(sheet).toContain('aria-current="page"');
  });
});

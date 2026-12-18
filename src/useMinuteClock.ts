import { useEffect, useState } from "react";

export function useMinuteClock(enabled = true, refreshKey?: string) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!enabled) return;
    const update = () => setNow(Date.now());
    const onVisibility = () => { if (document.visibilityState === "visible") update(); };
    update();
    const timer = window.setInterval(update, 60_000);
    window.addEventListener("focus", update);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", update);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [enabled, refreshKey]);
  return now;
}

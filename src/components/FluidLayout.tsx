import { useSyncExternalStore } from "react";
import "./fluid.css";

const key = "observatory.homeLayout";
const listeners = new Set<() => void>();
let fluid = false;
try {
  fluid = localStorage.getItem(key) === "fluid";
} catch { /* Private window. */ }

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
export const useFluid = () => useSyncExternalStore(subscribe, () => fluid, () => false);

function choose(button: HTMLButtonElement, next: boolean) {
  if (next === fluid) return;
  button.closest(".usage")?.querySelector(".usage-body")?.scrollTo(0, 0);
  fluid = next;
  try {
    localStorage.setItem(key, next ? "fluid" : "classic");
  } catch { /* The choice still lasts for this session. */ }
  listeners.forEach((fn) => fn());
}

export function LayoutSwitch() {
  const on = useFluid();
  return (
    <div className="fluid-switch" role="group" aria-label="Home and workspace layout">
      <button type="button" aria-pressed={!on} onClick={(e) => choose(e.currentTarget, false)} title="Show the original layout">Classic</button>
      <button type="button" aria-pressed={on} onClick={(e) => choose(e.currentTarget, true)} title="Move your work around and open its conversation">Fluid</button>
    </div>
  );
}

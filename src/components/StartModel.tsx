// New task's "model · effort" choice in its run line (S139): Settings' launch
// model and effort for the kind (or the preset's) until one is picked, for
// this thread only. The menu is the strip's (StripMenus.tsx), with its rows
// and words; what it starts on is startModel.ts's.
import { useRef, useState } from "react";
import { launchFor, isPicked, startMenu, startWords, type Picked } from "../nebula/startModel";
import type { AgentKind } from "../nebula/types";
import { StripMenu, type Group } from "./reader/StripMenus";
import "./startModel.css";

export function StartModel(p: {
  kind: AgentKind;
  settings: Record<string, unknown>;
  preset?: Picked | null;
  picked: Picked;
  onPick: (picked: Picked) => void;
  disabled?: boolean;
}) {
  const [at, setAt] = useState<DOMRect | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const now = launchFor(p.kind, p.settings, p.preset, p.picked);
  const menu = startMenu(p.kind, now);
  if (!menu) return null;
  const set = (change: Picked) => () => p.onPick({ ...p.picked, ...change });
  const groups: Group[] = [
    { head: "Model", tight: true, rows: menu.models.map((r) => ({ ...r, pick: set({ model: r.id }) })) },
    { head: "Effort", scale: true, rows: menu.efforts.map((r) => ({ ...r, pick: set({ effort: r.id }) })) },
  ].filter((g) => g.rows.length);
  const base = startWords(launchFor(p.kind, p.settings, p.preset));

  return (
    <span className="start-model">
      <button
        ref={btn}
        type="button"
        className={`start-model-btn${isPicked(p.picked) ? " is-picked" : ""}`}
        aria-haspopup="menu"
        aria-expanded={!!at}
        aria-label={`Model and effort: ${startWords(now)}`}
        disabled={p.disabled}
        title="The model and effort this thread starts on. It doesn't change your default."
        onClick={(e) => setAt(e.currentTarget.getBoundingClientRect())}
      >
        {startWords(now)}
        <span className="start-model-caret" aria-hidden>
          ▾
        </span>
      </button>
      {isPicked(p.picked) && (
        <button
          type="button"
          className="start-model-reset"
          onClick={() => p.onPick({})}
          disabled={p.disabled}
          title={`Back to ${base}, as Settings has it`}
          aria-label={`Back to ${base}`}
        >
          ×
        </button>
      )}
      {at && (
        <StripMenu
          below
          at={at}
          title="Start this thread on"
          sub={menu.sub}
          groups={groups}
          footer={[]}
          onClose={() => {
            setAt(null);
            btn.current?.focus();
          }}
        />
      )}
    </span>
  );
}

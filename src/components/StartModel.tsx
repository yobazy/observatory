// New task's "model · effort" choice in its run line (S139), and a marked
// moment's (Moments.tsx): Settings' launch
// model and effort for the kind (or the preset's) until one is picked, for
// this thread only. The menu is the strip's (StripMenus.tsx), with its rows
// and words; what it starts on is startModel.ts's.
import { useRef, useState } from "react";
import { useModels } from "../nebula/models";
import { launchFor, isPicked, menuBelow, pickModel, startMenu, startWords, type Picked } from "../nebula/startModel";
import type { AgentKind } from "../nebula/types";
import { StripMenu, type Group } from "./reader/StripMenus";
import "./startModel.css";

export function StartModel(p: {
  kind: AgentKind;
  settings: Record<string, unknown>;
  preset?: Picked | null;
  picked: Picked;
  onPick: (picked: Picked) => void;
  /** The machine it starts on; here when left out. */
  machine?: string | null;
  disabled?: boolean;
  /** On a marked moment's card: which way its menu opens. Left out, it's
   *  whichever way has room. */
  card?: "up" | "down";
  /** A lead's (LeadCard.tsx), which may be running already. */
  lead?: boolean;
}) {
  const [at, setAt] = useState<DOMRect | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const offered = useModels(p.kind, p.machine ?? null, !!at);
  const now = launchFor(p.kind, p.settings, p.preset, p.picked);
  const menu = startMenu(p.kind, now, offered);
  if (!menu) return null;
  const groups: Group[] = [
    { head: "Model", tight: true, search: true, rows: menu.models.map((r) => ({ ...r, stay: true, pick: () => p.onPick(pickModel(offered.find((m) => m.id === r.id)!, now, p.picked)) })) },
    { head: "Effort", scale: true, none: menu.noEffort, rows: menu.efforts.map((r) => ({ ...r, stay: true, pick: () => p.onPick({ ...p.picked, effort: r.id }) })) },
  ].filter((g) => g.rows.length || g.none);
  const base = startWords(launchFor(p.kind, p.settings, p.preset), offered);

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
        title={`The model and effort ${p.lead ? "the lead runs" : "this thread starts"} on. It doesn't change your default.`}
        onClick={(e) => setAt(e.currentTarget.getBoundingClientRect())}
      >
        {startWords(now, offered)}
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
          title={p.lead ? `Back to ${base}` : `Back to ${base}, as Settings has it`}
          aria-label={`Back to ${base}`}
        >
          ×
        </button>
      )}
      {at && (
        <StripMenu
          below={p.card ? p.card === "down" : menuBelow(at, window.innerHeight)}
          over={!!p.card}
          at={at}
          title={p.lead ? "Run the lead on" : "Start this thread on"}
          sub={p.lead ? "For this lead only. New threads still start on Settings › Agents." : menu.sub}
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

// New task's "model · effort" choice in its run line (S139), and a marked
// moment's (Moments.tsx): Settings' launch
// model and effort for the kind (or the preset's) until one is picked, for
// this thread only. The menu is the strip's (StripMenus.tsx), with its rows
// and words; what it starts on is startModel.ts's.
import { useRef, useState } from "react";
import { useModels } from "../nebula/models";
import { effortChoices, launchFor, isPicked, menuBelow, startMenu, startWords, type Picked } from "../nebula/startModel";
import type { AgentKind } from "../nebula/types";
import { Part } from "./launch/RunLine";
import { StripMenu, startGroups } from "./reader/StripMenus";
import "./startModel.css";

export function StartModel(p: {
  kind: AgentKind;
  settings: Record<string, unknown>;
  preset?: Picked | null;
  picked: Picked;
  onPick: (picked: Picked, field: "model" | "effort" | "reset") => void;
  /** The machine it starts on; here when left out. */
  machine?: string | null;
  disabled?: boolean;
  /** On a marked moment's card, which its menus open over. */
  over?: boolean;
  /** The effort as a control of its own beside the model, not in its menu. */
  apart?: boolean;
  /** Home can still change projects after the model is chosen. */
  pickCurrent?: boolean;
  /** A lead's (LeadCard.tsx), which may be running already. */
  lead?: boolean;
}) {
  const [at, setAt] = useState<DOMRect | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  // What had the focus when its menu opened, which gets it back.
  const from = useRef<HTMLElement | null>(null);
  const offered = useModels(p.kind, p.machine ?? null, !!at);
  const now = launchFor(p.kind, p.settings, p.preset, p.picked);
  const menu = startMenu(p.kind, now, offered);
  if (!menu) return null;
  const own = launchFor(p.kind, p.settings, p.preset);
  const base = startWords(own, offered);
  const effort = p.apart ? effortChoices(menu.efforts.map((r) => r.id), own.effort, p.picked.effort) : null;
  const groups = startGroups(menu, offered, now, p.picked, p.onPick).filter((g) => !effort || !g.scale);
  // What the button says: without the effort where that has its own control.
  const said = p.apart ? { ...now, effort: null } : now;

  return (
    <span className="start-model">
      <button
        ref={btn}
        type="button"
        className={`start-model-btn${(p.apart ? p.picked.model : isPicked(p.picked)) ? " is-picked" : ""}`}
        aria-haspopup="menu"
        aria-expanded={!!at}
        aria-label={`${p.apart ? "Model" : "Model and effort"}: ${startWords(said)}`}
        disabled={p.disabled || !groups.length}
        title={!groups.length ? "No models available to choose from" : `The ${p.apart ? "model" : "model and effort"} ${p.lead ? "the lead runs" : "this thread starts"} on. It doesn't change your default.`}
        onClick={(e) => {
          const on = document.activeElement;
          from.current = on instanceof HTMLElement && on !== document.body ? on : e.currentTarget;
          setAt(e.currentTarget.getBoundingClientRect());
        }}
      >
        {startWords(said, offered)}
        {groups.length > 0 && <span className="start-model-caret" aria-hidden>▾</span>}
      </button>
      {effort && (
        <Part
          name="Effort"
          words={(effort.choices.find((c) => c.value === effort.value)?.label ?? "").replace(" (default)", "")}
          items={effort.choices.map((c) => ({ label: c.label, checked: c.value === effort.value, run: () => p.onPick({ ...p.picked, effort: c.value || null }, "effort") }))}
          changed={!!effort.value}
          disabled={p.disabled}
          note="How hard it thinks before it acts. It doesn't change your default."
          over={p.over}
        />
      )}
      {(isPicked(p.picked) || (p.apart && p.picked.effort === null)) && (
        <button
          type="button"
          className="start-model-reset"
          onClick={() => p.onPick({}, "reset")}
          disabled={p.disabled}
          title={p.lead ? `Back to ${base}` : `Back to ${base}, as Settings has it`}
          aria-label={`Back to ${base}`}
        >
          ×
        </button>
      )}
      {at && (
        <StripMenu
          pickCurrent={p.pickCurrent}
          below={menuBelow(at, window.innerHeight)}
          over={!!p.over}
          at={at}
          title={p.lead ? "Run the lead on" : "Start this thread on"}
          sub={p.lead ? "For this lead only. New threads still start on Settings › Agents." : menu.sub}
          groups={groups}
          footer={[]}
          onClose={() => {
            setAt(null);
            (from.current?.isConnected ? from.current : btn.current)?.focus();
          }}
        />
      )}
    </span>
  );
}

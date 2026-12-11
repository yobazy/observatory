import { useEffect, useRef, useState } from "react";
import { CARE_LEVELS, careLabel, careOf, type CareLevel } from "../nebula/care";
import { setThreadCare } from "../nebula/organize";
import { flash, useAppState } from "../nebula/store";
import type { Agent } from "../nebula/types";
import { Scrim } from "./Scrim";

const noteOf = (c: CareLevel | null) => CARE_LEVELS.find((x) => x.id === c)?.note ?? "";

/** How much care a thread gets before it counts as done (care.ts): Quick,
 *  Default or Careful, each saying what it does. One click picks and closes. */
export function CareDialog({ agent, onClose }: { agent: Agent; onClose: () => void }) {
  const value = careOf(useAppState().prefs, agent.id) ?? null;
  const dialog = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState<CareLevel | null>(value);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    dialog.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close.current();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const pick = (c: CareLevel | null) => {
    void setThreadCare(agent.id, c, agent.name).catch((e) => flash(`Couldn't save the care level: ${e}`));
    onClose();
  };
  return (
    <Scrim onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={dialog} className="dialog dialog-narrow task-color" role="dialog" aria-modal="true" aria-labelledby="care-title">
        <h2 id="care-title">Care for {agent.name}</h2>
        <div className="priority-row care-row" role="radiogroup" aria-labelledby="care-title">
          {CARE_LEVELS.map((c) => (
            <button
              key={c.label}
              role="radio"
              aria-checked={value === c.id}
              className={`priority-choice${value === c.id ? " is-on" : ""}`}
              onClick={() => pick(c.id)}
              onMouseEnter={() => setShown(c.id)}
              onFocus={() => setShown(c.id)}
              title={c.note}
            >
              {c.label}
            </button>
          ))}
        </div>
        <p className="priority-note" aria-live="polite">
          {noteOf(shown)}
        </p>
      </div>
    </Scrim>
  );
}

/** The quiet word on a thread's row when its care isn't Default. */
export function CareMark({ agent }: { agent: Agent }) {
  const care = careOf(useAppState().prefs, agent.id);
  if (!care || agent.archived) return null;
  return (
    <span className={`row-mark care-mark care-${care}`} title={`${careLabel(care)}: ${noteOf(care)}`}>
      {careLabel(care)}
    </span>
  );
}

/** The same in the thread's header, where a click changes it. */
export function CareButton({ agent }: { agent: Agent }) {
  const care = careOf(useAppState().prefs, agent.id);
  const [open, setOpen] = useState(false);
  if (agent.archived || (!care && !open)) return null;
  return (
    <>
      {care && (
        <button type="button" className={`care-mark care-${care}`} title={`${careLabel(care)}: ${noteOf(care)} Click to change.`} onClick={() => setOpen(true)}>
          {careLabel(care)}
        </button>
      )}
      {open && <CareDialog agent={agent} onClose={() => setOpen(false)} />}
    </>
  );
}

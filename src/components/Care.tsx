import { useEffect, useRef, useState } from "react";
import { CARE_LEVELS, careDefaultLabel, careOf, type CareDefault, type CareLevel, type CareSource } from "../nebula/care";
import { PERMISSION_LABELS, useCards } from "../nebula/cards";
import { leadIds } from "../nebula/lead";
import { setThreadCare } from "../nebula/organize";
import { flash, openSettings, useAppState } from "../nebula/store";
import { permissionsOf, projectOfAgent, threadCare } from "../nebula/threadCare";
import type { Agent } from "../nebula/types";
import { Scrim } from "./Scrim";

const noteOf = (c: CareLevel | null) => CARE_LEVELS.find((x) => x.id === c)?.note ?? "";
const fromWords = (from: CareSource) => (from === "thread" ? "" : from === "project" ? "the project's default" : "the default in Settings");

/** A thread's care as the app reads it (threadCare), kept current with the cards. */
function useThreadCare(agentId: string) {
  const state = useAppState();
  return threadCare(state, agentId, useCards());
}

/** How much care a thread gets before it counts as done (care.ts): Quick,
 *  Default or Careful, each saying what it does. One click picks and closes.
 *  Default says what it gives and where that's set. */
export function CareDialog({ agent, onClose }: { agent: Agent; onClose: () => void }) {
  const state = useAppState();
  const value = careOf(state.prefs, agent.id) ?? null;
  const project = projectOfAgent(state, agent.id);
  const inherited = threadCare({ ...state, prefs: { ...state.prefs, careLevels: {} } }, agent.id, useCards());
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
  const defaultLabel = `Default (${careDefaultLabel(inherited.level)})`;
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
              {c.id ? c.label : defaultLabel}
            </button>
          ))}
        </div>
        <p className="priority-note" aria-live="polite">
          {shown ? noteOf(shown) : `${careDefaultLabel(inherited.level)}, from ${fromWords(inherited.from)}.`}
        </p>
        {project && (
          <p className="priority-note">
            <button
              type="button"
              className="link-btn"
              onClick={() => {
                onClose();
                openSettings({ tab: "Projects", row: "project-care", project: project.id });
              }}
            >
              Change {project.name}'s default
            </button>
          </p>
        )}
      </div>
    </Scrim>
  );
}

const markTitle = (level: CareDefault, from: CareSource) =>
  `${careDefaultLabel(level)}${from === "thread" ? "" : `, from ${fromWords(from)}`}: ${CARE_LEVELS.find((x) => x.id === level)?.note ?? ""}`;

/** The quiet word on a thread's row when its care isn't Standard: its own,
 *  or its project's or the app's default. */
export function CareMark({ agent }: { agent: Agent }) {
  const { level, from } = useThreadCare(agent.id);
  if (level === "standard" || agent.archived) return null;
  return (
    <span className={`row-mark care-mark care-${level}${from === "thread" ? "" : " is-inherited"}`} title={markTitle(level, from)}>
      {careDefaultLabel(level)}
    </span>
  );
}

/** The same in the thread's header, where a click changes it. */
export function CareButton({ agent }: { agent: Agent }) {
  const { level, from } = useThreadCare(agent.id);
  const [open, setOpen] = useState(false);
  if (agent.archived || (level === "standard" && !open)) return null;
  return (
    <>
      {level !== "standard" && (
        <button
          type="button"
          className={`care-mark care-${level}${from === "thread" ? "" : " is-inherited"}`}
          title={`${markTitle(level, from)} Click to change.`}
          onClick={() => setOpen(true)}
        >
          {careDefaultLabel(level)}
        </button>
      )}
      {open && <CareDialog agent={agent} onClose={() => setOpen(false)} />}
    </>
  );
}

/** In the thread's header when its project's threads don't ask you before
 *  every tool call: Reviewer approves or Run free. A click opens the
 *  project's Permissions row in Settings. */
export function PermissionChip({ agent }: { agent: Agent }) {
  const state = useAppState();
  const cards = useCards();
  const project = projectOfAgent(state, agent.id);
  // Leads have their own guard (permissions.ts skips them).
  if (!project || agent.archived || agent.kind !== "claude" || leadIds(cards, state.prefs.topLead).has(agent.id)) return null;
  const { level, from } = permissionsOf(state, project.id, cards);
  if (level === "ask") return null;
  return (
    <button
      type="button"
      className={`care-mark perm-chip perm-${level}`}
      title={`${PERMISSION_LABELS[level]}${from === "global" ? ", from the default in Settings" : ` in ${project.name}`}. Click to change it in Settings.`}
      onClick={() => openSettings({ tab: "Projects", row: "project-permissions", project: project.id })}
    >
      {PERMISSION_LABELS[level]}
    </button>
  );
}

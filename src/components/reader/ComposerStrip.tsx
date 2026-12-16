// The quiet line under the Read view's reply box: what the thread may do
// (its project's permission mode, Run free in the error colour), what it runs
// on (model · effort) and how much of its context is left (the ring and its
// words). The words come from composerStrip.ts.
//
// Each part is a button. Mode opens the project's Permissions row unless
// `onMode` says otherwise; model does nothing unless `onModel` is given.
// Both hand over the button, for a menu to hang from (StripMenus.tsx), and
// model the context's reading too. A model or effort switched from there is
// said here at once (stripSwitch.ts), before nebula or the log know of it.
import { useMemo, type MouseEvent } from "react";
import { projectPermissions, useCards } from "../../nebula/cards";
import { gauge, type Gauge, type TContext } from "../../nebula/contextGauge";
import { stripParts } from "../../nebula/composerStrip";
import { afterSwitch } from "../../nebula/stripMenus";
import { useSwitched } from "../../nebula/stripSwitch";
import { useThreadHealth } from "../../nebula/healthLoad";
import { leadIds } from "../../nebula/lead";
import { PERMISSION_LINES } from "../../nebula/settingsPages";
import { openSettings, useAppState } from "../../nebula/store";
import { projectOfAgent } from "../../nebula/threadCare";
import type { Agent } from "../../nebula/types";
import { ContextGauge } from "./ContextGauge";

/** A press on the strip leaves the focus in the reply box. */
const keepFocus = (e: MouseEvent) => e.preventDefault();

export function ComposerStrip(p: {
  agent: Agent;
  context?: TContext;
  onMode?: (at: HTMLButtonElement) => void;
  onModel?: (at: HTMLButtonElement, g: Gauge | null) => void;
}) {
  const { agent, context } = p;
  const state = useAppState();
  const cards = useCards();
  // The machine's own reading knows the model the thread asked for, which
  // can say 1M where the log's model id doesn't.
  const known = useThreadHealth(agent.id)?.context?.window ?? null;
  const g = useMemo(() => (context ? gauge(context, known) : null), [context, known]);
  const project = projectOfAgent(state, agent.id);
  const perms = projectPermissions(project ? cards[project.id] : null, state.prefs.permissionsDefault);
  const lead = leadIds(cards, state.prefs.topLead).has(agent.id);
  const now = afterSwitch({ model: agent.model, effort: agent.effort, ran: context?.model ?? null, ranAt: context?.at ?? null }, useSwitched(agent));
  const parts = stripParts({ level: lead ? null : perms.level, ...now, gauge: g });
  const openMode = (at: HTMLButtonElement) =>
    p.onMode
      ? p.onMode(at)
      : openSettings(project ? { tab: "Projects", row: "project-permissions", project: project.id } : { tab: "Projects", row: "permissions-default" });
  return (
    <div className="rd-strip" role="group" aria-label={`${agent.name}'s mode, model and context`}>
      {parts.mode && (
        <button
          type="button"
          className={`rd-strip-part${parts.mode.free ? " is-free" : ""}`}
          aria-haspopup={p.onMode ? "menu" : undefined}
          onMouseDown={keepFocus}
          onClick={(e) => openMode(e.currentTarget)}
          title={`${parts.mode.word}: ${PERMISSION_LINES[perms.level]} ${perms.from === "global" ? "The app's default." : `${project?.name ?? "The project"}'s own setting.`}`}
        >
          {parts.mode.word}
        </button>
      )}
      <button
        type="button"
        className={`rd-strip-part rd-strip-model${p.onModel ? "" : " is-still"}`}
        aria-haspopup={p.onModel ? "menu" : undefined}
        onMouseDown={keepFocus}
        onClick={(e) => p.onModel?.(e.currentTarget, g)}
        title={`${agent.name} runs on ${parts.model}`}
      >
        {parts.model}
      </button>
      {g && <ContextGauge g={g} agent={agent.id} words={parts.context} />}
    </div>
  );
}

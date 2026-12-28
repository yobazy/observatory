// Decisions as a deck (Inbox.tsx): the next few cards show their top edges
// behind the one you're on, each in its project's color, and a trail along the
// top fills in with those colors as you answer. It says how far through you
// are; nothing in it is a score.
import type { CSSProperties } from "react";
import { colorOf, hueOf, iconFor } from "../nebula/projectIcons";
import type { Resolved } from "../nebula/resolvedDecisions";
import { runBy } from "../nebula/decisionRun";
import { logoHue } from "../nebula/logoHue";
import { getState, setState, useAppState, type State } from "../nebula/store";
import type { Project } from "../nebula/types";
import { ProjectIcon } from "./ProjectIcon";
import "./decisionDeck.css";

type Known = Pick<State, "agents" | "worktrees" | "projects" | "prefs" | "logos">;

const projectOf = (s: Known, agent: string): Project | undefined => s.projects[s.worktrees[s.agents[agent]?.worktree_id ?? ""]?.project_id ?? ""];

/** A logo's color has been read: drawn again with it. */
const again = () => setState({ logos: { ...getState().logos } });

/** A project's color here, as `--pc`: the one you gave it, else its logo's,
 *  else its name's, as its letter icon has. */
function projectColor(s: Known, project: Project): CSSProperties {
  const icon = iconFor(project, s.prefs.projectIcons, s.logos, s.prefs.projectColors);
  const hue = colorOf(project, s.prefs.projectColors) ?? (icon.kind === "image" ? logoHue(icon.value, again) : null) ?? hueOf(project.name);
  return { "--pc": hue } as CSSProperties;
}
/** A thread's, by its project. Nothing for a thread that's gone. */
export function threadColor(s: Known, agent: string): CSSProperties | undefined {
  const project = projectOf(s, agent);
  return project && projectColor(s, project);
}
export const useThreadColor = (agent: string) => threadColor(useAppState(), agent);

export function ThreadIcon({ agent }: { agent: string }) {
  const project = projectOf(useAppState(), agent);
  return project ? <ProjectIcon project={project} size={22} /> : null;
}

/** How many show their edge behind the open card. */
export const BEHIND = 3;

/** The next cards' top edges, the nearest first. A click goes to one; the
 *  keys have j, and screen readers the list. */
export function Behind({ next, onGo }: { next: { key: string; agent: string; name: string }[]; onGo: (key: string) => void }) {
  const state = useAppState();
  return (
    <div className="deck-behind" aria-hidden>
      {next.map((c, i) => (
        <button key={c.key} className="deck-edge" data-depth={i + 1} style={threadColor(state, c.agent)} tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onClick={() => onGo(c.key)} title={`Go to ${c.name}`}>
          <span>{c.name}</span>
        </button>
      ))}
    </div>
  );
}

export interface Mark {
  key: string;
  agent: string;
  /** Its thread and what it asks. */
  title: string;
  /** Answered here and not sent; didn't arrive. */
  is: "" | "ready" | "lost";
}

/** Along the top of the page: what you've answered, in color, then what's
 *  left, each a way to it. */
export function Trail({ run, going, marks, at, onGo }: { run: Resolved[]; /** Threads whose answer is on its way. */ going: string[]; marks: Mark[]; at: string | null; onGo: (key: string) => void }) {
  const state = useAppState();
  // An answer keeps its place, and its color, from on its way to there.
  const done = [...run.map((r) => ({ id: r.id, name: r.name })), ...going.map((id) => ({ id, name: state.agents[id]?.name ?? "" }))];
  return (
    <div className="deck-trail" aria-hidden>
      {done.map((d, i) => (
        <i key={i} className="is-done" style={threadColor(state, d.id)} title={`Answered ${d.name}`} />
      ))}
      {marks.map((m) => (
        <button key={m.key} className={`${m.key === at ? "is-on" : ""}${m.is ? ` is-${m.is}` : ""}`} tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onClick={() => onGo(m.key)} title={m.title} />
      ))}
    </div>
  );
}

/** With nothing left: where the answers of this run went. */
export function RunRecap({ run }: { run: Resolved[] }) {
  const state = useAppState();
  const by = runBy(run, (r) => projectOf(state, r.id)?.id);
  if (!by.length) return null;
  return (
    <ul className="deck-recap" aria-label="Where your answers went">
      {by.map(([id, n], i) => (
        <li key={id} style={{ ...projectColor(state, state.projects[id]), "--i": Math.min(i, 6) } as CSSProperties}>
          <ProjectIcon project={state.projects[id]} size={18} />
          {state.projects[id].name} <b>{n}</b>
        </li>
      ))}
    </ul>
  );
}

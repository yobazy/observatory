import { withoutAdded, withoutAddedLine } from "../nebula/addedLines";
import { writeClipboard } from "../nebula/clipboard";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MutableRefObject } from "react";
import { flash, getState, setState, type State } from "../nebula/store";
import { searchConvos } from "../nebula/convoIndex";
import { setPaneMode } from "../nebula/pane";
import {
  folderName,
  hitDate,
  hitThread,
  jumpTo,
  nextScope,
  projectOfCwd,
  scopeArgs,
  SCOPES,
  sessionTitle,
  type ConvoFound,
  type ConvoHit,
  type ConvoScope,
  type ScopeSource,
} from "../nebula/convoSearch";
import { statusLook } from "../nebula/statusShape";
import { statusReason } from "../nebula/status";
import { IndexOffer } from "./ConvoIndex";
import { MachineTag } from "./MachineTag";
import { StatusDot } from "./StatusDot";
import { selectAgent } from "./selectAgent";
import { turnListTo } from "./showInList";
import type { Agent } from "../nebula/types";

/** How long typing pauses before a search starts. */
const DEBOUNCE_MS = 250;

/** The scope picked last, for the next time the palette opens. */
let lastScope: ConvoScope = "everything";

export function scopeSource(s: State): ScopeSource {
  const sel = s.selectedSession;
  return {
    agents: Object.values(s.agents),
    worktrees: s.worktrees,
    projects: s.projects,
    agentId: sel && "Agent" in sel ? sel.Agent : null,
    projectId: s.selectedProject,
  };
}

/** A hit with what the app knows of it: its nebula thread, its project. */
interface Shown {
  hit: ConvoHit;
  agent: Agent | null;
  title: string;
  where: string;
  date: string;
}

function describe(s: State, hit: ConvoHit): Shown {
  const agent = hitThread(Object.values(s.agents), hit);
  // Another machine's folder can share a path with one here.
  const mine = Object.fromEntries(Object.entries(s.projects).filter(([id]) => (s.machineOf[id] ?? null) === (hit.machine ?? null)));
  const project = agent ? s.projects[s.worktrees[agent.worktree_id]?.project_id ?? ""] : projectOfCwd(hit.cwd, mine, s.worktrees);
  return {
    hit,
    agent,
    title: agent?.name ?? sessionTitle(hit),
    where: project?.name ?? (hit.cwd ? folderName(hit.cwd) : ""),
    date: hitDate(hit.at),
  };
}

function copy(text: string, what: string) {
  writeClipboard(text).then(
    () => flash(`Copied ${what}`, 1500),
    () => flash("Couldn't copy that", 4000),
  );
}

/** Open a hit's thread in the Read view, at the turn that said it. */
export function openThread(agent: Agent, query: string, at: number) {
  setPaneMode("read");
  jumpTo({ agentId: agent.id, query, at });
  selectAgent(agent);
  setState({ view: "sessions" });
}

/** ⌘K's Search conversations (a leading `?`, or Tab): where something was said
 *  in this thread, this project or every conversation on this machine, and on the
 *  others that keep an index (convoIndex.ts).
 *  The palette's input stays the input; its keys come here through `keys`. */
export function ConvoSearch({
  query,
  keys,
  refocus,
  onClose,
}: {
  query: string;
  keys: MutableRefObject<((e: KeyboardEvent<HTMLInputElement>) => boolean) | null>;
  /** Puts the keys back in the palette's input. */
  refocus: () => void;
  onClose: () => void;
}) {
  const src = useMemo(() => scopeSource(getState()), []);
  const can = (s: ConvoScope) => scopeArgs(s, src) !== null;
  const [scope, setScope] = useState<ConvoScope>(() => (can(lastScope) ? lastScope : "everything"));
  const [found, setFound] = useState<ConvoFound | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hover, setHover] = useState(0);
  // A conversation nebula didn't start, opened to copy from.
  const [card, setCard] = useState<Shown | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const q = query.trim();

  useEffect(() => {
    lastScope = scope;
  }, [scope]);

  // Search once typing pauses; a reply to an older query is dropped, and the
  // last list stays up while the next one comes.
  useEffect(() => {
    const args = scopeArgs(scope, src);
    if (q.length < 2 || !args) {
      setFound(null);
      setBusy(false);
      return;
    }
    let live = true;
    setBusy(true);
    const timer = window.setTimeout(() => {
      searchConvos(q, args).then(
        (f) => {
          if (!live) return;
          setFound(f);
          setError(null);
          setBusy(false);
        },
        (e) => {
          if (!live) return;
          setError(e instanceof Error ? e.message : String(e));
          setBusy(false);
        },
      );
    }, DEBOUNCE_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [q, scope, src]);

  const shown = useMemo(() => {
    const s = getState();
    return (found?.hits ?? []).map((h) => describe(s, h));
  }, [found]);
  useEffect(() => setHover(0), [found]);
  useEffect(() => {
    list.current?.querySelector(".is-hover")?.scrollIntoView({ block: "nearest" });
  }, [hover]);

  // A card takes the keys for its buttons; leaving it hands them back.
  const back = () => {
    setCard(null);
    refocus();
  };

  const pick = (row: Shown | undefined) => {
    if (!row) return;
    if (!row.agent) return setCard(row);
    onClose();
    openThread(row.agent, row.hit.matched, row.hit.at);
    turnListTo(row.agent);
  };

  keys.current = (e) => {
    if (e.key === "Tab") {
      setScope((now) => nextScope(now, can));
      setCard(null);
    } else if (e.key === "Escape" && card) setCard(null);
    else if (card) return false;
    else if (e.key === "ArrowDown") setHover((h) => Math.max(0, Math.min(h + 1, shown.length - 1)));
    else if (e.key === "ArrowUp") setHover((h) => Math.max(h - 1, 0));
    else if (e.key === "Enter") pick(shown[hover]);
    else return false;
    return true;
  };

  const status = (() => {
    if (error) return `Couldn't search: ${error}`;
    if (q.length < 2) return "Type at least two characters";
    if (!found) return "Searching…";
    const n = found.hits.length;
    const what = `${n}${found.more ? "+" : ""} ${n === 1 ? "match" : "matches"}`;
    if (found.timedOut) return `${what} · stopped after ${found.searched} of ${found.logs} conversations`;
    return `${what} in ${found.logs} ${found.logs === 1 ? "conversation" : "conversations"} · ${found.ms} ms`;
  })();

  return (
    <>
      <div className="convo-bar">
        <div className="segmented segmented-sm" role="radiogroup" aria-label="Search in">
          {SCOPES.map((s) => (
            <button
              key={s.id}
              role="radio"
              aria-checked={scope === s.id}
              className={scope === s.id ? "is-on" : ""}
              disabled={!can(s.id)}
              title={can(s.id) ? undefined : s.id === "thread" ? "Open a thread to search it" : "Pick a project to search it"}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setScope(s.id);
                back();
              }}
            >
              {s.label}
            </button>
          ))}
        </div>
        <span className={`convo-status${busy ? " is-busy" : ""}`} aria-live="polite">
          {status}
        </span>
      </div>
      {card ? (
        <OutsideCard row={card} onBack={back} />
      ) : (
        <>
        <IndexOffer refocus={refocus} />
        <ul className="palette-list convo-list" id="convo-list" role="listbox" aria-label="Conversations" ref={list}>
          {shown.map((row, i) => (
            <li key={`${row.hit.session}:${row.hit.at}:${i}`} role="presentation">
              <div
                id={`convo-${i}`}
                role="option"
                aria-selected={i === hover}
                className={`palette-item convo-item${i === hover ? " is-hover" : ""}`}
                onMouseMove={() => setHover(i)}
                // The input keeps the keys: Esc from a card goes back to the list.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(row)}
              >
                {row.agent ? <StatusDot look={statusLook(row.agent, statusReason(row.agent))} /> : <span className="palette-dot convo-outside" aria-hidden />}
                <div className="convo-body">
                  <div className="convo-head">
                    <span className="palette-label convo-title">{row.title}</span>
                    {row.where && <span className="convo-where">{row.where}</span>}
                    {row.agent ? <MachineTag id={row.agent.id} /> : row.hit.machine && <span className="convo-tag">{row.hit.machine}</span>}
                    {!row.agent && <span className="convo-tag">not in Observatory</span>}
                    <span className="palette-age">{row.date}</span>
                  </div>
                  <div className="convo-line">
                    <span className="convo-who">{row.hit.role === "you" ? "You" : row.hit.source === "codex" ? "Codex" : "Claude"}</span>
                    {row.hit.before}
                    <mark>{row.hit.matched}</mark>
                    {row.hit.after}
                  </div>
                </div>
              </div>
            </li>
          ))}
          {found && !shown.length && q.length >= 2 && !busy && <li className="palette-empty">Nothing said “{q}” {scope === "thread" ? "in this thread" : scope === "project" ? "in this project" : "in your conversations"}.</li>}
        </ul>
        </>
      )}
    </>
  );
}

/** A conversation Observatory didn't start: what it said, and its first
 *  prompt and id to take elsewhere. Opening it as a thread needs nebula to
 *  adopt the session, which it can't yet. */
function OutsideCard({ row, onBack }: { row: Shown; onBack: () => void }) {
  const { hit } = row;
  return (
    <div
      className="convo-card"
      role="region"
      aria-label={row.title}
      onKeyDown={(e) => {
        if (e.key === "Tab") {
          // Round its own buttons, not out to the app behind the palette.
          const buttons = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
          const next = buttons.indexOf(e.target as HTMLButtonElement) + (e.shiftKey ? buttons.length - 1 : 1);
          e.preventDefault();
          buttons[next % buttons.length]?.focus();
        }
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        onBack();
      }}
    >
      <div className="convo-head">
        <span className="palette-label convo-title">{row.title}</span>
        {row.where && <span className="convo-where">{row.where}</span>}
        <span className="palette-age">{row.date}</span>
      </div>
      <p className="convo-line convo-card-line">
        <span className="convo-who">{hit.role === "you" ? "You" : hit.source === "codex" ? "Codex" : "Claude"}</span>
        {hit.before}
        <mark>{hit.matched}</mark>
        {hit.after}
      </p>
      {hit.firstPrompt && (
        <>
          <div className="convo-card-label">First prompt</div>
          <p className="convo-card-prompt">{withoutAddedLine(withoutAdded(hit.firstPrompt))}</p>
        </>
      )}
      <p className="convo-card-note">
        {hit.source === "codex" ? "Codex" : "Claude Code"} ran this in {hit.cwd ? <code>{hit.cwd}</code> : "a folder it didn't log"}, outside Observatory, so it can't open here yet.
      </p>
      <div className="convo-card-actions">
        <button className="btn" onClick={onBack}>
          Back
        </button>
        <span className="convo-card-gap" />
        <button className="btn" disabled={!hit.firstPrompt} onClick={() => hit.firstPrompt && copy(hit.firstPrompt, "the first prompt")}>
          Copy first prompt
        </button>
        {/* Opened from the keyboard, so its buttons are reached from it: ↵ copies the id. */}
        <button className="btn btn-primary" autoFocus onClick={() => copy(hit.session, "the session id")}>
          Copy session id
        </button>
      </div>
    </div>
  );
}

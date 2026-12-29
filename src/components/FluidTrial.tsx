import { useEffect, useState, useSyncExternalStore } from "react";
import { readLook, proposedLook, standard, type Look } from "../nebula/fluidLook";
import { useTranscript } from "./reader/useTranscript";
import { goToThread } from "../nebula/workspaceStore";
import { useStore } from "../nebula/store";
import type { Agent } from "../nebula/types";
import type { Entry } from "../nebula/transcript";

const key = "observatory.fluidLook";
function read(name: string) {
  try {
    return localStorage.getItem(key + name) ?? "";
  } catch {
    return "";
  }
}
function save(name: string, value: string) {
  try {
    localStorage.setItem(key + name, value);
  } catch {
    /* This window only. */
  }
}
let look = readLook(read("")) ?? standard;
let prior = readLook(read(".before"));
const [target, ticket, until] = read(".request").split("\n");
let request = ticket ? { target, ticket, until: Number(until) || 0 } : null;
const listeners = new Set<() => void>();
function listen(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
const tell = () => listeners.forEach((fn) => fn());
export const currentLook = () => look;
export const useLook = () => useSyncExternalStore(listen, currentLook);
export function requestTrial(target: string, ticket: string) {
  request = ticket ? { target, ticket, until: Date.now() + 10 * 60_000 } : null;
  save(".request", request ? target + "\n" + ticket + "\n" + request.until : "");
  tell();
}
function apply(next: Look) {
  prior = look;
  look = next;
  save("", JSON.stringify(look));
  save(".before", JSON.stringify(prior));
  tell();
}
function Suggestion({ entries, id }: { entries: Entry[]; id: string }) {
  const match = entries
    .slice(-32)
    .reverse()
    .find((e) => e.kind === "claude" && e.text.includes("Fluid trial " + id));
  const suggestion = match && proposedLook(match.text, id);
  return (
    <div className="fs-actions fs-trial">
      {suggestion ? (
        <button
          className="fs-primary"
          onClick={() => {
            apply(suggestion);
            requestTrial("", "");
          }}
        >
          Try suggested layout
        </button>
      ) : (
        <span>{match ? "No valid layout in this reply" : "Waiting for a layout suggestion"}</span>
      )}
      <button onClick={() => requestTrial("", "")}>Dismiss</button>
    </div>
  );
}
function FromGuest({ agent, id }: { agent: Agent; id: string }) {
  const t = useTranscript(agent);
  return <Suggestion entries={t?.entries ?? []} id={id} />;
}
// Stop the extra transcript reader when the window leaves the conversation
// or the trial goes quiet. A late reply can still be tried in its thread.
function Watch({ agent, ticket, until }: { agent: Agent; ticket: string; until: number }) {
  const [expired, expire] = useState(Date.now() >= until);
  const visible = useStore((s) => s.view === "sessions");
  useEffect(() => {
    const timer = window.setTimeout(() => expire(true), Math.max(0, until - Date.now()));
    return () => clearTimeout(timer);
  }, [until]);
  if (!visible) return null;
  if (expired)
    return (
      <div className="fs-actions fs-trial">
        <button onClick={() => goToThread(agent.id)}>Check feedback in {agent.name}</button>
        <button onClick={() => requestTrial("", "")}>Dismiss</button>
      </div>
    );
  return <FromGuest agent={agent} id={ticket} />;
}
export function Trial({ agent, entries }: { agent: Agent; entries: Entry[] }) {
  const pending = useSyncExternalStore(listen, () => request);
  const other = useStore((s) => (pending ? s.agents[pending.target] : null));
  if (!pending) return null;
  if (agent.id === pending.target) return <Suggestion entries={entries} id={pending.ticket} />;
  return other && !other.archived ? (
    <Watch key={pending.ticket} agent={other} ticket={pending.ticket} until={pending.until} />
  ) : (
    <button onClick={() => requestTrial("", "")}>Dismiss unavailable thread</button>
  );
}
export function Tune() {
  const l = useLook();
  const change = (part: Partial<Look>) => apply({ ...l, ...part });
  return (
    <div className="fs-actions fs-tune" role="group" aria-label="Adjust Fluid layout">
      <button onClick={() => change({ side: l.side === "left" ? "right" : "left" })}>Swap sides</button>
      <button disabled={l.work <= 36} onClick={() => change({ work: Math.max(36, l.work - 5) })}>
        Wider chat
      </button>
      <button disabled={l.work >= 68} onClick={() => change({ work: Math.min(68, l.work + 5) })}>
        Wider work
      </button>
      <button disabled={l.text <= 13} onClick={() => change({ text: l.text - 1 })}>
        A−
      </button>
      <button disabled={l.text >= 24} onClick={() => change({ text: l.text + 1 })}>
        A+
      </button>
      <button onClick={() => change({ shelf: l.shelf === "roomy" ? "compact" : "roomy" })}>
        {l.shelf === "roomy" ? "Smaller shelf" : "Larger shelf"}
      </button>
      <button disabled={!prior} onClick={() => prior && apply(prior)}>
        Undo layout
      </button>
      <button onClick={() => apply(standard)}>Reset</button>
    </div>
  );
}

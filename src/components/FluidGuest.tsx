// Another working thread beside yours. Opening it reads the conversation.
// Only an explicit send addresses the guest, never a keystroke in your own box.
// An archived one can only be read.
import { useState } from "react";
import type { Agent } from "../nebula/types";
import { flash, getState, projectOfWorktree, threadAgents, useAppState } from "../nebula/store";
import { enqueue } from "../nebula/queue";
import { goToThread } from "../nebula/workspaceStore";
import { useTranscriptRead } from "./reader/useTranscript";
import { AgentIcon } from "./AgentIcon";
import { useKept, kept } from "./useKept";
import { newTask } from "./Marks";

export function FluidGuests({ self, bring }: { self: Agent; bring: (id: string) => void }) {
  const s = useAppState();
  const [search, filter] = useState("");
  const here = s.worktrees[self.worktree_id]?.project_id;
  const same = (a: Agent) => Number(s.worktrees[a.worktree_id]?.project_id === here);
  const choices = threadAgents(s)
    .filter((a) => a.id !== self.id && !a.archived)
    .sort((a, b) => same(b) - same(a) || b.status_changed_at - a.status_changed_at)
    .map((a) => ({ a, label: [projectOfWorktree(s, a.worktree_id)?.name, a.kind, s.machineOf[a.id]].filter(Boolean).join(" · ") }))
    .filter(({ a, label }) => (a.name + " " + label).toLowerCase().includes(search.trim().toLowerCase()));
  return (
    <div className="fs-page fs-guests">
      <h2>Bring in a thread</h2>
      <p>Read alongside this conversation and choose what to share.</p>
      <input
        type="search"
        aria-label="Find a thread to bring in"
        placeholder="Thread, project or agent"
        value={search}
        onChange={(e) => filter(e.target.value)}
      />
      <button className="fs-room" onClick={newTask}>
        ＋ Start a new agent…
      </button>
      {choices.slice(0, 60).map(({ a, label }) => (
        <button className="fs-room" key={a.id} onClick={() => bring(a.id)}>
          <AgentIcon agent={a} size={22} />
          <span>
            {a.name}
            <small>{label}</small>
          </span>
        </button>
      ))}
      {!choices.length && <p>No matching threads.</p>}
    </div>
  );
}

interface GuestProps {
  reference: string;
  hold: (text: string) => void;
  guest: Agent;
  put: (s: string) => void;
  remove: () => void;
  self: string;
}

export function FluidGuest({ guest, put, remove, self, reference, hold }: GuestProps) {
  const read = useTranscriptRead(guest);
  const id = "fluid-guest:" + self + ":" + guest.id + ":" + guest.session_id;
  const [text, change] = useKept(id, "");
  const [waiting, wait] = useKept(id + ":sending", false);
  const entries = read.t?.entries
    .filter((e) => (e.kind === "claude" || e.kind === "you") && e.text.trim())
    .slice(-8)
    .reverse();
  async function ask() {
    if (kept(id + ":sending") || !text.trim()) return;
    const now = getState().agents[guest.id];
    if (!now || now.archived || now.session_id !== guest.session_id) return flash("Reopen this thread to check who receives your message.");
    wait(true);
    try {
      const how = await enqueue(now, text.trim(), { stay: true });
      if (kept(id) === text) change("");
      flash((how === "queued" ? "Queued for " : "Sent to ") + now.name);
      read.retry();
    } catch (e) {
      flash("Couldn’t send to " + now.name + " · " + String(e));
    } finally {
      wait(false);
    }
  }
  return (
    <div className="fs-guest">
      <div className="fs-actions">
        <button onClick={() => goToThread(guest.id)}>Open thread ↗</button>
        {!guest.archived && <button disabled={waiting} onClick={() => change([text, reference].filter(Boolean).join("\n\n"))}>Add work to draft</button>}
        <button onClick={remove}>Put away</button>
      </div>
      <div className="fs-log">
        {!entries?.length && <p>{read.view.kind === "loading" ? "Reading…" : "Open this thread to see its terminal."}</p>}
        {entries?.map((e) => (
          <div key={e.n}>
            <b>{e.kind === "you" ? "You" : guest.name}</b>
            <p>{e.text}</p>
            <button onClick={() => put("From " + guest.name + " (quoted for context):\n> " + e.text.slice(0, 4000).replaceAll("\n", "\n> ") + "\n")}>
              Quote in my reply
            </button>
            <button onClick={() => hold(guest.name + " · " + e.text)}>Hold as idea</button>
          </div>
        ))}
      </div>
      {guest.archived ? <p role="note">Archived. You can read and quote it. Restore it from its thread to send it a message.</p> : <>
      <textarea
        aria-label={"Message to " + guest.name}
        placeholder={"Ask " + guest.name + "…"}
        value={text}
        disabled={waiting}
        onChange={(e) => change(e.target.value)}
      />
      <button disabled={!text.trim() || waiting} className="fs-primary" onClick={() => void ask()}>
        Send to {guest.name}
      </button>
      </>}
    </div>
  );
}

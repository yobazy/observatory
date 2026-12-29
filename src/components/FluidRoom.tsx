import { useEffect, useRef, useState } from "react";
import { projectOfWorktree, useAppState } from "../nebula/store";
import { scopeOf, type Thought } from "../nebula/fluidIdeas";
import { workspaceFor } from "../nebula/workspaceStore";
import type { Agent } from "../nebula/types";
import { FluidIdeas, holdThought, useThoughts } from "./FluidIdeas";
import { Arrivals, FluidActivity, useActivity } from "./FluidActivity";
import { FluidGuest, FluidGuests } from "./FluidGuest";
import { useKept } from "./useKept";
import { useExit } from "./useExit";
import "./fluidRoom.css";

export type Along = "activity" | "ideas" | "invite" | "guest" | null;
let visitor: { from: string; open: (id: string) => void } | null = null;
// The workspace bar is outside Read. With a single Fluid reader open,
// changing conversations can leave its work and draft mounted.
export function readBeside(from: string, id: string) {
  if (!visitor || visitor.from !== from || from === id) return false;
  visitor.open(id);
  return true;
}

export function useRoom(agent: Agent, context: string, work: string) {
  const state = useAppState();
  const ws = workspaceFor(state, agent);
  const scope = scopeOf(agent.id + ":" + agent.session_id, ws?.id);
  const [panel, open] = useState<Along>(null);
  const [selected, choose] = useKept<string[]>("fluid-selected:" + scope, []);
  const [guest, visit] = useState("");
  const ideas = useThoughts(scope);
  function hold(text: string, entry?: number, picture?: string) {
    const id = holdThought(scope, agent, text, context, entry === undefined ? work : "reply-" + entry, entry, picture);
    if (id) {
      choose([id]);
      open("ideas");
    }
  }
  return { ws, scope, context, ideas, selected, choose, hold, panel, open, guest, visit };
}

function Side({ name, close, children, inert }: { name: string; close: () => void; children: React.ReactNode; inert: boolean }) {
  const ref = useRef<HTMLElement>(null);
  useExit(ref, "fluid-aside", { parts: [{ to: { opacity: 0, transform: "translateY(6px)" } }] });
  return <aside className="flow-panel fs-desk" ref={ref} inert={inert} aria-label={name}
    onKeyDown={(e) => {
      if (e.key === "Escape" && !e.nativeEvent.isComposing && !e.defaultPrevented) {
        e.stopPropagation();
        e.preventDefault();
        close();
      }
    }}>
    <div className="flow-panel-top">
      <h2>{name}</h2>
      <button onClick={close}>Back to chat</button>
    </div>
    {children}
  </aside>;
}

type Props = {
  agent: Agent;
  room: ReturnType<typeof useRoom>;
  bring: (id: string) => void;
  forget: (id: string) => void;
  visitors: string[];
  resume: (idea: Thought) => void;
  put: (text: string) => void;
  inert: boolean;
  ownerDraft: string;
  tab?: string;
  reference: string;
};

export function FluidRoom({ agent, room, bring, forget, visitors, resume, put, inert, tab, reference, ownerDraft }: Props) {
  const s = useAppState();
  const activity = useActivity(agent.id);
  const [selected, inspect] = useState("");
  const [wide, focus] = useState(false);
  const [quiet, mute] = useState(false);
  const { scope, ws, ideas, panel, open } = room;
  const project = projectOfWorktree(s, agent.worktree_id);
  const guest = s.agents[room.guest];
  const active = activity.working.length;
  const waiting = activity.questions.length;
  const done = activity.done.length;
  const title = panel === "ideas" ? "Ideas" : panel === "activity" ? "Across projects" :
    panel === "guest" ? guest?.name ?? "Conversation" : "Bring in";
  function close() { open(null); }
  function draft(text: string) {
    close();
    put(text);
  }
  function look(id: string) {
    inspect(id);
    open("activity");
  }
  useEffect(() => {
    const handle = { from: agent.id, open: bring };
    visitor = handle;
    return () => { if (visitor === handle) visitor = null; };
  }, [agent.id, bring]);
  return <>
    <nav className="flow-band" aria-label="Workspace controls" data-wide={wide} inert={inert}>
      <div className="flow-title" title={[project?.name, ws?.name, agent.name].filter(Boolean).join(" / ")}>
        <small>{project?.name}{ws && " / " + ws.name}</small>
        <strong>{agent.name}</strong>
      </div>
      <button className="flow-wide" aria-pressed={wide} onClick={() => focus(!wide)}>{wide ? "Balance" : "Focus work"}</button>
      <button aria-pressed={panel === "ideas"} onClick={() => open(panel === "ideas" ? null : "ideas")}>
        Ideas{ideas.length ? " · " + ideas.length : ""}
      </button>
      <button onClick={() => open(panel === "invite" ? null : "invite")} aria-pressed={panel === "invite"}>+ Bring in</button>
      <button className="flow-status" onClick={() => panel === "activity" ? close() : look(activity.questions[0]?.agent.id ?? "")}
        aria-pressed={panel === "activity"} aria-label="Activity across projects">
        {!!waiting && <b>{waiting} {waiting === 1 ? "needs" : "need"} you</b>}
        {!!active && <span>{active} working</span>}
        {!!done && <span>{done} ready</span>}
        {!!activity.tasks.length && <span>{activity.tasks.length} queued</span>}
        {!waiting && !active && !done && !activity.tasks.length && "Activity"}
      </button>
    </nav>
    <Arrivals activity={activity} quiet={quiet || !!panel || inert || s.view !== "sessions"} inspect={(id) => {
      if (activity.questions.some((w) => w.agent.id === id)) look(id);
      else bring(id);
    }} />
    {panel && <Side name={title} inert={inert} close={close}>
      {panel === "ideas" && <FluidIdeas key={scope} scope={scope} ideas={ideas} chosen={room.selected}
        ownerDraft={ownerDraft} tab={tab} select={room.choose} context={room.context} hold={room.hold} resume={resume} agent={agent} put={draft} />}
      {panel === "activity" && <FluidActivity data={activity} inspect={selected} select={inspect} visit={bring}
        quiet={quiet} mute={() => mute(!quiet)} />}
      {panel === "invite" && <FluidGuests self={agent} bring={bring} />}
      {panel === "guest" && (guest && !guest.archived ? <>
        <div className="flow-guests">
          <small>{projectOfWorktree(s, guest.worktree_id)?.name} · {guest.kind} · {s.machineOf[guest.id] || "local"}</small>
          {visitors.filter((id) => id !== guest.id && s.agents[id] && !s.agents[id].archived).map((id) =>
            <button key={id} onClick={() => bring(id)}>{s.agents[id].name}</button>)}
        </div>
        <FluidGuest key={guest.id + ":" + guest.session_id} self={agent.id + ":" + agent.session_id}
          guest={guest} put={draft} reference={reference} hold={room.hold} remove={() => { forget(guest.id); close(); }} />
      </> : <p>That conversation is no longer available.</p>)}
    </Side>}
  </>;
}

import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { projectOfWorktree, useAppState } from "../nebula/store";
import { scopeOf, type Thought } from "../nebula/fluidIdeas";
import { workspaceFor } from "../nebula/workspaceStore";
import type { Agent } from "../nebula/types";
import { FluidIdeas, holdThought, useThoughts } from "./FluidIdeas";
import { Arrivals, FluidActivity, useActivity } from "./FluidActivity";
import { FluidGuest, FluidGuests } from "./FluidGuest";
import { useBarPlace } from "./fluidBar";
import { useKept } from "./useKept";
import { useExit } from "./useExit";
import "./fluidRoom.css";

export type Along = "activity" | "ideas" | "invite" | "guest" | null;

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

function Side({ name, close, children }: { name: string; close: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  useExit(ref, "fluid-aside", { parts: [{ to: { opacity: 0, transform: "translateY(6px)" } }] });
  return <aside className="flow-panel fs-desk" ref={ref} aria-label={name}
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
  ownerDraft: string;
  tab?: string;
  reference: string;
};

export function FluidRoom({ agent, room, bring, forget, visitors, resume, put, tab, reference, ownerDraft }: Props) {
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
  const place = useBarPlace();
  function close() { open(null); }
  function draft(text: string) {
    close();
    put(text);
  }
  function look(id: string) {
    inspect(id);
    open("activity");
  }
  const band = (
    <nav className={place ? "flow-band is-inline" : "flow-band"} aria-label="Workspace controls">
      {!place && <div className="flow-title" title={[project?.name, ws?.name, agent.name].filter(Boolean).join(" / ")}>
        <small>{project?.name}{ws && " / " + ws.name}</small>
        <strong>{agent.name}</strong>
      </div>}
      <button className="flow-wide" aria-pressed={wide} onClick={() => focus(!wide)}>{wide ? "Balance" : "Focus work"}</button>
      <button aria-pressed={panel === "ideas"} onClick={() => open(panel === "ideas" ? null : "ideas")}>
        Ideas{ideas.length ? " · " + ideas.length : ""}
      </button>
      <button onClick={() => open(panel === "invite" ? null : "invite")} aria-pressed={panel === "invite"}>+ Bring in</button>
      <button className="flow-status" onClick={() => panel === "activity" ? close() : look(activity.questions[0]?.agent.id ?? "")}
        aria-pressed={panel === "activity"} aria-label="Activity across projects">
        {!!waiting && <b>{waiting} {waiting === 1 ? "other needs" : "others need"} you</b>}
        {!!active && <span>{active} working</span>}
        {!!done && <span>{done} ready</span>}
        {!!activity.tasks.length && <span>{activity.tasks.length} queued</span>}
        {!waiting && !active && !done && !activity.tasks.length && "Activity"}
      </button>
    </nav>
  );
  return <>
    <i hidden data-room={wide ? "wide" : ""} />
    {place ? createPortal(band, place) : band}
    <Arrivals self={agent.id} activity={activity} quiet={quiet || !!panel || s.view !== "sessions"} inspect={(id) => {
      if (activity.questions.some((w) => w.agent.id === id)) look(id);
      else bring(id);
    }} />
    {panel && <Side name={title} close={close}>
      {panel === "ideas" && <FluidIdeas key={scope} scope={scope} ideas={ideas} chosen={room.selected}
        ownerDraft={ownerDraft} tab={tab} select={room.choose} context={room.context} hold={room.hold} resume={resume} agent={agent} put={draft} />}
      {panel === "activity" && <FluidActivity data={activity} inspect={selected} select={inspect} visit={bring}
        quiet={quiet} mute={() => mute(!quiet)} />}
      {panel === "invite" && <FluidGuests self={agent} bring={bring} />}
      {panel === "guest" && (guest ? <>
        <div className="flow-guests">
          <small>{projectOfWorktree(s, guest.worktree_id)?.name} · {guest.kind} · {s.machineOf[guest.id] || "local"}{guest.archived && " · Archived"}</small>
          {visitors.filter((id) => id !== guest.id && s.agents[id] && !s.agents[id].archived).map((id) =>
            <button key={id} onClick={() => bring(id)}>{s.agents[id].name}</button>)}
        </div>
        <FluidGuest key={guest.id + ":" + guest.session_id} self={agent.id + ":" + agent.session_id}
          guest={guest} put={draft} reference={reference} hold={room.hold} remove={() => { forget(guest.id); close(); }} />
      </> : <p>That conversation is no longer available.</p>)}
    </Side>}
  </>;
}

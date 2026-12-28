// The list column's Chats page (the rail's bubble): every chat that belongs
// to no project (chats.ts), under the day you last spoke in it, with New chat
// at the top. ChatRows is Home's too.
import { useMemo, useState } from "react";
import { byDay, chatsIn, chattedAt, findChats, lastSaid } from "../nebula/chats";
import { newChat } from "../nebula/chatsStart";
import { openThread } from "../nebula/miniBoardBridge";
import { activeClick, isActive, threadRowKey } from "../nebula/organize";
import { onMachine } from "../nebula/remote";
import { standingNow, useStandings } from "../nebula/standingNow";
import { relativeTime } from "../nebula/status";
import { machineFilterOf, useAppState } from "../nebula/store";
import { sameSession, type Agent } from "../nebula/types";
import { LooseRows } from "./LooseSand";
import { MachineTag } from "./MachineTag";
import type { OpenMenu } from "./SessionRow";
import { StateWord, UnreadDot } from "./StateWord";
import "./chats.css";

/** Chats before there's a box to look through them. */
const MANY = 8;

export function useChats(): Agent[] {
  const state = useAppState();
  return useMemo(() => {
    const filter = machineFilterOf(state);
    return chatsIn(state).filter((a) => onMachine(filter, state.machineOf[a.id] ?? null));
  }, [state.agents, state.worktrees, state.projects, state.machineOf, state.machineFilter, state.hubs]);
}

export function ChatsList({ onMenu }: { onMenu: OpenMenu }) {
  const { loaded } = useAppState();
  const chats = useChats();
  const [query, setQuery] = useState("");
  const found = findChats(chats, query);
  return (
    <div className="chats">
      <div className="projects-head">
        <h2 title="Chats that belong to no project">
          Chats {chats.length > 0 && <span className="projects-count">{chats.length}</span>}
        </h2>
      </div>
      <button type="button" className="btn chats-new" onClick={newChat}>
        New chat
      </button>
      {(chats.length > MANY || query) && (
        <div className="project-search">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && found[0]) openThread(found[0].id);
              else if (e.key === "Escape") (setQuery(""), e.currentTarget.blur());
            }}
            placeholder="Filter"
            aria-label="Filter chats"
            spellCheck={false}
          />
        </div>
      )}
      {byDay(found, Date.now()).map(({ day, chats }) => (
        <section key={day} className="chats-day" aria-label={day}>
          <h3>{day}</h3>
          <ChatRows chats={chats} onMenu={onMenu} />
        </section>
      ))}
      {!loaded && !chats.length && <LooseRows label="Loading chats…" />}
      {loaded && !found.length && <p className="chats-none">{query ? "No chat has those words." : "Think out loud here: an idea, a question, a brain dump. When part of it becomes work, start it as a task from the chat."}</p>}
    </div>
  );
}

/** A chat by its name and the last thing you said in it. How it stands only
 *  shows while it's answering, or waiting on you; one marked active has the
 *  cyan edge, and is marked as any thread is (⇧-click, A). */
export function ChatRows({ chats, onMenu }: { chats: readonly Agent[]; onMenu?: OpenMenu }) {
  const state = useAppState();
  useStandings();
  const { selectedSession, machineOf } = state;
  // The machine is only worth saying when they're on more than one.
  const mixed = new Set(chats.map((c) => machineOf[c.id] ?? null)).size > 1;
  return (
    <div className="found-list">
      {chats.map((c) => {
        const open = sameSession(selectedSession, { Agent: c.id });
        const active = isActive(state, c);
        const said = lastSaid(c);
        return (
          <button
            key={c.id}
            type="button"
            className={`side-row${open ? " is-selected" : ""}${active ? " is-active-thread" : ""}`}
            data-agent={c.id}
            aria-current={open ? "true" : undefined}
            onClick={(e) => activeClick(e, c) || openThread(c.id)}
            onContextMenu={onMenu && ((e) => onMenu(e, { Agent: c }))}
            onKeyDown={(e) => void threadRowKey(e, c)}
            aria-keyshortcuts="F A P"
          >
            <span className="side-row-name">
              {c.name}
              {mixed && <MachineTag id={c.id} />}
            </span>
            <span className="side-row-age">
              {relativeTime(chattedAt(c))}
              <UnreadDot agent={c} />
            </span>
            <span className="side-row-sub">
              {(standingNow(c) || (c.status !== "finished" && c.status !== "disconnected")) && <StateWord agent={c} />}
              {said && <span className="side-row-text">{said}</span>}
            </span>
            {active && <span className="sr-only">, marked active</span>}
          </button>
        );
      })}
    </div>
  );
}

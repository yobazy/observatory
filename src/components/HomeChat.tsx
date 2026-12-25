// Home's other half: the switch over its box, a task or a chat that belongs
// to no project (chats.ts), and your last chats under it while it's a chat.
import { useRef, type KeyboardEvent } from "react";
import { setChatting, useChatting } from "../nebula/chatsStart";
import { setSidebarPrefs } from "../nebula/sidebarLayout";
import { setState } from "../nebula/store";
import { newTaskIn } from "./Marks";
import { useRowMenu } from "./RowMenu";
import { ChatRows, useChats } from "./ChatsList";

const SHOWN = 6;

export function HomeSwitch({ onPicked }: { onPicked: () => void }) {
  const chat = useChatting();
  const group = useRef<HTMLDivElement>(null);
  const arrows = (e: KeyboardEvent) => {
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) return;
    e.preventDefault();
    setChatting(!chat);
    group.current?.querySelectorAll("button")[chat ? 0 : 1]?.focus();
  };
  const option = (label: string, on: boolean, to: boolean, title: string) => (
    <button type="button" role="radio" aria-checked={on} tabIndex={on ? 0 : -1} title={title} onClick={() => (setChatting(to), onPicked())}>
      {label}
    </button>
  );
  return (
    <div ref={group} className={`home-switch${chat ? " is-chat" : ""}`} role="radiogroup" aria-label="Start a" onKeyDown={arrows}>
      {option("Task", !chat, false, "Something to do, in one of your projects")}
      {option("Chat", chat, true, "Think out loud, in no project")}
    </div>
  );
}

export function HomeChats() {
  const chats = useChats();
  const rowMenu = useRowMenu(newTaskIn);
  if (!chats.length) return null;
  return (
    <div className="home-below">
      <section aria-labelledby="home-chats">
        <h3 id="home-chats">
          Your chats
          {chats.length > SHOWN && (
            <button type="button" className="link-btn" onClick={() => (setSidebarPrefs({ page: "chats" }), setState({ view: "sessions" }))}>
              All {chats.length}
            </button>
          )}
        </h3>
        <ChatRows chats={chats.slice(0, SHOWN)} onMenu={rowMenu.openFor} />
      </section>
      {rowMenu.element}
    </div>
  );
}

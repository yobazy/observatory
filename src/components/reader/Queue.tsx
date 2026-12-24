// Messages queued for when the turn ends, at the foot of the thread. Each
// can go now (Steer mid-turn, Interrupt & send for an agent that can't take
// it mid-turn, Send once it's idle), move up or down (dragged by its grip,
// or ↑ and ↓ on it), open to edit in a reply box of its own, or be taken
// back. Two or more get a header that folds them and sends them all as one.
// A long one shows its first lines until opened.
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// src/renderer/src/components/native-chat/queue/NativeChatQueuedMessageRows.tsx,
// src/renderer/src/components/native-chat/queue/NativeChatQueueHeader.tsx,
// src/renderer/src/components/native-chat/queue/NativeChatQueuedMessageSendNow.tsx,
// src/renderer/src/components/native-chat/queue/editing/NativeChatQueuedMessageComposer.tsx
import { forgetKept, useKept } from "../useKept";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { editQueued, editingQueued, isIdle, limitHeld, moveInQueue, unqueue, type Queued } from "../../nebula/queue";
import { WINDOW_LABEL } from "../../nebula/ownThread";
import { due } from "../../nebula/queuegate";
import { when } from "../../nebula/limitCard";
import { useThreadHealth } from "../../nebula/healthLoad";
import { heldLine } from "../../nebula/limitGate";
import { CARD, cardSend, isCommand, sendAllBlock } from "../../nebula/steer";
import { flash, useStore } from "../../nebula/store";
import type { Agent } from "../../nebula/types";
import { useReorder } from "../useReorder";
import { ReplyBox } from "./ReplyBox";
import { SentBody, sentWords } from "./SentBody";

export type CardHow = ReturnType<typeof cardSend>;

export function QueueList(p: {
  agent: Agent;
  queue: Queued[];
  atPrompt: boolean;
  /** Mid-turn, and whether its CLI can't take a message then (steer.ts). */
  working: boolean;
  interrupts: boolean;
  root: string;
  /** ⌥ is held over an empty box: the first one is what ⌥↵ would send. */
  lit: boolean;
  onSendNow: (q: Queued, how: CardHow) => void;
  onSendAll: (how: CardHow) => void;
  /** An edit that couldn't be saved (it went meanwhile), for the reply box. */
  onEditAway: (text: string) => void;
}) {
  const { agent, queue, working } = p;
  const [open, setOpen] = useState(true);
  useEffect(() => {
    if (!queue.length) setOpen(true);
  }, [queue.length]);
  const editing = queue.find((q) => q.editing)?.id ?? null;
  const reorder = useReorder((id, to) => moveInQueue(agent.id, id, to), !editing);
  // Stopped at its usage limit: its machine says when a message can go.
  const limit = useThreadHealth(agent.id)?.limit;
  const atLimit = useStore((s) => agent.kind === "claude" && !!s.limits[agent.id]);
  if (!queue.length) return null;
  const waiting = agent.status === "needs_feedback";
  const goes = p.atPrompt || isIdle(agent);
  const now = Date.now();
  // The queue goes in order: what's behind a continue held for a limit's reset waits for it too.
  const held = queue.findIndex((q) => !due(q, now));
  const allHow = cardSend({ working, interrupts: p.interrupts });
  const block = sendAllBlock(queue, !!editing, now);
  return (
    <div className="rd-queue">
      {queue.length > 1 && (
        <div className="rd-queue-head">
          <button
            className="link-btn rd-queue-fold"
            // Folding away a message open to edit would lose what's typed in it.
            disabled={!!editing}
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
          >
            <span className="rd-queue-chev" aria-hidden>
              ›
            </span>
            {queue.length} queued
          </button>
          {(working || goes) && !waiting && (
            <button className="link-btn" disabled={!!block} title={block ?? `${CARD[allHow].title.replace("this message", "them all, as one message")}`} onClick={() => p.onSendAll(allHow)}>
              Send all
            </button>
          )}
        </div>
      )}
      {open && (
        <ul className="rd-queue-list" ref={reorder.list}>
          {queue.map((q, i) => {
            const how = cardSend({ working, interrupts: p.interrupts }, isCommand(q.text));
            const canGo = due(q, now) && !waiting && !q.editing && !q.sending && (working || goes);
            const status = !due(q, now)
              ? `Queued, sent ${when(q.notBefore!, now)} when the limit resets`
              : held >= 0 && held < i
                ? "Queued, sent after the limit resets"
                : atLimit
                  ? heldLine(limit, (ms) => when(ms, now), now, limitHeld(agent.id))
                : q.sending
                  ? "Sending…"
                  : q.editing
                    ? "Open to edit in another window. It waits until that's saved"
                    : p.atPrompt && q.afterAgents
                      ? "Queued, sent when its agents finish"
                      : goes
                        ? "Queued. Its turn is over, so it goes in a moment"
                        : "Queued, sent when its turn ends";
            return (
              <li key={q.id} data-reorder-id={q.id} className={`rd-you is-queued${p.lit && i === 0 ? " is-lit" : ""}${q.editing === WINDOW_LABEL ? " is-editing" : ""}`}>
                {!q.sending && queue.length > 1 && !editing && (
                  <button
                    className="rd-queued-grip"
                    onPointerDown={reorder.item(q.id).onPointerDown}
                    onKeyDown={(e) => {
                      if ((e.key !== "ArrowUp" && e.key !== "ArrowDown") || e.metaKey || e.altKey || e.ctrlKey) return;
                      e.preventDefault();
                      moveInQueue(agent.id, q.id, i + (e.key === "ArrowUp" ? -1 : 1));
                    }}
                    aria-label="Reorder message"
                    title="Drag to reorder, or use the Up and Down arrow keys"
                  >
                    <span aria-hidden>⠿</span>
                  </button>
                )}
                {q.editing === WINDOW_LABEL ? (
                  <QueuedEditor agent={agent} q={q} root={p.root} onAway={p.onEditAway} />
                ) : (
                  <>
                    {sentWords(q.text) && <QueuedText text={sentWords(q.text)} />}
                    <SentBody text={q.text} from={agent.id} words={false} />
                    <span className="rd-queued-bar">
                      <span>{status}</span>
                      {canGo && (
                        <button className="link-btn" title={CARD[how].title} onClick={(e) => e.detail <= 1 && p.onSendNow(q, how)}>
                          {CARD[how].label}
                        </button>
                      )}
                      {!q.sending && (
                        <button
                          className="link-btn"
                          disabled={!!editing}
                          onClick={() => {
                            if (!editingQueued(agent.id, q.id, true)) flash("That message is already on its way.");
                          }}
                        >
                          Edit
                        </button>
                      )}
                      <button className="link-btn" onClick={() => unqueue(agent.id, q.id)}>
                        Take back
                      </button>
                    </span>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** A queued message's text: its first lines, all of it once opened. */
function QueuedText({ text }: { text: string }) {
  const el = useRef<HTMLDivElement>(null);
  const [over, setOver] = useState(false);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    const t = el.current;
    if (!t || open) return;
    const check = () => setOver(t.scrollHeight > t.clientHeight + 1);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(t);
    return () => ro.disconnect();
  }, [text, open]);
  return (
    <>
      <div ref={el} className={`rd-queued-text${open ? " is-open" : ""}`}>
        {text}
      </div>
      {(over || open) && (
        <button className="link-btn rd-queued-more" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          {open ? "Show less" : "Show full message"}
        </button>
      )}
    </>
  );
}

/** A queued message open to edit: the reply box in its place, pickers and
 *  all. Save (↵) puts the new text in the queue; Cancel (Esc) leaves it. It
 *  isn't sent meanwhile, nor anything behind it. */
function QueuedEditor({ agent, q, root, onAway }: { agent: Agent; q: Queued; root: string; onAway: (text: string) => void }) {
  const box = useRef<HTMLTextAreaElement>(null);
  // Kept if you look at another thread meanwhile: Edit opens with it.
  const [text, setText] = useKept(`queued:${q.id}`, q.text);
  const [caret, setCaret] = useState(text.length);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    const el = box.current;
    el?.focus();
    el?.setSelectionRange(text.length, text.length);
    // Closed however it closes (switching threads too): it can go again. A
    // beat later, so a remount on the spot (React's dev checks) isn't one.
    return () => {
      mounted.current = false;
      setTimeout(() => !mounted.current && editingQueued(agent.id, q.id, false), 0);
    };
  }, []);
  const close = () => {
    forgetKept(`queued:${q.id}`);
    editingQueued(agent.id, q.id, false);
  };
  const save = () => {
    const said = text.trim();
    if (!said) return;
    if (!editQueued(agent.id, q.id, said)) {
      forgetKept(`queued:${q.id}`);
      onAway(said);
      flash("This message was already sent or removed. Your edit is in the reply box.", 6000);
      return;
    }
    close();
  };
  return (
    <div className="rd-queued-edit" aria-label="Editing message">
      <ReplyBox
        box={box}
        root={root}
        text={text}
        caret={caret}
        label="Edit the queued message"
        placeholder="What it should say"
        onType={(t, at) => {
          setText(t);
          setCaret(at);
        }}
        onCaret={setCaret}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter" && !e.shiftKey && !e.altKey) {
            e.preventDefault();
            if (!e.repeat) save();
          } else if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            close();
          }
        }}
      />
      <span className="rd-queued-bar">
        <span>Editing. It waits until you save</span>
        <button className="link-btn" onClick={close}>
          Cancel
        </button>
        <button className="btn btn-primary" disabled={!text.trim()} onClick={save}>
          Save
        </button>
      </span>
    </div>
  );
}

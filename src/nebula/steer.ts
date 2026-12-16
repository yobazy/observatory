// Mid-turn, a reply either waits in the queue for the turn to end (queued,
// the default) or is typed into the agent now (steered), so it reads it at
// its next step. ↵ does the default, ⌥↵ the other for that one message, and
// ⇧⌥↵ sends the first queued message now, whatever is in the box. Holding
// ⌥ shows on Send what ⌥↵ would do. An agent that can't read a message
// mid-turn (any but Claude Code) is stopped first instead: "Interrupt &
// send". Pure, so its tests run under Node.
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// src/renderer/src/components/native-chat/composer/editor/use-native-chat-composer-keydown.ts,
// src/renderer/src/components/native-chat/composer/controls/NativeChatComposerActions.tsx,
// src/renderer/src/components/native-chat/queue/NativeChatQueuedMessageSendNow.tsx

export type SendHow = "send" | "queue" | "steer" | "interrupt";

export interface SendState {
  /** Mid-turn: running, and not held at its prompt for its subagents. */
  working: boolean;
  /** A reply goes now (idle, or at its prompt with nothing queued). */
  canSend: boolean;
  /** Its CLI can't take a message mid-turn: steering stops the turn first. */
  interrupts: boolean;
  hasDraft: boolean;
  /** Something is queued that ⇧⌥↵ (or ⌥↵ from an empty box) could send. */
  hasHead: boolean;
  /** The box holds a "/" or "!" line, which only goes in at the prompt. */
  command?: boolean;
}

/** Whether an agent of `kind` reads what's typed while it works. */
export const steers = (kind: string) => kind === "claude";

/** What ↵ does, and what ⌥↵ does instead (null: the same). */
export function sendModes(s: Pick<SendState, "working" | "canSend" | "interrupts" | "command">): { plain: SendHow; alt: SendHow | null } {
  if (s.canSend) return { plain: "send", alt: null };
  if (s.working) return { plain: "queue", alt: s.interrupts || s.command ? "interrupt" : "steer" };
  // Behind a queued message, or still starting up: it waits.
  return { plain: "queue", alt: null };
}

/** How a queued message's Send now sends it. `command`: a "/" or "!" line,
 *  which only goes in at the prompt, so mid-turn it stops the turn. */
export function cardSend(s: Pick<SendState, "working" | "interrupts">, command = false): Exclude<SendHow, "queue"> {
  if (!s.working) return "send";
  return s.interrupts || command ? "interrupt" : "steer";
}

export type ChordAction = { box: SendHow } | { head: Exclude<SendHow, "queue"> } | null;

/** What a press of Enter does in the reply box, with ⌥ and ⇧ held or not.
 *  Null: nothing (⇧↵ is a new line, which the box does itself). A held key
 *  repeating does nothing, so a held chord can't send a chain of cards. */
export function chordAction(s: SendState, keys: { alt: boolean; shift: boolean; repeat: boolean }, headCommand = false): ChordAction {
  if (keys.repeat || (keys.shift && !keys.alt)) return null;
  const { plain, alt } = sendModes(s);
  const head = { head: cardSend(s, headCommand) } as const;
  if (keys.alt && keys.shift) return s.hasHead ? head : null;
  if (!s.hasDraft) return keys.alt && s.hasHead ? head : null;
  return { box: keys.alt ? (alt ?? plain) : plain };
}

export const LABEL: Record<SendHow, string> = { send: "Send", queue: "Queue", steer: "Steer", interrupt: "Interrupt & send" };

/** What Send says while ⌥ is held, or null when it says what it always
 *  does. A picker open over the box shows nothing. */
export function chordPreview(s: SendState): string | null {
  if (s.hasDraft) {
    const { alt } = sendModes(s);
    return alt ? LABEL[alt] : null;
  }
  if (!s.hasHead) return null;
  if (!s.working) return "Send queued";
  return s.interrupts ? LABEL.interrupt : "Steer queued";
}

/** Send's tooltip: the key for it, and what ⌥↵ does instead. */
export function sendTitle(s: SendState): string {
  const { plain, alt } = sendModes(s);
  const base = `${LABEL[plain]} (↵). Shift-↵ for a new line`;
  if (!alt) return base;
  return `${base}. ⌥↵ to ${alt === "steer" ? "steer: it reads it at its next step" : alt === "interrupt" ? "interrupt & send" : "queue"}`;
}

/** Send now on a queued message: its label and what it does. */
export const CARD: Record<Exclude<SendHow, "queue">, { label: string; title: string }> = {
  send: { label: "Send", title: "Send this message now" },
  steer: { label: "Steer", title: "Send now, while the agent keeps working" },
  interrupt: { label: "Interrupt & send", title: "Stop the agent's current turn and send this message now" },
};

/** `items` with `id` moved to place `to`, or null when it can't move or
 *  stays put. The message being sent (`fixed`, always the first) can't move,
 *  and nothing goes in front of it. */
export function moveQueued<T extends { id: string }>(items: readonly T[], id: string, to: number, fixed: string | null = null): T[] | null {
  const from = items.findIndex((q) => q.id === id);
  if (from < 0 || id === fixed) return null;
  const floor = fixed && items[0]?.id === fixed ? 1 : 0;
  const at = Math.max(floor, Math.min(items.length - 1, to));
  if (at === from) return null;
  const out = items.slice();
  const [moving] = out.splice(from, 1);
  out.splice(at, 0, moving);
  return out;
}

const isCommand = (text: string) => /^\s*[/!]/.test(text);

/** Why the queue can't go as one message now, or null when it can. */
export function sendAllBlock(items: readonly { text: string; notBefore?: number }[], editing: boolean, now: number): string | null {
  if (editing) return "Finish editing the queued message before sending the queue.";
  if (items.some((q) => q.notBefore && now < q.notBefore)) return "A queued message is held and must be sent on its own.";
  if (items.some((q) => isCommand(q.text))) return "Queued commands must be sent on their own.";
  return null;
}

/** The queue as one message, in its order. */
export const sendAllText = (items: readonly { text: string }[]) => items.map((q) => q.text.trim()).join("\n\n");

export { isCommand };

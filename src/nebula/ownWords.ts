// Whether the words in a box are ones you wrote there. The assistant may pass
// your words on without a prompt only when you asked for that yourself
// (src-tauri/src/assistant/pass_on/), and something you pasted isn't you
// asking. A box can't tell a paste from every way words arrive at once, so any
// change that brings three words or more together counts as one, and the
// message then asks the usual way. What the app's own mic heard is yours.
// Pure, so its tests run under Node; the phone uses it too.

const PASTED = 3;

/** What `next` has that `was` hadn't, where they differ. */
function added(was: string, next: string): string {
  let from = 0;
  while (from < was.length && from < next.length && was[from] === next[from]) from++;
  let end = 0;
  while (end < was.length - from && end < next.length - from && was[was.length - 1 - end] === next[next.length - 1 - end]) end++;
  return next.slice(from, next.length - end);
}

export interface Box {
  text: string;
  /** All of it was written here. */
  own: boolean;
}

export const EMPTY: Box = { text: "", own: true };

/** The box once it says `next`. `heard` is what the mic heard lately. */
export function boxAfter(box: Box, next: string, heard: readonly string[] = []): Box {
  if (next === box.text) return box;
  if (!next.trim()) return { text: next, own: true };
  if (!box.own) return { text: next, own: false };
  const more = added(box.text, next).trim();
  const own = more.split(/\s+/).length < PASTED || heard.some((h) => h.trim() === more);
  return { text: next, own };
}

/** Messages you pressed send on, by thread and text, until they're typed in. */
const pressed = new Map<string, { words?: string; at: number }>();
const MOST = 20;
const keyOf = (agentId: string, text: string) => `${agentId}\n${text.trim()}`;

/** You pressed send on `text`, which you wrote yourself. `words`: yours in
 *  it, when more goes with them; `at`: when that was, if not now. */
export function pressedSend(agentId: string, text: string, words?: string, at = Date.now()) {
  if (pressed.size >= MOST) pressed.delete(pressed.keys().next().value!);
  pressed.set(keyOf(agentId, text), { words, at });
}

export interface Said {
  agent: string;
  text: string;
  words: string | null;
  ageMs: number;
}

/** What to tell the assistant's machine before `text` is typed into
 *  `agentId`: null for anything you didn't write and send. Once each. */
export function saidOf(agentId: string, text: string, now = Date.now()): Said | null {
  const key = keyOf(agentId, text);
  const it = pressed.get(key);
  if (!it) return null;
  pressed.delete(key);
  return { agent: agentId, text, words: it.words ?? null, ageMs: Math.max(0, now - it.at) };
}

/** Tell it, but don't hold the message up for long: untold, the assistant
 *  asks you before it sends anything. Null, with nothing to wait for, for
 *  every other message. */
export function tellSaid(agentId: string, text: string, tell: (said: Said) => Promise<unknown>): Promise<unknown> | null {
  const said = saidOf(agentId, text);
  return said && Promise.race([Promise.resolve().then(() => tell(said)).catch(() => {}), new Promise((r) => setTimeout(r, 1_500))]);
}

const heard: string[] = [];

/** What the app's own mic just put in a box. */
export function noteHeard(words: string) {
  heard.push(words);
  if (heard.length > 5) heard.shift();
}

export const lastHeard = (): readonly string[] => heard;

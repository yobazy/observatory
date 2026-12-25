// The browser preview's reply arriving (S102): a message sent to a demo
// thread comes back in steps, the way a real thread's log fills in, so the
// Read view's Seen, pill and landing can be watched and shot. mock.ts hands
// it what's typed and asks it for the thread's entries.
import type { Entry, TStep } from "./transcript";
import { mockPasteRead } from "./mockPastes";

/** When each part shows, in ms after Enter: your message in the log, a file
 *  read, an edit, the tests, a pause to think, then the reply and the turn's
 *  end. Each is longer than the Read view's 2.5s poll, so each gets seen. */
export const ARRIVAL_MS = { log: 700, read: 3_000, edit: 6_000, test: 9_000, think: 12_000, reply: 15_000 };

const typed = new Map<string, string>();
const sent = new Map<string, { text: string; at: number }>();

/** Something typed into a demo thread: text is kept until Enter sends it.
 *  Returns how long the turn it starts runs, null when it starts none, or 0
 *  for a command the CLI takes without one. */
export function mockTyped(id: string, data: string): number | null {
  if (data === "\r") {
    const text = typed.get(id);
    typed.delete(id);
    if (!text) return null;
    // Claude Code's /model and /effort set it at the prompt: no turn (0).
    if (/^\/(model|effort) /.test(text)) return 0;
    // A message that doesn't go, or leaves no trace (mockHome.ts).
    const how = globalThis.localStorage?.getItem("mock.home.send");
    if (how === "fail") throw new Error("The link to nebula dropped");
    if (how === "lost") return 0;
    sent.set(id, { text, at: Date.now() });
    return ARRIVAL_MS.reply;
  }
  if (!data.startsWith("\x1b") || data.startsWith("\x1b[200~")) typed.set(id, data.replace(/\x1b\[20[01]~/g, ""));
  return null;
}

const REPLY =
  "**Retries back off now: 1s, 2s, 4s, up to 30s, then the sync gives up and says so.**\n\n✅ Tests pass · 🟠 Not committed\n\n" +
  "**Needs you**\n1. Commit and push this?  A commit & push · B leave it for now\n2. Show the retry count in the cart?  A yes · B no\n\nI'd pick **1A, 2B**.\n\n" +
  "**🟠 Keep open:** not committed yet.";

/** `entries`, with the message you sent last and what has come back so far. */
export function withArrival(id: string, entries: Entry[], now = Date.now()): Entry[] {
  const s = sent.get(id);
  const ms = s ? now - s.at : -1;
  if (!s || ms < ARRIVAL_MS.log) return entries;
  const out = [...entries];
  const at = Math.round(s.at / 1000);
  const add = (kind: Entry["kind"], text: string, steps: TStep[], after: number) =>
    out.push({ n: out.length ? out[out.length - 1].n + 1 : 0, kind, text, at: at + Math.round(after / 1000), steps });
  add("you", s.text, [], 0);
  const step = (tool: string, target: string, from: number, to: number): TStep[] =>
    ms < from ? [] : [{ tool, target, ok: ms >= to ? true : null, startMs: s.at + from, ...(ms >= to ? { endMs: s.at + to } : {}) }];
  const root = "src/cart";
  const steps = [
    ...step("Read", `${root}/retry.ts`, ARRIVAL_MS.read, ARRIVAL_MS.edit),
    ...step("Edit", `${root}/retry.ts`, ARRIVAL_MS.edit, ARRIVAL_MS.test),
    ...step("Bash", "npm test -- cart", ARRIVAL_MS.test, ARRIVAL_MS.think),
  ];
  if (steps.length) add("steps", "", steps, ARRIVAL_MS.read);
  if (ms >= ARRIVAL_MS.reply) {
    const read = mockPasteRead(s.text);
    add("claude", read ? `${read}\n\n${REPLY}` : REPLY, [], ARRIVAL_MS.reply);
  }
  return out;
}

// What the lead desk shows of your talk while it changes: your message the
// moment you send it, and the exchange you came back to, standing still.
import { splitHeld } from "./leadWake.ts";

type Entry = { kind: string; n: number; text: string };

/** What you sent that the lead's log doesn't have yet. Worked out while
 *  drawing, so your message never shows twice for a frame once it's in. */
export function unlogged<T extends { text: string; after: number }>(sent: readonly T[], entries: readonly Entry[] | undefined): T[] {
  if (!entries?.length || !sent.length) return [...sent];
  return sent.filter((m) => !entries.some((e) => e.kind === "you" && e.n > m.after && splitHeld(e.text.trim()).words.trim() === m.text));
}

/** Where your last exchange starts: your last message. */
export const lastExchange = (talk: readonly { kind: string }[]) => Math.max(0, talk.map((it) => it.kind).lastIndexOf("me"));

/** Where the talk starts on screen: the exchange that was last when the desk
 *  opened (`anchor`, its first item's key), so what you say next adds below
 *  it rather than pushing it out of sight. */
export function talkFrom(talk: readonly { kind: string; key: string }[], anchor: string | null): number {
  if (anchor === null) return 0;
  const at = talk.findIndex((it) => it.key === anchor);
  return at < 0 ? lastExchange(talk) : at;
}

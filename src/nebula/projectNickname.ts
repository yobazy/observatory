// A project said by some of its name, in any order: "life systems" is
// systems-upgrade-life. Only names of three words or more, which people
// shorten; a shorter one is said whole (inProjects in cornerPet.ts). Pure.

export interface Nickname {
  id: string;
  /** What was said, as it was typed. */
  said: string;
  /** Said to be a project ("the life systems project", "in life systems, …"),
   *  so it's a name and not two words that happen to be in one. */
  meant: boolean;
}

/** Words many projects end in: these alone don't say which. */
const COMMON = new Set("app site web website page project repo tool new the and for of my".split(" "));
const ENOUGH = 2;

/** Lower case, a plural's s dropped, as words() in threadIndex.ts has it. */
const plain = (w: string) => {
  const l = w.toLowerCase();
  return l.length > 3 && l.endsWith("s") && !l.endsWith("ss") ? l.slice(0, -1) : l;
};
const split = (s: string) => [...s.matchAll(/[\p{L}\p{N}]+/gu)].map((m) => ({ word: plain(m[0]), from: m.index, to: m.index + m[0].length }));

/** The projects `text` calls by part of their name: the most words said win,
 *  and several that share those words are all given. */
export function nicknames(text: string, projects: readonly { id: string; name: string }[]): Nickname[] {
  const said = split(text);
  const found: (Nickname & { words: number })[] = [];
  for (const p of projects) {
    const name = new Set(split(p.name).map((t) => t.word));
    if (name.size < 3) continue;
    let best: (Nickname & { words: number }) | null = null;
    for (let i = 0; i < said.length; i++) {
      const run = new Set<string>();
      let end = i;
      // Side by side, with nothing but a space or a dash between.
      while (end < said.length && name.has(said[end].word) && !run.has(said[end].word) && (end === i || /^[\s_-]+$/.test(text.slice(said[end - 1].to, said[end].from)))) run.add(said[end++].word);
      const words = [...run].filter((w) => !COMMON.has(w)).length;
      if (words < ENOUGH || (best && best.words >= words)) continue;
      const before = text.slice(0, said[i].from);
      const after = text.slice(said[end - 1].to);
      // "A new life systems project" is one there isn't yet.
      if (/\b(?:an?|another|new)\s+$/i.test(before)) continue;
      const meant = /^\s+(?:project|repo)\b/i.test(after) || (/^\s*(?:in|for)\s+(?:the\s+)?$/i.test(before) && /^\s*[,:]/.test(after));
      best = { id: p.id, said: text.slice(said[i].from, said[end - 1].to), meant, words };
    }
    if (best) found.push(best);
  }
  const most = Math.max(0, ...found.map((f) => f.words));
  return found.filter((f) => f.words === most).map(({ id, said, meant }) => ({ id, said, meant }));
}

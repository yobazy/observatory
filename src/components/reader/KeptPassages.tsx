import { useState, useSyncExternalStore } from "react";
import type { Entry } from "../../nebula/transcript";
import { keepPassage, keptFor, notePassage, onKept, removePassage, type Kept } from "../../nebula/keptStore";
import { hashOf } from "../../nebula/map";
import { flash } from "../../nebula/store";
import { copy } from "./Md";
import type { Pointed } from "./useDraft";
import "./keptPassages.css";

// A temporary reply target follows its draft through a tab switch. Only
// explicitly kept passages go to disk (keptStore.ts). Screenshot paths never go there.
const targets = new Map<string, Pointed>();
export function useTarget(thread: string) {
  const [target, update] = useState(() => targets.get(thread) ?? null);
  function set(value: Pointed | null) {
    if (value) targets.set(thread, value);
    else targets.delete(thread);
    update(value);
  }
  return [target, set] as const;
}

export function useKept(agentId: string, entries: Entry[]) {
  const clips = useSyncExternalStore(onKept, () => keptFor(agentId));
  const [query, search] = useState("");
  const [open, expand] = useState(false);
  function check(saved: boolean) {
    if (!saved) flash("Couldn't save this change on this device", 4000);
  }
  function keep(entry: number, text: string) {
    const source = entries.find(e => e.n === entry);
    if (!source || !text.trim()) return;
    search("");
    check(keepPassage(agentId, { entry, fingerprint: hashOf(source.text), sourceAt: source.at, text, saved: Date.now(), note: "" }));
    expand(true);
  }
  const note = (clip: Kept, words: string) => check(notePassage(agentId, clip, words));
  const remove = (clip: Kept) => check(removePassage(agentId, clip));
  return { query, search, clips, open, expand, note, remove, keep, entries };
}

export function KeptPassages({ shelf, show, quote, latest }: {
  shelf: ReturnType<typeof useKept>;
  show: (n: number) => void;
  quote: (n: number, text: string) => void;
  latest: () => void;
}) {
  const { query, search, clips, open, expand, note, remove, entries } = shelf;
  if (!clips.length) return null;
  const matching = clips.filter(c => [c.text, c.note, new Date(c.saved).toLocaleString()].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <section className="rd-kept" aria-label="Saved passages">
      <div className="rd-kept-row">
        <button aria-expanded={open} onClick={() => expand(!open)}>Kept · {clips.length} {open ? "▴" : "▾"}</button>
        <span>{clips[0].note || clips[0].text}</span>
        <button onClick={() => { expand(false); latest(); }}>Latest ↓</button>
      </div>
      {open && <div className="rd-kept-list">
        {(clips.length > 1 || query) && <input type="search" placeholder="Find text, reminder or date" aria-label="Search kept passages" value={query} onChange={e => search(e.target.value)} />}
        {!matching.length && <p>No matching passages</p>}
        {matching.map(c => {
          const source = entries.some(e => e.kind === "claude" && e.n === c.entry && e.at === c.sourceAt && hashOf(e.text) === c.fingerprint);
          return <article key={c.entry + ":" + c.saved}>
            <small>Saved {new Date(c.saved).toLocaleString()} · {source ? "This thread" : "Source changed or unavailable"}</small>
            <blockquote>{c.text}</blockquote>
            <input aria-label="Reminder" placeholder="What do you want to check?" value={c.note}
              onChange={e => note(c, e.target.value)} />
            <div className="rd-kept-row">
              {source && <button onClick={() => { expand(false); show(c.entry); }}>Go to reply</button>}
              {source && <button onClick={() => { expand(false); quote(c.entry, c.text); }}>Reply about this</button>}
              <button onClick={() => copy([c.text.split("\n").map(l => "> " + l).join("\n"), c.note].filter(Boolean).join("\n\n"), "passage and reminder")}>Copy handoff</button>
              <button onClick={() => { search(""); remove(c); }}>Remove</button>
            </div>
          </article>;
        })}
      </div>}
    </section>
  );
}

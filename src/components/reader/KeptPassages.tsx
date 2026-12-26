import { useState } from "react";
import type { Entry } from "../../nebula/transcript";
import { hashOf } from "../../nebula/map";
import { flash } from "../../nebula/store";
import { copy } from "./Md";
import type { Pointed } from "./useDraft";
import "./keptPassages.css";

interface Clip {
  entry: number;
  sourceAt: number;
  fingerprint: number;
  text: string;
  saved: number;
  note: string;
}

// A temporary reply target follows its draft through a tab switch. Only
// explicitly kept passages go to disk. Screenshot paths never go there.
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

function read(key: string): Clip[] {
  try {
    const data = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(data) ? data.filter(c => c && typeof c.text === "string" && typeof c.note === "string" &&
      Number.isInteger(c.entry) && Number.isFinite(c.saved) && Number.isFinite(c.sourceAt)) : [];
  } catch {
    return [];
  }
}

export function useKept(thread: string, entries: Entry[]) {
  const key = "observatory.kept." + thread;
  const [clips, set] = useState(() => read(key));
  const [query, search] = useState("");
  const [open, expand] = useState(false);
  function change(next: Clip[]) {
    set(next);
    try {
      if (next.length) localStorage.setItem(key, JSON.stringify(next));
      else localStorage.removeItem(key);
    } catch {
      flash("Couldn't save this change on this device", 4000);
    }
  }
  function keep(entry: number, text: string) {
    const source = entries.find(e => e.n === entry);
    if (!source || !text.trim()) return;
    search("");
    const fingerprint = hashOf(source.text);
    const existing = clips.find(c => c.entry === entry && c.text === text && c.fingerprint === fingerprint && c.sourceAt === source.at);
    const other = clips.filter(c => c !== existing);
    change([existing ?? { entry, fingerprint, sourceAt: source.at, text, saved: Date.now(), note: "" }, ...other]);
    expand(true);
  }
  return { query, search, clips, open, expand, change, keep, entries };
}

export function KeptPassages({ shelf, show, quote, latest }: {
  shelf: ReturnType<typeof useKept>;
  show: (n: number) => void;
  quote: (n: number, text: string) => void;
  latest: () => void;
}) {
  const { query, search, clips, open, expand, change, entries } = shelf;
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
              onChange={e => change(clips.map(item => item === c ? { ...c, note: e.target.value } : item))} />
            <div className="rd-kept-row">
              {source && <button onClick={() => { expand(false); show(c.entry); }}>Go to reply</button>}
              {source && <button onClick={() => { expand(false); quote(c.entry, c.text); }}>Reply about this</button>}
              <button onClick={() => copy([c.text.split("\n").map(l => "> " + l).join("\n"), c.note].filter(Boolean).join("\n\n"), "passage and reminder")}>Copy handoff</button>
              <button onClick={() => { search(""); change(clips.filter(item => item !== c)); }}>Remove</button>
            </div>
          </article>;
        })}
      </div>}
    </section>
  );
}

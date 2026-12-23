// The decisions a thread's replies ask you: answers tapped on the latest
// reply until you send them (each with the version of the decision it was
// tapped on, so one tapped on a version that's gone doesn't go), answers
// typed or dictated into the box, what you answered earlier replies with,
// and earlier decisions still open.
import { useEffect, useMemo, useRef, useState } from "react";
import { answersSaid, answerText, openDecisions, readCard, suggested, typedAnswers } from "../../nebula/replycard";
import { revisions, seenOf, stalePicks, type Seen } from "../../nebula/askVersions";
import { withPreselect } from "../../nebula/confirmPick";
import type { Entry } from "../../nebula/transcript";
import type { Queued } from "../../nebula/queue";
import type { Undecided } from "./OpenDecisions";

export interface Taps {
  entry: number;
  picks: Record<number, string>;
  seen: Record<number, Seen>;
}
export const NO_TAPS: Taps = { entry: -1, picks: {}, seen: {} };

/** Answers sent while it works, shown as sent until your message lands. */
export interface SentAnswers {
  entry: number;
  picks: Record<number, string>;
  text: string;
  how: "sent" | "queued";
}

/** Earlier decisions you put away, per thread and session, for as long as
 *  the app runs. */
const dismissedFor = new Map<string, Set<number>>();

/** `preselect`: the setting "Preselect the recommended option", which picks
 *  the reply's own pick on each decision until you pick another. */
export function useDecisions(entries: Entry[], thread: string, draft: string, setDraft: (text: string) => void, queue: Queued[] | undefined, preselect: boolean) {
  const [tapped, setTapped] = useState<Taps>(NO_TAPS);
  // The latest reply, while you haven't spoken since.
  const latest = useMemo(() => {
    const last = [...entries].reverse().find((e) => e.kind === "claude");
    return last && !entries.some((e) => e.kind === "you" && e.n > last.n) ? last.n : -1;
  }, [entries]);
  const latestEntry = entries.find((e) => e.n === latest);
  const latestCard = latestEntry ? readCard(latestEntry.text) : null;
  const [queued, setQueued] = useState<SentAnswers>({ entry: -1, picks: {}, text: "", how: "sent" });
  // Decisions whose answer was held back because the card changed under it,
  // marked until you pick on them again; `flash` plays the mark again.
  const [changed, setChanged] = useState<{ entry: number; ns: number[]; flash: number }>({ entry: -1, ns: [], flash: 0 });
  // A queued message you took back out of the queue no longer counts.
  const stillGoing = queued.how === "sent" || (queue ?? []).some((q) => q.text === queued.text);
  // What you answered each earlier reply with, read from the message after it.
  const answered = useMemo(() => {
    const out: Record<number, Record<number, string>> = {};
    let reply = -1;
    for (const e of entries) {
      if (e.kind === "claude" && readCard(e.text).asks.length) reply = e.n;
      else if (e.kind === "you" && reply >= 0) {
        // A message pointing at a reply says which first, then the answers.
        const said = answersSaid(e.text);
        out[reply] = Object.keys(said).length ? said : answersSaid(e.text.split(/\n\s*\n/).slice(1).join("\n\n"));
        reply = -1;
      }
    }
    return out;
  }, [entries]);
  // Taps made on a version of a decision that isn't the one up now: the
  // reply was replaced, a newer one came, or it asks differently.
  const stale = useMemo(() => stalePicks(tapped.picks, tapped.seen, latest, latestCard), [tapped, latest, latestCard]);
  // What the latest card recommends, offered in the empty box like the
  // terminal's ghost text: Tab taps those answers, Enter sends them.
  const recommended = useMemo(() => (latestCard ? suggested(latestCard) : {}), [latestCard]);
  const picks = useMemo(() => {
    const kept = stale.length ? Object.fromEntries(Object.entries(tapped.picks).filter(([n]) => !stale.includes(Number(n)))) : tapped.picks;
    // A pick taken back on an earlier reply doesn't keep this one's unpicked.
    const own = tapped.entry === latest ? kept : Object.fromEntries(Object.entries(kept).filter(([, l]) => l));
    // Not once you've answered it: what went shows until your message lands.
    return withPreselect(own, recommended, preselect && !(queued.entry === latest && stillGoing));
  }, [tapped, stale, latest, recommended, preselect, queued.entry, stillGoing]);
  const changedNow = [...new Set([...(changed.entry === latest ? changed.ns : []), ...stale])];
  // Taps, each kept with the version of its decision on the card now.
  const tap = (next: Record<number, string>) => {
    const seen: Record<number, Seen> = {};
    for (const [n, l] of Object.entries(next)) {
      const at = l && latestCard ? seenOf(latestCard, latest, Number(n)) : null;
      if (at) seen[Number(n)] = at;
    }
    setTapped({ entry: latest, picks: next, seen });
    const left = changed.ns.filter((n) => !next[n]);
    if (left.length !== changed.ns.length) setChanged((c) => ({ ...c, ns: left }));
  };
  // The thread up to the latest reply, for what earlier replies said about
  // the decisions it asks again. Kept while the latest reply is: entries
  // before it don't change.
  const all = useRef(entries);
  all.current = entries;
  const latestThread = useMemo(() => (latest >= 0 ? { n: latest, entries: all.current } : undefined), [latest, latestEntry]);
  // Answers typed or dictated into the box ("2 a, 3 b") light up as taps.
  const typed = typedAnswers(latestCard, draft);
  const shown = { ...typed.picks, ...Object.fromEntries(Object.entries(picks).filter(([, l]) => l)) };
  const showQueued = queued.entry === latest && stillGoing && !answerText(shown, "");
  const pick = (n: number, letter: string) => {
    // Tapping takes over the typed answers, so they aren't said twice.
    const base = Object.keys(typed.picks).length ? { ...typed.picks, ...picks } : picks;
    if (Object.keys(typed.picks).length) setDraft(typed.rest);
    tap({ ...base, [n]: base[n] === letter ? "" : letter });
  };
  // Decisions earlier replies asked that you haven't answered, kept in view
  // until you answer or put them away. Entry numbers start over with each
  // session, so what you put away is kept per session.
  const [dismissed, setDismissed] = useState<Set<number>>(() => dismissedFor.get(thread) ?? new Set());
  useEffect(() => void dismissedFor.set(thread, dismissed), [thread, dismissed]);
  const undecided = useMemo(() => openDecisions(entries, latest).filter((d) => !dismissed.has(d.entry)), [entries, latest, dismissed]);
  const dismiss = (d: Undecided) => setDismissed((x) => new Set(x).add(d.entry));
  // Decisions a later reply asks again, and the newest asking of each.
  const revs = useMemo(() => revisions(entries), [entries]);
  return {
    latest,
    latestEntry,
    latestCard,
    latestThread,
    tapped,
    setTapped,
    picks,
    shown,
    stale,
    changed,
    setChanged,
    changedNow,
    tap,
    pick,
    queued,
    setQueued,
    showQueued,
    answered,
    undecided,
    dismiss,
    revs,
    recommended,
  };
}

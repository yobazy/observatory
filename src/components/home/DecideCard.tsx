// One question on Decide, whole: where it's from, what it's for, its options
// with their pictures, a comment, and the answer's way back to its thread.
// Nothing is picked for you, and nothing goes to a question you haven't
// seen: one that changed says how, keeps your comment and asks again.
import { useEffect, useMemo, useRef, useState } from "react";
import { modifiedAt } from "../../nebula/preview";
import { setState, useAppState } from "../../nebula/store";
import { openThread } from "../../nebula/miniBoardBridge";
import { modalOpen } from "../../nebula/reducedMotion";
import { backLines, draftStale, firstQuestion, keepWritten, NO_ANSWER, outgoing as textOf, pickedWords, staleIn, withDraft, withPicks, type Answer } from "../../nebula/inboxAnswers";
import { SETTLE_MS } from "../../nebula/decisionStep";
import { DECLINE, type Card } from "../../nebula/replycard";
import { counts } from "../../nebula/home/counts";
import { getDesk, look, looked, setDesk, type Desk } from "../../nebula/home/desk";
import { redrawn, sameQuestion, underWay } from "../../nebula/home/handoff";
import { mapPictures } from "../../nebula/home/pictures";
import { questionKey, type Row } from "../../nebula/home/queue";
import { changesText } from "../../nebula/home/reply";
import { openArtifact } from "../../nebula/home/openArtifact";
import { noteReviewed } from "../../nebula/home/resume";
import { checkAgain, dropOutgoing, outgoing, notThere, sendAnswer, shownNow, wasFor } from "../../nebula/home/send";
import { goalOf, plain, whatChanged } from "../../nebula/home/words";
import { toHtml } from "../reader";
import { useShown } from "../ReaderAttach";
import { setAnswer, useAnswers } from "../useAnswers";
import { editable } from "../useTyping";
import { useGrow } from "../useGrow";
import { Compare, type Side } from "./Compare";
import { LaterButton } from "./LaterButton";
import { MoreContext } from "./MoreContext";
import { Options } from "./Options";

/** How often a picture on screen is checked for having been redrawn. */
const REDRAWN_MS = 3000;

interface Props {
  row: Pick<Row, "w" | "project">;
  /** The card as it came up. */
  was: NonNullable<Desk["current"]>;
  /** Project / thread. */
  name: string;
  place: string;
  onLater: (until: string) => void;
}

export function DecideCard(p: Props) {
  // Its pictures were redrawn: read them again.
  const [rev, setRev] = useState(0);
  const stale = outgoing.use()[p.row.w.agent.id]?.phase === "changed";
  // So was it if its answer was held back in the check before sending.
  useEffect(() => {
    if (stale) setRev((r) => r + 1);
  }, [stale]);
  return <One key={rev} {...p} onRedrawn={() => setRev((r) => r + 1)} />;
}

function One({ row, was, name, place, onLater, onRedrawn }: Props & { onRedrawn: () => void }) {
  const state = useAppState();
  const { w } = row;
  const { agent } = w;
  const id = agent.id;
  const card = w.card as Card;
  const key = questionKey(w);
  const root = state.worktrees[agent.worktree_id]?.path ?? "";
  const machine = state.machineOf[id];
  const kept = useAnswers()[0][id] ?? NO_ANSWER;
  // Picks made on another version of the card don't count; words written as
  // an answer to one wait in the comment box.
  const fresh = (a: Answer): Answer => keepWritten(a, staleIn(card, w.n, a));
  const all = fresh(kept);
  const seen = looked.use()[id];
  const last = outgoing.use()[id];
  // What became of it is said only on the question it was for, and "changed"
  // until you've seen the new one.
  const out = last && (underWay(last.phase) || wasFor(last, key, w.n) || (last.phase === "changed" && seen?.of === last.shown.of)) ? last : undefined;
  const busy = !!out && underWay(out.phase);

  // Every option's pictures, and which of them are there.
  const asks = card.asks;
  const maps = useMemo(() => asks.map((a) => mapPictures(card, a)), [card]);
  const paths = useMemo(() => [...new Set(maps.flatMap((m) => Object.values(m.by).flat()))], [maps]);
  const { ready, settled } = useShown(paths, id, root || null);
  const up = shownNow(w, Object.fromEntries(ready.map((r) => [r.file.path, r.file.modified])));
  // A picture that can't be read this moment is still the one you last saw,
  // so one redrawn meanwhile is caught in the check before sending.
  const now = { ...up, pics: { ...(seen?.of === up.of ? seen.pics : {}), ...up.pics } };
  const [broken, setBroken] = useState<readonly string[]>([]);
  useEffect(() => {
    if (!ready.length) return;
    const t = setInterval(() => {
      void Promise.all(ready.map((r) => modifiedAt(r.file.path, r.file.machine).then((at) => at > 0 && at !== r.file.modified))).then((m) => m.some(Boolean) && onRedrawn());
    }, REDRAWN_MS);
    return () => clearInterval(t);
  }, [ready]);

  // Whether it's still what you were answering. A new question you hadn't
  // begun on is only that; one you had, or were looking at, says what's new.
  const begun = !!all.draft.trim() || Object.values(all.picks).some(Boolean) || !!seen?.changes;
  const moved = !sameQuestion(shownNow(was.w), shownNow(w));
  const differs = !!seen && !sameQuestion(seen, now) && (begun || moved || redrawn(seen, now));
  const changesList = differs ? whatChanged(seen, now) : [];
  useEffect(() => {
    if (settled && !differs) look(id, { ...now, changes: seen?.of === now.of ? seen.changes : undefined });
  }, [settled, differs, now.of, now.n, JSON.stringify(now.pics)]);

  // The letters go when what they stood for changed; what you wrote stays.
  const written = (p: Record<number, string>) => Object.fromEntries(Object.entries(p).filter(([, l]) => l && !/^[A-Z]$/.test(l) && l !== DECLINE));
  const picks: Record<number, string> = differs ? written(all.picks) : all.picks;
  const draft = all.draft;
  const changes = !!seen?.changes && !differs;
  const askFor = (on: boolean) => looked.set((s) => ({ ...s, [id]: { ...(s[id] ?? now), changes: on } }));
  // Words written for an earlier question, on Home or in Decisions: they
  // don't go with this one until you say they're for it.
  const old = draftStale(card, w.n, all);
  const settle = (a: Answer): Answer => ({ ...fresh(a), picks: written(fresh(a).picks), changed: [] });
  /** You've seen it as it is now; what you wrote still waits for a yes. */
  const seenIt = () => {
    dropOutgoing(id);
    look(id, now);
    setDesk({ current: { ...getDesk().current!, w } });
    setAnswer(id, settle);
  };
  const keepWords = () => {
    if (differs) seenIt();
    setAnswer(id, (a) => withDraft(fresh(a), card, w.n, fresh(a).draft, true));
  };
  const pick = (n: number, to: string) => {
    if (busy || out?.phase === "unknown") return;
    if (differs) seenIt();
    dropOutgoing(id);
    setAnswer(id, (a) => {
      const base = differs ? settle(a) : fresh(a);
      return withPicks(base, card, w.n, { ...base.picks, [n]: to });
    });
    if (/^[A-Z]$/.test(to)) counts.picked(key);
  };
  const write = (text: string) => {
    dropOutgoing(id);
    setAnswer(id, (a) => withDraft(fresh(a), card, w.n, text));
  };

  // One question at a time, and one reply once each has its answer.
  const [step, setStep] = useState(() => Math.max(0, asks.findIndex((a) => !picks[a.n]?.trim())));
  const at = Math.min(step, Math.max(asks.length - 1, 0));
  const ask = asks[at];
  const map = maps[at];
  const several = asks.length > 1;
  const done = (n: number) => !!picks[n]?.trim();
  const left = asks.filter((a) => (several || a.options.length > 0) && !done(a.n));
  // Nothing to pick: your words are the answer.
  const wordsOnly = !several && !ask?.options.length;
  // Only decisions from before are open: those are answered where they're shown.
  const elsewhere = !asks.length && w.earlier.length > 0;
  const sides: Side[] = ask
    ? ask.options.flatMap((o) => {
        const files = (map.by[o.letter] ?? []).flatMap((path) => ready.find((r) => r.path === path)?.file ?? []).filter((f) => !broken.includes(f.path));
        return files.length ? [{ letter: o.letter, label: plain(o.label), files }] : [];
      })
    : [];
  const missing = settled ? paths.filter((path) => !ready.some((r) => r.path === path && !broken.includes(r.file.path))) : [];
  const unmapped = maps.some((m) => m.loose.length > 0) && !paths.length;
  // What's counted: a question that can be answered here, by what it shows.
  useEffect(() => {
    if (!settled) return;
    counts.show(key, elsewhere || missing.length || unmapped ? null : paths.length ? "visual" : "text");
    if (missing.length) counts.count(key, "home.preview_missing", { kind: "gone" });
    if (unmapped) counts.count(key, "home.preview_missing", { kind: "unmapped" });
  }, [settled, key, missing.length, unmapped, elsewhere]);

  const words = draft.trim();
  const canSend = settled && !elsewhere && !differs && !old && !busy && out?.phase !== "unknown" && (changes || wordsOnly ? !!words : !left.length);
  const send = () => {
    if (!canSend || Date.now() - getDesk().current!.since < SETTLE_MS) return;
    const mine: Answer = { ...all, picks };
    for (const s of sides) if (picks[ask.n] === s.letter) noteReviewed(s.files[0].path, id);
    void sendAnswer({
      key,
      agent: id,
      name: agent.name,
      shown: now,
      question: firstQuestion(card)?.text ?? plain(card.asksNote.split("\n").find((l) => l.trim()) ?? "Waits on your reply"),
      text: changes ? changesText(card, draft) : textOf(w.earlier, mine),
      said: changes ? `Asked for changes · “${words}”` : pickedWords(card, mine),
      answer: kept,
      // Asking for changes says none of what you picked or wrote on the rest.
      left: changes && (Object.keys(kept.back).length || Object.keys(written(kept.picks)).length) ? { ...kept, draft: "", wrote: undefined, picks: written(kept.picks) } : undefined,
    });
  };
  const go = () => {
    if (!changes && left.length && several && done(ask.n)) setStep(asks.indexOf(left.find((a) => asks.indexOf(a) > at) ?? left[0]));
    else send();
  };
  const [big, setBig] = useState<string | null>(null);
  const [more, setMore] = useState(changes);
  const box = useRef<HTMLTextAreaElement>(null);
  useGrow(box, draft);

  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    if (e.defaultPrevented || e.isComposing || big || modalOpen()) return;
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      if (!e.repeat) go();
      return;
    }
    if (editable(e.target)) {
      // Out of the box first; Esc again leaves the page.
      if (e.key === "Escape") (e.preventDefault(), (e.target as HTMLElement).blur());
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || changes || e.key.length !== 1) return;
    const o = ask?.options.find((x) => x.letter === e.key.toUpperCase());
    if (!o) return;
    e.preventDefault();
    // It has only just come up: that key was for the one before.
    if (Date.now() - getDesk().current!.since > SETTLE_MS) pick(ask.n, o.letter);
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);

  const goal = goalOf(card, w.asked);
  const viewThread = () => {
    counts.thread(key);
    openThread(id);
  };
  const back = backLines(w.earlier, all);
  const letters = asks.filter((a) => done(a.n)).map((a) => (several ? `${a.n} ${/^[A-Z]$/.test(picks[a.n]) ? picks[a.n] : "…"}` : /^[A-Z]$/.test(picks[a.n]) ? picks[a.n] : "answer")).join(", ");
  const label = !settled ? "Loading the pictures…" : old && !differs ? "Keep or clear your comment first" : changes ? "Send feedback" : wordsOnly ? "Send answer & continue" : several && left.length ? (done(ask.n) ? "Next question" : "Pick one to go on") : letters ? `Send ${letters} & continue` : "Pick one to send";
  return (
    <article className="hub-card" aria-busy={busy || undefined}>
      <div className="hub-top">
        <p className="hub-where">
          {name}
          {machine && <span> on {machine}</span>}
        </p>
        <span className="hub-place">{place}</span>
      </div>
      <h2 className="hub-q" tabIndex={-1} data-hub-focus dangerouslySetInnerHTML={{ __html: toHtml(ask ? ask.text : card.asksNote.split("\n").find((l) => l.trim()) || "Waits on your reply", true) }} />
      {several && (
        <div className="hub-steps" role="group" aria-label="Questions in this reply">
          {asks.map((a, i) => (
            <button key={a.n} className={`hub-step${i === at ? " is-on" : ""}${done(a.n) ? " is-done" : ""}`} aria-current={i === at || undefined} onClick={() => setStep(i)}>
              Question {i + 1} of {asks.length}
              {done(a.n) && <span> · {/^[A-Z]$/.test(picks[a.n]) ? picks[a.n] : "written"}</span>}
            </button>
          ))}
        </div>
      )}
      {goal && (
        <p className="hub-goal">
          <b>{goal.label}</b> {goal.text}
        </p>
      )}
      {differs && (
        <div className="hub-note is-changed" role="alert">
          <b>This changed since you looked{out?.phase === "changed" ? ", so your answer wasn't sent" : ""}.</b>
          <ul>
            {changesList.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
          <p>
            {words ? "Your comment is kept. " : ""}
            {asks.length ? "Pick again to answer it as it is now." : ""}{" "}
            <button className="link-btn" onClick={old ? keepWords : seenIt}>
              {old ? "Keep my comment for this one" : "Got it"}
            </button>
          </p>
        </div>
      )}
      {old && !differs && (
        <p className="hub-note is-changed" role="status">
          Your comment was written for an earlier question{all.wrote?.question ? `, “${plain(all.wrote.question)}”` : ""}. It won&apos;t go with this answer unless you keep it.{" "}
          <button className="link-btn" onClick={keepWords}>
            Keep it for this one
          </button>
          {" · "}
          <button className="link-btn" onClick={() => write("")}>
            Clear it
          </button>
        </p>
      )}
      {out?.phase === "changed" && !differs && (
        <p className="hub-note is-changed" role="status">
          The question changed before your answer went, so nothing was sent. Reading it again…
        </p>
      )}
      {ask && ask.options.length > 0 && (
        <Options
          ask={ask}
          map={map}
          sides={sides}
          picked={picks[ask.n] ?? ""}
          disabled={busy || changes || out?.phase === "unknown"}
          onPick={(l) => pick(ask.n, l)}
          onEnlarge={(l) => {
            const f = sides.find((s) => s.letter === l)?.files[0];
            if (f) noteReviewed(f.path, id);
            setBig(l);
          }}
          onBroken={(path) => setBroken((b) => [...new Set([...b, path])])}
          onPage={(path) => (counts.thread(key), void openArtifact(path, id))}
        />
      )}
      {(missing.length > 0 || unmapped) && (
        <p className="hub-note" role="status">
          {missing.length > 0
            ? `${missing.map((m) => m.split("/").pop()).join(" and ")} can't be shown: moved or deleted${machine ? `, or not on ${machine}` : ""}. `
            : `The reply shows ${maps[at].loose.length === 1 ? "a picture" : `${maps[at].loose.length} pictures`} without saying which option ${maps[at].loose.length === 1 ? "it is" : "each one is"}. `}
          <button className="link-btn" onClick={viewThread}>
            See it in the thread
          </button>
        </p>
      )}
      {ask && several && !ask.options.length && (
        <input className="hub-box" aria-label={`Answer to question ${at + 1}`} placeholder="Your answer" value={picks[ask.n] ?? ""} disabled={busy} onChange={(e) => pick(ask.n, e.target.value)} />
      )}
      {elsewhere ? (
        <p className="hub-note">Its latest reply asks nothing new, and {w.earlier.length === 1 ? "a decision" : "decisions"} from before {w.earlier.length === 1 ? "is" : "are"} still open. Answer in Decisions, where each shows beside the reply that asked it.</p>
      ) : (
        <label className="hub-comment">
          <span>{changes ? "What should change?" : wordsOnly ? "Your answer" : "Feedback (optional)"}</span>
          <textarea ref={box} className="hub-box" rows={2} value={draft} disabled={busy || out?.phase === "unknown"} onChange={(e) => write(e.target.value)} placeholder={changes ? "Say what's missing or wrong. Nothing gets approved." : ""} />
        </label>
      )}
      {back.length > 0 && !changes && <p className="hub-say">Goes with it: {back.join(" ")}</p>}
      {out?.phase === "failed" && (
        <p className="hub-note is-bad" role="alert">
          Not sent. {out.why}. Your answer is still here.
        </p>
      )}
      {out?.phase === "elsewhere" && (
        <p className="hub-note is-bad" role="alert">
          Not sent: the thread no longer asks this. It may have been answered elsewhere.
        </p>
      )}
      {out?.phase === "unknown" && (
        <p className="hub-note is-bad" role="alert">
          Couldn&apos;t confirm it arrived. {out.why}. Your answer is kept here.{" "}
          {out.checked ? (
            <>
              <button className="link-btn" onClick={viewThread}>
                Look in the thread
              </button>
              , at its prompt too. If it isn&apos;t there,{" "}
              <button className="link-btn" onClick={() => notThere(id)}>
                answer again
              </button>
              .
            </>
          ) : (
            "Check before it goes again, so it doesn't go twice."
          )}
        </p>
      )}
      <div className="hub-actions">
        {out?.phase === "unknown" ? (
          <button className="btn btn-primary" onClick={() => void checkAgain(id)}>
            Check again
          </button>
        ) : elsewhere ? (
          <button className="btn btn-primary" onClick={() => setState({ view: "inbox" })}>
            Answer in Decisions
          </button>
        ) : (
          <button className="btn btn-primary" disabled={busy || differs || !(canSend || (several && !!ask && done(ask.n)))} onClick={go} title="⌘↵">
            {busy ? { checking: "Checking…", sending: "Sending…", confirming: "Waiting for the thread…" }[out!.phase as "checking"] : out?.phase === "failed" && canSend ? "Try again" : label}
          </button>
        )}
        {changes && (
          <button className="btn" disabled={busy} onClick={() => askFor(false)}>
            Back to the options
          </button>
        )}
        <LaterButton onLater={onLater} disabled={busy} />
        <button className="btn" aria-expanded={more} onClick={() => (setMore(!more), !more && counts.count(key, "home.context"))}>
          {more ? "Less context" : "More context"}
        </button>
      </div>
      {more && <MoreContext w={w} ask={ask} root={root} changes={changes} canChange={!!ask?.options.length && !differs && !busy} onChanges={() => (askFor(true), box.current?.focus())} onThread={viewThread} />}
      {big && sides.length > 0 && ask && <Compare question={plain(ask.text)} sides={sides} start={big} picked={picks[ask.n] ?? ""} onPick={(l) => pick(ask.n, l)} onClose={() => setBig(null)} />}
    </article>
  );
}

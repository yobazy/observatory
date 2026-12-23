// Over the reply box, when the thread can't go on by itself: the usage limit
// it stopped at (when it resets, Continue once it has, or a "continue"
// queued for then), or an agent from another CLI to carry on now
// (Continue.tsx), and Continue after a turn you stopped. The words and times
// are limitCard.ts's.
//
// After Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// src/renderer/src/components/native-chat/usage/NativeChatUsageLimitCard.tsx
// and NativeChatInterruptedContinue.tsx
import { useEffect, useMemo, useRef, useState } from "react";
import { enqueue, unqueue, type Queued } from "../../nebula/queue";
import { flash, useStore, type State } from "../../nebula/store";
import { setThreadHealth, useThreadHealth } from "../../nebula/healthLoad";
import { cardOffers } from "../../nebula/cardOffers";
import { continuedIn } from "../../nebula/continuation";
import { limitOf } from "../../nebula/continueThread";
import { rateLimitHits } from "../../nebula/statusHooksRunner";
import {
  autoFor,
  canContinue,
  clock,
  CONTINUE_TEXT,
  continueAt,
  continuesLine,
  INTERRUPTED_TEXT,
  limitStop,
  limitTitle,
  offersAnother,
  offersContinue,
  resetOf,
} from "../../nebula/limitCard";
import { canResume, canStop } from "../../nebula/sessionHealth";
import type { TLimit } from "../../nebula/contextGauge";
import type { Agent } from "../../nebula/types";
import { ContinueButton } from "../Continue";
import { POP_EXIT, useExit } from "../useExit";
import "./context.css";

/** setTimeout's longest wait. */
const LONGEST = 2 ** 31 - 1;

/** A limit the store knows of for a thread with no log to say it (Cursor's
 *  screen, a hook's report), as "at|text". */
function shownLimit(s: State, a: Agent): string | null {
  const text = limitOf(s, a);
  if (!text) return null;
  const held = s.limits[a.id];
  const at = held ? (held.seenAt ?? held.since) : (rateLimitHits().find((h) => h.agent === a.id && h.text === text)?.at ?? a.status_changed_at);
  return `${at}|${text}`;
}

async function send(agent: Agent, text: string, opts: { turnEndedAt?: number | null; notBefore?: number }, what: string) {
  try {
    const how = await enqueue(agent, text, { ...opts, by: "reader" });
    if (how === "sent") flash(`Asked ${agent.name} to ${what}`);
    return how;
  } catch {
    flash(`Couldn't ask ${agent.name} to ${what}`, 6000);
    return null;
  }
}

export interface Offers {
  agent: Agent;
  /** The log's last word on a limit, if it ends on one. */
  limit: TLimit | undefined;
  /** The thread's last entry: a turn you stopped offers Continue. */
  lastKind: string | undefined;
  queue: Queued[] | undefined;
  draft: string;
  /** Your message is on its way. */
  sending: boolean;
  atPrompt: boolean;
  turnEndedAt: number | null;
}

/** The limit card, else the Continue chip after a turn you stopped. */
export function ContinueOffers(p: Offers) {
  const { agent } = p;
  const working = agent.status === "running" && !p.atPrompt;
  const shownKey = useStore((s) => (p.limit ? null : shownLimit(s, agent)));
  const stop = useMemo(() => {
    const at = shownKey ? shownKey.indexOf("|") : -1;
    return limitStop(p.limit, shownKey ? { at: Number(shownKey.slice(0, at)), text: shownKey.slice(at + 1) } : null);
  }, [p.limit, shownKey]);
  // Gone to work again since it stopped: the card goes (a status from before the stop doesn't count).
  const busy = p.sending || (working && agent.status_changed_at > (stop?.at ?? 0));
  if (stop && !busy) return <LimitCard agent={agent} stop={stop} onScreen={!p.limit} queue={p.queue} turnEndedAt={p.turnEndedAt} />;
  return <ContinueChip {...p} working={working} />;
}

function LimitCard({ agent, stop, onScreen, queue, turnEndedAt }: { agent: Agent; stop: NonNullable<ReturnType<typeof limitStop>>; onScreen: boolean; queue: Queued[] | undefined; turnEndedAt: number | null }) {
  const auto = autoFor(stop, useThreadHealth(agent.id)?.continue, onScreen);
  const resetAt = resetOf(stop, auto);
  // A "continue" you queued for the reset (queue.ts holds it till then).
  const mine = queue?.find((q) => q.notBefore && q.text === CONTINUE_TEXT);
  const [now, setNow] = useState(Date.now);
  const [going, setGoing] = useState(false);
  // Drawn again as each time it names comes: Continue turns on at the reset.
  useEffect(() => {
    const ahead = [resetAt, mine?.notBefore, auto?.at].filter((t): t is number => !!t && t > now);
    if (!ahead.length) return;
    const t = window.setTimeout(() => setNow(Date.now()), Math.min(LONGEST, Math.min(...ahead) - now + 50));
    return () => window.clearTimeout(t);
  }, [resetAt, mine?.notBefore, auto?.at, now]);
  const box = useRef<HTMLDivElement>(null);
  useExit(box, `limit-${agent.id}`, POP_EXIT);
  const ready = canContinue(resetAt, now);
  // Taken over already: the line under its band says where.
  const taken = useStore((s) => continuedIn(s.prefs, agent.id).some((id) => !!s.agents[id]));
  const offers = offersAnother(resetAt, now) && !taken;
  // While it's here, the line under this thread's band leaves the offer to it.
  useEffect(() => (offers ? cardOffers.hold(agent.id) : undefined), [offers, agent.id]);
  const goNow = async () => {
    setGoing(true);
    if (mine) unqueue(agent.id, mine.id);
    await send(agent, CONTINUE_TEXT, { turnEndedAt }, "continue");
    setGoing(false);
  };
  const goLater = async () => {
    if (resetAt === null) return;
    const at = continueAt(resetAt);
    if ((await send(agent, CONTINUE_TEXT, { notBefore: at }, "continue")) === "queued") flash(`${agent.name} continues at ${clock(at)}`);
  };
  return (
    <div ref={box} className="rd-limit" role="status">
      <span className="rd-limit-title" title={stop.text}>
        {limitTitle(resetAt, now, auto?.state === "unknown")}
      </span>
      <span className="rd-limit-acts">
        {offers && <ContinueButton className="link-btn" agent={agent} why="limit" reason={stop.text} />}
        {mine?.notBefore ? (
          <>
            <span className="rd-limit-when">{continuesLine(mine.notBefore, now, false)}</span>
            <button className="link-btn" onClick={() => unqueue(agent.id, mine.id)}>
              Cancel
            </button>
          </>
        ) : auto?.state === "scheduled" ? (
          <>
            <span className="rd-limit-when">{continuesLine(auto.at, now, true)}</span>
            <button className="link-btn" onClick={() => void setThreadHealth(agent.id, { noContinue: true })} title="Leave this thread stopped when the limit resets">
              Don't
            </button>
          </>
        ) : canStop(auto) ? (
          <button className="link-btn" onClick={() => void setThreadHealth(agent.id, { noContinue: true })} title="It continues by itself once the plan says when the limit resets. Leave it stopped instead">
            Don't
          </button>
        ) : canResume(auto) ? (
          // You said Don't, and the machine keeps to that for this thread until it's told otherwise.
          <button className="link-btn" onClick={() => void setThreadHealth(agent.id, { noContinue: false })} title="Let this thread continue by itself when a limit resets">
            Auto-continue
          </button>
        ) : (
          !ready && (
            <button className="link-btn" onClick={() => void goLater()} title="Queue a reply that says continue, sent a minute after the limit resets">
              Continue when it resets
            </button>
          )
        )}
        <button
          className="btn btn-sm rd-limit-go"
          disabled={!ready || going}
          onClick={() => void goNow()}
          title={ready ? `Tell ${agent.name} to continue` : `You can continue once the limit resets`}
        >
          Continue
        </button>
      </span>
    </div>
  );
}

/** Continue, after a turn you stopped: it picks up, checking its last step first. */
function ContinueChip(p: Offers & { working: boolean }) {
  // Asked already: hidden until the next stop.
  const [asked, setAsked] = useState(false);
  const shows = offersContinue({ lastKind: p.lastKind, draft: p.draft, sending: p.sending, queued: p.queue?.length ?? 0, working: p.working });
  useEffect(() => {
    if (!shows) setAsked(false);
  }, [shows]);
  if (!shows || asked) return null;
  return (
    <button
      className="rd-continue-chip"
      title="Continue, and it first checks whether its last step finished"
      onClick={() => {
        setAsked(true);
        void send(p.agent, INTERRUPTED_TEXT, { turnEndedAt: p.turnEndedAt }, "continue").then((how) => how === null && setAsked(false));
      }}
    >
      <span aria-hidden>▸</span> Continue
    </button>
  );
}

// reviewShared.ts wired to the app: the check before "done" where the thread
// runs. Its checkout's state, the checks and the reviewer are asked of the
// thread's machine (remoteRoute.ts sends a pc thread's there), and so is its
// record, which this copy claims before it checks and reads to show what
// another copy found: an app on any machine, or the thread's machine's server
// by itself (src/headless/leads.ts).
import { invoke } from "@tauri-apps/api/core";
import { isPreview } from "./client";
import { invokeOn } from "./hubs";
import { loadReviews, saveReview, setChecking, type CheckResult, type ReviewRecord } from "./review";
import { BEAT_MS, LEASE_MS, claimLive, claimTurn, keepClaim, parseShared, passTurn, settleClaim, turnMs, type SharedReview } from "./reviewShared";
import { getState } from "./store";

/** This run of this copy: opened again, it's another. */
const ME = crypto.randomUUID();
const HERE = "";

// ---- the commands (review.rs) ----

/** This copy's word on your settings, for a machine that has its own: whether
 *  the check is on, and the reviewer you set. */
const said = () => ({ on: getState().prefs.reviewOn === true, command: getState().prefs.reviewCommand ?? "" });

/** A checkout's git state, its card's checks run there, and one read-only
 *  reviewer call there, each on the thread's machine. The last two are
 *  refused unless the check is on or the thread is Careful (`careful`, from
 *  care.ts effectiveCare, which reads the cards Rust can't), and unless this
 *  copy has claimed the thread (claimReview). The preview has no checkout, so
 *  its state never changes, its checks pass and `previewReply` reviews. */
export function reviewState(path: string, agent: string): Promise<string> {
  if (isPreview()) return Promise.resolve(`preview|${path}`);
  return invoke("review_state", { path, agent });
}

export function runChecks(path: string, checks: string[], agent: string, careful: boolean): Promise<CheckResult[]> {
  if (isPreview()) return new Promise((r) => setTimeout(() => r(checks.map((command) => ({ command, code: 0, output: "ok" }))), 600));
  return invoke("run_checks", { path, checks, agent, careful, claim: ME, on: said().on });
}

export function runReviewer(path: string, prompt: string, agent: string, careful: boolean, previewReply: () => string): Promise<string> {
  if (isPreview()) return new Promise((r) => setTimeout(() => r(previewReply()), 900));
  return invoke("review_task", { path, prompt, agent, careful, claim: ME, ...said() });
}

// ---- the thread's record ----

/** Change a thread's record as it is now, or not at all. */
async function update(agent: string, f: (r: SharedReview, now: number) => SharedReview | null): Promise<{ record: SharedReview; now: number; changed: boolean }> {
  for (let tries = 0; tries < 10; tries++) {
    const { rev, now, record } = await invoke<{ rev: number; now: number; record: unknown }>("review_record_read", { agent });
    const was = parseShared(record);
    ahead.set(agent, now - Date.now());
    const next = f(was, now);
    if (!next) return { record: was, now, changed: false };
    if (await invoke<boolean>("review_record_write", { agent, rev, record: next })) return { record: next, now, changed: true };
  }
  throw new Error("the thread's review record keeps changing");
}

/** How far each thread's machine's clock is ahead of this one's, as last seen. */
const ahead = new Map<string, number>();
/** Now, by the clock of the thread's machine: its prompts and turns are timed by it. */
export const machineNow = (agent: string) => Date.now() + (ahead.get(agent) ?? 0);

/** Threads this copy is checking, and the timer that says so. */
const mine = new Map<string, ReturnType<typeof setInterval>>();
/** How many checks this copy has under way: a server switched off finishes them first. */
export const reviewsUnderWay = () => mine.size;
/** Threads another copy is checking, and until when (this clock) it counts as there. */
const others = new Map<string, number>();
/** Threads this copy wanted to check while another had them. */
const lost = new Set<string>();
let free: (agent: string) => void = () => {};
/** Called when a thread this copy wanted is no longer another's: looked at again. */
export const onReviewFree = (f: (agent: string) => void) => void (free = f);

const same = (a: ReviewRecord | undefined, b: ReviewRecord) => !!a && a.state === b.state && a.key === b.key && a.at === b.at && a.fails === b.fails && a.error === b.error && a.sent === b.sent;

/** A record as read: what another copy found is this copy's too, and its
 *  claim shows here as a check under way. */
function adopt(agent: string, r: SharedReview, now: number) {
  if (mine.has(agent)) return;
  if (r.rec && !same(loadReviews()[agent], r.rec)) saveReview(agent, r.rec);
  if (r.doing && r.doing.copy !== ME && claimLive(r, now)) {
    if (!others.has(agent)) setChecking(agent, true);
    others.set(agent, Date.now() + LEASE_MS - Math.abs(now - r.doing.at));
  } else letGo(agent);
}

function letGo(agent: string) {
  if (others.delete(agent)) setChecking(agent, false);
  if (lost.delete(agent)) free(agent);
}

/** Read a thread's record afresh; false when it can't be read just now. */
export async function readShared(agent: string): Promise<boolean> {
  if (isPreview()) return true;
  return update(agent, () => null).then(
    ({ record, now }) => (adopt(agent, record, now), true),
    () => false,
  );
}

/** Claim the thread for the turn that ended at `turn`, before any of its
 *  check runs. Null when that turn is settled, another copy is at it (it's
 *  looked at again once that one is done or gone), or it can't be noted.
 *  `unsent`: the copy before this one found a fail and went before telling
 *  the thread. */
export async function claimReview(agent: string, turn: number): Promise<{ unsent: boolean } | null> {
  if (isPreview()) return { unsent: false };
  const got = await update(agent, (r, now) => claimTurn(r, ME, turnMs(turn), now)).catch(() => null);
  if (!got) return null;
  if (!got.changed) {
    if (got.record.doing && got.record.doing.copy !== ME && claimLive(got.record, got.now)) lost.add(agent);
    adopt(agent, got.record, got.now);
    return null;
  }
  lost.delete(agent);
  if (others.delete(agent)) setChecking(agent, false);
  const beat = () => void update(agent, (r, now) => keepClaim(r, ME, now)).catch(() => {});
  mine.set(agent, setInterval(beat, BEAT_MS));
  return { unsent: got.record.unsent === true };
}

/** An app looked at the turn that ended at `turn` and found nothing to check. */
export async function passReview(agent: string, turn: number): Promise<void> {
  if (isPreview()) return;
  await update(agent, (r, now) => passTurn(r, turnMs(turn), now)).catch(() => {});
}

/** What this copy found, in the record for the others; false when the thread
 *  isn't this copy's any more, or its machine can't be told. `unsent`: a
 *  follow-up is about to go to the thread. */
export async function shareReview(agent: string, rec: ReviewRecord, unsent: boolean): Promise<boolean> {
  if (isPreview()) return true;
  return update(agent, (r) => (r.doing?.copy === ME ? { ...without(r), rec, ...(unsent ? { unsent: true as const } : {}) } : null)).then(
    (x) => x.changed,
    () => false,
  );
}

/** The follow-up went: nobody sends it again. */
export const toldReview = (agent: string): Promise<unknown> =>
  isPreview() ? Promise.resolve() : update(agent, (r) => (r.doing?.copy === ME && r.unsent ? without(r) : null)).catch(() => {});

const without = ({ unsent: _was, ...r }: SharedReview): SharedReview => r;

/** This copy is done with the thread. */
export async function settleReview(agent: string): Promise<void> {
  if (isPreview()) return;
  clearInterval(mine.get(agent));
  const got = await update(agent, (r) => settleClaim(r, ME)).catch(() => null);
  mine.delete(agent);
  // Taken over meanwhile: what that copy found is what counts. Not told: read it all again.
  if (got && !got.changed) adopt(agent, got.record, got.now);
  if (!got) whole.clear();
}

// ---- what the other copies found ----

/** How far each machine's records were read, and when all of them last
 *  were. Starts over with the app. */
const read = new Map<string, number>();
const whole = new Map<string, number>();
/** Asked for again from this far back: a record being written as the last
 *  look was taken isn't passed over. And all of them now and then, for a
 *  clock that was put back. */
const AGAIN_MS = 60_000;
const WHOLE_MS = 10 * 60_000;
/** Machines whose server is from before records, and when to ask again. */
const old = new Map<string, number>();
const TOO_OLD = /not available on the web yet/;
const OLD_MS = 10 * 60_000;

/** Take in what changed on each machine that's there, and let go of threads
 *  whose copy went quiet. */
export async function syncReviews(): Promise<void> {
  if (isPreview()) return;
  const s = getState();
  const machines = [...(s.loaded ? [HERE] : []), ...Object.keys(s.hubs).filter((m) => s.hubs[m].loaded && s.hubs[m].state === "connected")];
  await Promise.all(
    machines.map(async (m) => {
      if ((old.get(m) ?? 0) > Date.now()) return;
      try {
        const all = Date.now() - (whole.get(m) ?? 0) > WHOLE_MS;
        const since = all ? 0 : Math.max(0, (read.get(m) ?? 0) - AGAIN_MS);
        const got = await invokeOn<{ now: number; records: { agent: string; rev: number; record: unknown }[] }>(m || null, "review_records", { since });
        if (all) whole.set(m, Date.now());
        for (const x of got.records) {
          const now = getState();
          if (now.agents[x.agent] && (now.machineOf[x.agent] ?? HERE) === m) adopt(x.agent, parseShared(x.record), got.now);
          read.set(m, Math.max(read.get(m) ?? 0, x.rev));
        }
      } catch (e) {
        if (TOO_OLD.test(e instanceof Error ? e.message : String(e))) old.set(m, Date.now() + OLD_MS);
      }
    }),
  );
  for (const [agent, until] of others) if (until <= Date.now()) letGo(agent);
}

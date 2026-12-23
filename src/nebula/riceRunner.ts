// Suggest scores (riceSuggest.ts has the prompt and the reply's rules): one
// headless call to the agent CLI for the open ideas with no scores, as "Tag
// untagged" does (taggingRunner.ts), through the same `tagCommand` setting
// and a cheap model when it's unset (router.rs). One call at a time; what
// came of it shows in the notice line. Work in motion with no score goes in
// the same call (S112), its Effort what's left of your time.
import { useSyncExternalStore } from "react";
import { allCards } from "./cards";
import { runScorer } from "./client";
import { changeIdeas, changeThreadRice } from "./ideas";
import { localDay } from "./ideaList";
import { underListed } from "./ideaProject";
import { motionNow, motionThreads } from "./riceMotionState";
import { reachOf } from "./rice";
import {
  buildScorePrompt,
  MAX_IDEAS,
  mergeSuggested,
  mergeThreadSuggested,
  parseScoreReply,
  previewScoreReply,
  toSuggest,
  toSuggestMoving,
  type ScoreProject,
} from "./riceSuggest";
import { flash, getState, sortedProjects } from "./store";

let running = false;
const listeners = new Set<() => void>();
const set = (v: boolean) => {
  running = v;
  listeners.forEach((l) => l());
};

/** Whether a call is out, for the button's busy state. */
export function useSuggesting(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => running,
  );
}

/** Each project with its card's words and its Reach, and Unsorted. */
function projects(): ScoreProject[] {
  const s = getState();
  const cards = allCards();
  const reach = (repo: string | null) => reachOf({ project: repo }, s.prefs.projectReach).value;
  return [
    ...sortedProjects(s).map((p) => ({
      repo: p.repo_path,
      name: p.name,
      description: cards[p.id]?.description,
      taskKinds: cards[p.id]?.taskKinds,
      reach: reach(p.repo_path),
    })),
    { repo: null, name: "Unsorted", reach: reach(null) },
  ];
}

/** What a thread was first asked, for the prompt. */
function firstPrompt(id: string): string | null {
  const prompts = getState().agents[id]?.recent_prompts ?? [];
  return [...prompts].sort((a, b) => a.submitted_at - b.submitted_at)[0]?.text ?? null;
}

/** Suggest scores for the open unscored ideas and the unscored work in
 *  motion, of one project (a repo path or "unsorted") or all of them. */
export async function suggestScores(project?: string) {
  if (running) return;
  const s0 = getState();
  const inFocus = (p: string | null) => project === undefined || (project === "unsorted" ? p === null : p === project);
  const sent = toSuggest(underListed(s0, s0.prefs.ideas ?? []).filter((i) => inFocus(i.project)));
  const moving = toSuggestMoving(
    motionNow(s0, localDay())
      .items.filter((m) => inFocus(m.project))
      .map((m) => ({ id: m.key, text: m.text, project: m.project, prompt: firstPrompt(m.thread.id), deadline: m.idea?.deadline, score: m.score })),
    MAX_IDEAS - sent.length,
  );
  const total = sent.length + moving.length;
  if (!total) return flash("Everything open or in motion here has scores");
  set(true);
  try {
    const ids = [...sent.map((i) => i.id), ...moving.map((m) => m.id)];
    const reply = await runScorer(buildScorePrompt(projects(), sent, moving), () => previewScoreReply(ids.map((id) => ({ id }))));
    const r = parseScoreReply(reply, ids);
    if (!r.ok) return flash(`Couldn't suggest scores: ${r.error}`, 6000);
    const n = Object.keys(r.scores).length;
    if (!n) return flash("The reply had no scores for these", 6000);
    const reach = () => getState().prefs.projectReach;
    const movingIdeas = new Set(moving.map((m) => m.id).filter((id) => !id.startsWith("t:")));
    await changeIdeas((ideas) => mergeSuggested(underListed(getState(), ideas), r.scores, reach(), movingIdeas));
    if (moving.some((m) => m.id.startsWith("t:"))) {
      const projectOf = new Map(motionThreads(getState()).map((t) => [t.id, t.project]));
      await changeThreadRice((rec) => mergeThreadSuggested(rec, r.scores, (id) => projectOf.get(id), reach()));
    }
    flash(`Suggested scores for ${n} of ${total}. Accept them, or change any.`);
  } catch (e) {
    flash(`Couldn't suggest scores: ${e instanceof Error ? e.message : String(e)}`, 6000);
  } finally {
    set(false);
  }
}

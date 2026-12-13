// Suggest scores (riceSuggest.ts has the prompt and the reply's rules): one
// headless call to the agent CLI for the open ideas with no scores, as "Tag
// untagged" does (taggingRunner.ts), through the same `tagCommand` setting
// and a cheap model when it's unset (router.rs). One call at a time; what
// came of it shows in the notice line.
import { useSyncExternalStore } from "react";
import { allCards } from "./cards";
import { runScorer } from "./client";
import { changeIdeas } from "./ideas";
import { reachOf } from "./rice";
import { buildScorePrompt, mergeSuggested, parseScoreReply, previewScoreReply, toSuggest, type ScoreProject } from "./riceSuggest";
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

/** Suggest scores for the open unscored ideas, of one project (a repo path
 *  or "unsorted") or all of them. */
export async function suggestScores(project?: string) {
  if (running) return;
  const all = getState().prefs.ideas ?? [];
  const mine = project === undefined ? all : all.filter((i) => (project === "unsorted" ? i.project === null : i.project === project));
  const sent = toSuggest(mine);
  if (!sent.length) return flash("Every open idea here has scores");
  set(true);
  try {
    const reply = await runScorer(buildScorePrompt(projects(), sent), () => previewScoreReply(sent));
    const r = parseScoreReply(reply, sent.map((i) => i.id));
    if (!r.ok) return flash(`Couldn't suggest scores: ${r.error}`, 6000);
    const n = Object.keys(r.scores).length;
    if (!n) return flash("The reply had no scores for these ideas", 6000);
    await changeIdeas((ideas) => mergeSuggested(ideas, r.scores, getState().prefs.projectReach));
    flash(`Suggested scores for ${n} of ${sent.length} idea${sent.length === 1 ? "" : "s"}. Accept them, or change any.`);
  } catch (e) {
    flash(`Couldn't suggest scores: ${e instanceof Error ? e.message : String(e)}`, 6000);
  } finally {
    set(false);
  }
}

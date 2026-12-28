// A thread's state as a short coloured word (statusShape.ts stateWord), the
// way its row's second line starts, and the small dot at the row's right
// edge that says it has a turn you haven't read. Kept apart: a thread can be
// Done and unread, or Needs you and read.
import { useAppState } from "../nebula/store";
import { statusReason } from "../nebula/status";
import { STANDING_WORD } from "../nebula/standing";
import { standingNow, useStandings } from "../nebula/standingNow";
import { stateWord } from "../nebula/statusShape";
import { useVerdict } from "../nebula/verdicts";
import type { Agent } from "../nebula/types";
import "../stateWord.css";

export function useStateWord(agent: Agent) {
  const pr = useAppState().prs[agent.worktree_id];
  const safe = useVerdict(agent)?.tone === "done";
  useStandings();
  return stateWord(agent, { reason: statusReason(agent), pr: pr?.kind === "found" ? pr.pr.state : null, safe, standing: standingNow(agent) });
}

export function StateWord({ agent }: { agent: Agent }) {
  const { kind, text } = useStateWord(agent);
  return <span className={`state-word is-${kind}`}>{text}</span>;
}

/** The word on a row that's listed because it asks you something. */
export function AskWord({ agent }: { agent: Agent }) {
  useStandings();
  const kind = standingNow(agent) ?? "needs";
  return <span className={`state-word is-${kind}`}>{STANDING_WORD[kind]}</span>;
}

export function UnreadDot({ agent }: { agent: Agent }) {
  if (!agent.unseen || agent.archived) return null;
  return <span className="unread-dot" role="img" title="A turn you haven't read" aria-label="Unread" />;
}

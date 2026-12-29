// The Inbox page of the list column (the rail's Inbox): one feed, waiting
// first and then newest first, of what's waiting on you, what finished while
// you were away and what's flagged to follow up (inboxFeed.ts), under small
// day headings. A row opens its thread; on hover it offers what the old cards
// did: Answer, tick off, Archive. The row's layout, in two lines: its face,
// name and its time, then where it lives (its project, and its branch when
// that isn't its main checkout's) and what it asks or its turn did, as marks.
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.): src/renderer/src/components/activity/inbox/ActivityInboxRow.tsx
import { treeName } from "../nebula/copies";
import { memo, useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { dismissAway, useAwaySince } from "../nebula/away";
import { archiveItem } from "../nebula/itemActions";
import { answersAgent } from "../nebula/given";
import { itemOf, reviewsIn, useItemFacts, type Item } from "../nebula/itemsNow";
import { ItemLine, ReviewOpen, speaksUp } from "./StageLine";
import { awayAgents, feedGroups, feedItems, feedTime, inboxFeed, type FeedGroupKey, type FeedKind } from "../nebula/inboxFeed";
import { activeClick, isActive, isAutoFollowUp, isFollowUp, followUpAgents, threadRowKey, toggleFlag } from "../nebula/organize";
import { useLitThread } from "../nebula/litThread";
import { isReminder, onReminders, remindersVersion } from "../nebula/reminders";
import { threadLabel, useStandings } from "../nebula/standingNow";
import { lastPrompt, relativeTime, statusLine } from "../nebula/status";
import { getState, projectOfWorktree, setState, threadAgents, useAppState } from "../nebula/store";
import { replyAsks } from "../nebula/inboxAnswers";
import type { Waiting } from "../nebula/waiting";
import { turnMarks } from "../nebula/turnMarks";
import type { Priority } from "../nebula/priority";
import type { Agent, Project } from "../nebula/types";
import { CheckGlyph, FlagGlyph, PriorityMark } from "./Organize";
import { useActiveRows } from "./ActiveGroup";
import { AgentIcon } from "./AgentIcon";
import { QuickAnswer } from "./QuickAnswer";
import { ProjectIcon } from "./ProjectIcon";
import type { OpenMenu } from "./SessionRow";
import { AgentDot } from "./StatusDot";
import { selectAgent } from "./selectAgent";
import { useTurn } from "./TurnStrip";
import { TurnMarks } from "./TurnMarks";
import { Empty, newTask, Pending, ToneMark, useLoadPhase } from "./Marks";
import { usePipelineFailures } from "../nebula/pipelineFailuresLoad";
import { PipelineFailures } from "./PipelineFailureRow";
import { LeadAskItem } from "./LeadAsksRow";
import { Group } from "./Group";
import { InboxAside } from "./InboxAside";
import { useAskingYou, type AskingYou } from "./useAskingYou";

/** The feed's rows, one per piece of work (S161), without what went to
 *  another agent (S194). */
function useInboxFeed({ threads, off }: AskingYou) {
  const state = useAppState();
  const since = useAwaySince();
  return useMemo(
    () => {
      const putOff = new Set(off.map((w) => w.agent.id));
      const away = awayAgents(threadAgents(state), since).filter((a) => !answersAgent(state, a) && !putOff.has(a.id));
      const flagged = followUpAgents(state).filter(({ agent }) => !answersAgent(state, agent));
      return feedItems(inboxFeed(threads, away, flagged), (a) => itemOf(state, a).key);
    },
    [state, since, threads, off],
  );
}

/** Rows under Asking you before "Show N more". */
const ASKING = 8;

const asksOf = (w: Waiting | undefined) => (w ? replyAsks(w) : null);

const KIND: Record<FeedKind, string> = { waiting: "Waiting", finished: "Finished", followup: "Follow up" };
const GROUP: Record<FeedGroupKey, string> = {
  waiting: "Asking you",
  today: "Today",
  yesterday: "Yesterday",
  week: "Earlier this week",
  earlier: "Earlier",
};

/** The locale's first day of the week, 0 Sunday to 6 Saturday; Monday where
 *  the browser can't say. */
const WEEK_START = (() => {
  try {
    const loc = new Intl.Locale(navigator.language) as Intl.Locale & { weekInfo?: { firstDay: number }; getWeekInfo?: () => { firstDay: number } };
    const first = (loc.getWeekInfo?.() ?? loc.weekInfo)?.firstDay;
    return typeof first === "number" ? first % 7 : 1;
  } catch {
    return 1;
  }
})();

/** The time, moved on once a minute. */
function useMinute(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

/** What a row shows that it reads from the store, worked out once by the
 *  list so a row only draws again when its own part changes. */
type RowView = {
  project: Project | undefined;
  /** Its branch, when it isn't the one its project's main checkout is on. */
  branch: string | null;
  root: string;
  selected: boolean;
  flagged: boolean;
  /** Flagged by you, not by the app when a turn ended unseen. */
  yourFlag: boolean;
  /** Flagged by a reminder that came due (S120). */
  reminder: boolean;
  priority: Priority | undefined;
  /** The thread in it marked active, if one is. */
  active: Agent | undefined;
  /** The piece of work it's a row for. */
  item: Item;
  /** Its second line, where the work stands or what in it needs you; null
   *  for a thread on its own with neither to tell. */
  staged: boolean;
  /** The question its last reply left open, when that's why it's listed. */
  asks: string | null;
};

export function InboxFeed({ onMenu }: { onMenu: OpenMenu }) {
  // Kept the same between draws, so a memoized row isn't drawn again for it.
  const menu = useRef(onMenu);
  useEffect(() => {
    menu.current = onMenu;
  });
  const openMenu = useCallback((e: React.MouseEvent, lead: Agent) => menu.current(e, { Agent: lead }), []);
  const you = useAskingYou();
  const all = useInboxFeed(you);
  useItemFacts();
  // Failing n8n pipelines (S146), as their own group above the threads.
  const pipes = usePipelineFailures();
  // Leads with questions for you (S149), above everything.
  const askingAll = you.leads;
  // What's in the Active group over this list isn't listed again.
  const active = useActiveRows();
  const { rows, asking } = useMemo(() => {
    const inGroup = new Set(active.map((r) => r.item?.key ?? r.id));
    const state = getState();
    return { rows: all.filter((r) => !inGroup.has(itemOf(state, r.agent).key)), asking: askingAll.filter((a) => !inGroup.has(a.lead.agentId)) };
  }, [active, all, askingAll]);
  const total = rows.length + pipes.rows.length + asking.length;
  const elsewhere = all.length + askingAll.length > rows.length + asking.length;
  const state = useAppState();
  const lit = useLitThread();
  const uid = useId();
  useSyncExternalStore(onReminders, remindersVersion);
  // The clock the rows' ages count from, a minute at a time, so a memoized
  // row still moves on from "4m".
  const now = useMinute();
  // Waiting rows opened to answer from here, by agent id.
  const [answering, setAnswering] = useState<Set<string>>(() => new Set());
  const toggleAnswer = useCallback(
    (id: string) =>
      setAnswering((open) => {
        const next = new Set(open);
        if (!next.delete(id)) next.add(id);
        return next;
      }),
    [],
  );
  // Answered, or moved on by itself: its panel doesn't open again next time.
  useEffect(() => {
    const waits = new Set(rows.filter((r) => r.agent.status === "needs_feedback").map((r) => r.agent.id));
    setAnswering((open) => ([...open].every((id) => waits.has(id)) ? open : new Set([...open].filter((id) => waits.has(id)))));
  }, [rows]);
  const mainBranch = useMemo(() => {
    const out: Record<string, string> = {};
    for (const w of Object.values(state.worktrees)) if (w.is_main) out[w.project_id] = w.branch;
    return out;
  }, [state.worktrees]);
  const view = (agent: Agent): RowView => {
    const item = itemOf(state, agent);
    const wt = state.worktrees[item.group.worktree] ?? state.worktrees[agent.worktree_id];
    const flagged = isFollowUp(state, agent.id);
    return {
      project: projectOfWorktree(state, agent.worktree_id),
      branch: wt && wt.branch !== mainBranch[wt.project_id] ? treeName(wt) : null,
      root: wt?.path ?? "",
      selected: item.threads.some((t) => t.id === lit),
      item,
      staged: speaksUp(state, item),
      asks: agent.status === "needs_feedback" ? null : asksOf(you.asks.get(agent.id)),
      flagged,
      yourFlag: flagged && !isAutoFollowUp(state, agent.id),
      reminder: isReminder(agent.id, state.prefs.followUps?.[agent.id]),
      priority: state.prefs.taskPriorities?.[agent.id],
      active: item.threads.find((t) => isActive(state, t)),
    };
  };
  const item = (r: (typeof rows)[number], group: FeedGroupKey) => (
    <FeedItem
      key={r.agent.id}
      rest={r.rest.length}
      agent={r.agent}
      kind={r.kind}
      at={r.at}
      group={group}
      now={now}
      {...view(r.agent)}
      answering={r.kind === "waiting" && answering.has(r.agent.id)}
      onAnswer={toggleAnswer}
      onMenu={openMenu}
    />
  );
  const groups = feedGroups(rows, now, WEEK_START);
  const waiting = groups.find((g) => g.key === "waiting")?.rows ?? [];
  const away = all.some((r) => r.kind === "finished");
  const load = useLoadPhase(!state.loaded);
  // Beside Decisions, the row of the card you're on stays in sight.
  const feed = useRef<HTMLElement>(null);
  const cards = state.view === "inbox";
  useEffect(() => {
    if (cards && lit) feed.current?.querySelector(".feed-row.is-selected")?.scrollIntoView({ block: "nearest" });
  }, [cards, lit]);
  return (
    <section ref={feed} className={`feed${load.fresh ? " is-loaded" : ""}`} aria-label="Inbox" aria-busy={load.phase !== "content" || undefined}>
      <header className="feed-head">
        <h2 title="Everything asking you something, finished while you were away, or flagged to follow up, in every project, and pipelines that failed. What asks comes first, then the newest.">
          Inbox <span className="projects-count">{total} {total === 1 ? "item" : "items"}</span>
        </h2>
        {away && (
          <button className="link-btn feed-clear" onClick={dismissAway} title="Take what finished while you were away out of the Inbox. Those flagged to follow up stay.">
            Clear finished
          </button>
        )}
      </header>
      {load.phase !== "content" ? (
        <Pending phase={load.phase} rows={4} />
      ) : total === 0 ? (
        <Empty
          icon="inbox"
          mark={state.loaded ? "good" : "none"}
          line={!state.loaded ? "Loading…" : elsewhere ? "Nothing else needs you: the rest is under Active." : "Nothing needs you. Threads waiting on you, finished or flagged to follow up land here."}
          action={state.loaded ? { label: "New task", keys: "⌘N", run: newTask } : undefined}
        />
      ) : (
        <>
          {asking.length + waiting.length > 0 && (
            <section className="feed-group is-waiting" aria-labelledby={`${uid}-asking`}>
              <h3 className="feed-day">
                <span id={`${uid}-asking`}>{GROUP.waiting}</span>
                <span className="feed-day-count">{asking.length + waiting.length}</span>
                {you.cards > 0 && !cards && (
                  <button type="button" className="link-btn feed-one-by-one" onClick={() => setState({ view: "inbox" })} title="Answer them one card at a time, with their options (⌥⌘J). Those marked active are among them.">
                    {you.cards === asking.length + waiting.length ? "Answer one by one" : `Answer all ${you.cards} one by one`}
                  </button>
                )}
              </h3>
              <ul className="feed-list">
                {asking.map((row) => (
                  <LeadAskItem key={row.lead.agentId} row={row} now={now} selected={lit === row.lead.agentId} />
                ))}
                <Group id="inbox.asking" items={waiting} limit={ASKING} reveal={state.view === "inbox" ? waiting.findIndex((r) => itemOf(state, r.agent).threads.some((t) => t.id === lit)) : undefined} inList>
                  {(rows) => rows.map((r) => item(r, "waiting"))}
                </Group>
              </ul>
            </section>
          )}
          <PipelineFailures rows={pipes.rows} base={pipes.base} now={now} />
          {groups.filter((g) => g.key !== "waiting").map((g) => (
            <section key={g.key} className={`feed-group is-${g.key}`} aria-labelledby={`${uid}-${g.key}`}>
              <h3 className="feed-day" id={`${uid}-${g.key}`}>
                {GROUP[g.key]}
              </h3>
              <ul className="feed-list">
                {g.rows.map((r) => item(r, g.key))}
              </ul>
            </section>
          ))}
        </>
      )}
      {load.phase === "content" && <InboxAside off={you.off} />}
    </section>
  );
}

const FeedItem = memo(function FeedItem({
  agent,
  kind,
  at,
  group,
  now,
  project,
  branch,
  root,
  selected,
  flagged,
  yourFlag,
  reminder,
  priority,
  active,
  answering,
  onAnswer,
  onMenu,
  item,
  staged,
  asks,
  rest,
}: RowView & {
  /** The thread in it that waits, finished or is flagged. */
  agent: Agent;
  /** How many more of its threads want something. */
  rest: number;
  kind: FeedKind;
  at: number;
  group: FeedGroupKey;
  /** The minute the ages count from (InboxFeed's clock). */
  now: number;
  answering: boolean;
  onAnswer: (id: string) => void;
  /** Right-click: the thread's menu (RowMenu.tsx). */
  onMenu: (e: React.MouseEvent, lead: Agent) => void;
}) {
  useStandings();
  const failed = agent.status === "terminated";
  const prompt = kind === "waiting" && agent.status === "needs_feedback";
  const label = failed && kind !== "waiting" ? "Stopped" : reminder && kind === "followup" ? "Reminder" : KIND[kind];
  // The edge only where a row went wrong: in the waiting group its heading
  // and the plate's mark already say it waits on you.
  const edge = failed ? " has-edge is-failed" : "";
  const { lead } = item;
  const review = reviewsIn(item, agent) && lead !== agent;
  // Waiting, it opens what waits; else the work, at whatever in it asks.
  const open = kind === "waiting" ? agent : item.opens;
  const when = new Date(at).toLocaleString();
  /** What the thread itself has to say. */
  const own = failed ? (
    <span className="feed-text is-bad">
      <ToneMark tone="bad" />
      Stopped
    </span>
  ) : (
    <DidMarks agent={agent} root={root} />
  );
  return (
    <li className={`feed-item has-review is-${kind}${edge}${answering ? " is-answering" : ""}`}>
      <button
        className={`feed-row${selected ? " is-selected" : ""}${agent.unseen ? " is-unseen" : ""}${active ? " is-active-thread" : ""}`}
        data-agent={lead.id}
        aria-current={selected ? "true" : undefined}
        onClick={(e) => activeClick(e, active ?? lead) || selectAgent(open)}
        onContextMenu={(e) => onMenu(e, lead)}
        // A mark on one of its other threads is cleared from here, as in its menu.
        onKeyDown={(e) => void threadRowKey(e, e.key === "a" ? (active ?? lead) : e.key === "f" && flagged ? agent : lead)}
        aria-keyshortcuts={lead.archived ? "F" : "F A P"}
      >
        <AgentDot agent={agent} label={threadLabel(agent)} plate={<AgentIcon agent={lead} size={18} />} />
        <span className="feed-main">
          <span className="feed-top">
            <span className="feed-name">
              <PriorityMark priority={priority} />
              {lead.name}
            </span>
            {reminder && kind === "followup" ? (
              <span className="feed-kind is-reminder" title={`You asked to be reminded, ${new Date(at).toLocaleString()}`}>
                Reminder
              </span>
            ) : (
              yourFlag && (
                <span className="feed-kind is-followup" title="Flagged to follow up">
                  <FlagGlyph />
                </span>
              )
            )}
            {!(reminder && kind === "followup") && <span className="sr-only">, {label}</span>}
            {/* Under a day's heading, the time of day, weekday or date rather
                than an age that could read as another day. */}
            <span className="feed-age" title={kind === "followup" ? `Flagged ${when}` : when}>
              {feedTime(group, at, (t) => relativeTime(t, now))}
            </span>
          </span>
          {/* Waiting: the question alone, where it lives on hover. */}
          <span className="feed-sub" title={kind === "waiting" ? [project?.name, branch].filter(Boolean).join(" · ") : undefined}>
            {kind !== "waiting" && <Where project={project} branch={staged ? null : branch} />}
            {kind === "waiting" ? (
              <span className="feed-text">
                {review && "Its review: "}
                {asks ?? statusLine(agent) ?? (review ? null : lastPrompt(agent)) ?? "Waiting on your reply"}
                {rest > 0 && ` (and ${rest} more in it)`}
              </span>
            ) : agent.archived ? (
              <span className="feed-text is-quiet">Archived</span>
            ) : staged ? (
              <ItemLine item={item} plain={own} />
            ) : (
              own
            )}
          </span>
        </span>
        {kind === "waiting" && project && <span className="sr-only">, in {[project.name, branch].filter(Boolean).join(", ")}</span>}
        {agent.unseen && <span className="sr-only">, unread</span>}
        {active && <span className="sr-only">, marked active</span>}
      </button>
      {kind !== "waiting" && <ReviewOpen item={item} />}
      <span className="feed-actions">
        {prompt && (
          <button
            className={`feed-act${answering ? " is-on" : ""}`}
            onClick={() => onAnswer(agent.id)}
            aria-expanded={answering}
            aria-label={`${answering ? "Hide" : "Answer"} ${lead.name} here`}
            title={answering ? "Hide" : "Answer without opening it"}
          >
            {answering ? "Hide" : "Answer"}
          </button>
        )}
        {flagged && kind !== "waiting" && (
          <button className="feed-act is-icon" onClick={() => void toggleFlag(agent)} aria-label={`Clear the flag on ${lead.name}`} title="Done: clear the flag">
            <CheckGlyph />
          </button>
        )}
        {!prompt && !agent.archived && (
          <button className="feed-act" onClick={() => void archiveItem(lead)} aria-label={`Archive ${lead.name}`} title="Archive it; Undo brings it back">
            Archive
          </button>
        )}
      </span>
      {answering && <QuickAnswer agent={agent} onOpen={() => selectAgent(agent)} />}
    </li>
  );
});

/** Where a row lives: its project's icon and name, small, and its branch as
 *  a chip when it isn't the one the project's main checkout is on. */
function Where({ project, branch }: { project: Project | undefined; branch: string | null }) {
  return (
    <span className="feed-where">
      {project && <ProjectIcon project={project} size={12} />}
      {project && <span className="feed-where-name">{project.name}</span>}
      {branch && (
        <span className="feed-branch" title={branch}>
          {branch}
        </span>
      )}
    </span>
  );
}

/** What its last turn did, as marks, or your last prompt to it. */
function DidMarks({ agent, root }: { agent: Agent; root: string }) {
  const turn = useTurn(agent);
  const marks = useMemo(() => (turn ? turnMarks(turn, root) : []), [turn, root]);
  if (marks.length) return <TurnMarks marks={marks} />;
  return <span className="feed-text is-quiet">{lastPrompt(agent) || "Finished"}</span>;
}

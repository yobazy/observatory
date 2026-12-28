// The desk beside the top lead's and the assistant's chat, as a project's
// lead has one: what's true now, straight from the app and not from what was
// said. For the top lead, each project's lead and what it's on, and what was
// handed to them; for the assistant, what waits on you anywhere and the tasks
// it started. Beside the chat, or in a narrow window a line over it that opens.
import { useMemo } from "react";
import { useWaiting } from "../nebula/decisions";
import { itemsIn } from "../nebula/itemsNow";
import { openLeadChat, useLeadReply, useLeads } from "../nebula/leadCalls";
import { plainLine, type LeadEntry } from "../nebula/leadChat";
import { useDeskRecords } from "../nebula/leadDeskStore";
import { taskStep } from "../nebula/projectChat";
import { notHere } from "../nebula/reach";
import { startedHere } from "../nebula/startedHere";
import { relativeTime } from "../nebula/status";
import { openSettings, setState, threadAgents, useAppState } from "../nebula/store";
import { handedOver, type Handed } from "../nebula/talkRows";
import type { Entry } from "../nebula/transcript";
import type { Agent } from "../nebula/types";
import type { Waiting } from "../nebula/waiting";
import { asOne } from "../nebula/workItems";
import { AgentIcon } from "./AgentIcon";
import { openThread } from "./ChatLines";
import { Group } from "./Group";
import { LeadAvatar } from "./LeadAvatar";
import { useLeadsAsking, type LeadAsking } from "./LeadAsksRow";
import { selectAgent } from "./selectAgent";
import { AgentDot } from "./StatusDot";
import { TalkPane } from "./TalkParts";
import "./leadDesk.css";
import "./talkSide.css";

type Tone = "wait" | "bad" | "run" | "";
const NO_ENTRIES: readonly Entry[] = [];
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** What a thread asks, by its first question: its choices are in Decisions. */
function asksOf({ prompt, card }: Waiting): string {
  if (prompt) return "A prompt in its terminal";
  const asks = card?.asks.filter((a) => !a.superseded) ?? [];
  if (!asks.length) return plainLine(card?.asksNote.split("\n")[0] ?? "");
  return `${plainLine(asks[0].text)}${asks.length > 1 ? ` and ${asks.length - 1} more` : ""}`;
}

export function TalkSide({ lead, entries = NO_ENTRIES }: { lead: LeadEntry; entries?: readonly Entry[] }) {
  const state = useAppState();
  const { agents, projects, worktrees, machineOf } = state;
  const assistant = !!lead.assistant;
  const all = useLeads();
  const leads = useMemo(() => all.filter((l) => l.projectId !== null), [all]);
  const asking = useLeadsAsking();
  const waiting = useWaiting();
  // The leads among them have their own list.
  const threads = useMemo(() => (waiting ?? []).filter((w) => !w.lead), [waiting]);
  const working = useMemo(
    () => itemsIn(state, threadAgents(state).filter((a) => !a.archived && a.status === "running")).map(asOne),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [agents, worktrees, projects, machineOf, state.prs, state.prefs, waiting],
  );
  const handed = useMemo(() => (assistant ? [] : handedOver(entries, state.minute * 60_000 || Date.now())), [assistant, entries, state.minute]);
  const started = useMemo(
    () => (assistant ? startedHere({ agents, projects, worktrees, machineOf, prs: state.prs }, lead.machine, entries).reverse() : []),
    [assistant, entries, lead.machine, agents, projects, worktrees, machineOf, state.prs],
  );
  // One it started is under its tasks already.
  const others = useMemo(() => working.filter((a) => !started.some((x) => x.agent?.id === a.id)), [working, started]);
  // What waits on you is one list, the leads' questions first.
  const needs = useMemo<(LeadAsking | Waiting)[]>(() => [...asking, ...threads], [asking, threads]);
  const busy = (l: LeadEntry) => agents[l.agentId]?.status === "running";
  const quiet = assistant ? [] : leads.filter((l) => !asking.some((x) => x.lead.agentId === l.agentId));
  const resting = quiet.filter((l) => !busy(l));
  const underWay = started.filter((x) => taskStep(x.task).tone === "running");
  const past = started.filter((x) => !underWay.includes(x));
  const atWork = [...underWay, ...quiet.filter(busy), ...others];

  const facts = [
    asking.length ? count(asking.length, "lead asks you", "leads ask you") : "",
    threads.length ? count(threads.length, "thread waits on you", "threads wait on you") : "",
    working.length ? `${working.length} working` : "",
  ].filter(Boolean);
  const projectOf = (a: Agent) => projects[worktrees[a.worktree_id]?.project_id ?? ""]?.name ?? "";
  const where = (a: Agent) => [projectOf(a), machineOf[a.id]].filter(Boolean).join(" · ");
  const threadRow = (a: Agent, sub: string) => (
    <button key={a.id} type="button" className="desk-row" data-lane={`t:${a.id}`} onClick={() => selectAgent(a)} title={`Open ${a.name}`}>
      <AgentDot agent={a} plate={<AgentIcon agent={a} size={20} />} />
      <span className="desk-row-name">{a.name}</span>
      <span className="desk-row-age">{relativeTime(a.status_changed_at)}</span>
      <span className="desk-row-sub">{sub}</span>
    </button>
  );

  const startedRow = ({ task, agent, projectName }: (typeof started)[number]) => {
    const { text, tone } = taskStep(task);
    return (
      <button key={task.taskId} type="button" className="desk-row" data-lane={task.agentId ? `t:${task.agentId}` : `s:${task.taskId}`} disabled={!task.agentId} onClick={() => task.agentId && openThread(task.agentId)}>
        {agent ? <AgentDot agent={agent} plate={<AgentIcon agent={agent} size={20} />} /> : <span className="desk-row-gap" aria-hidden />}
        <span className="desk-row-name">{agent?.name ?? task.branch.split(" · ")[0]}</span>
        <span className="desk-row-age">{relativeTime(task.at)}</span>
        <span className="desk-row-sub">
          <span className={`tone-${tone}`}>{text}</span> · {projectName}
        </span>
      </button>
    );
  };

  return (
    <TalkPane label={assistant ? "What's going on everywhere" : "Your projects' leads"} facts={facts.join(" · ")}>
        {needs.length > 0 && (
          <>
            <Group id="talk.needsyou" title="Needs you" items={needs} limit={6} className="desk-lane is-needs">
              {(shown) => shown.map((x) => ("lead" in x && !("agent" in x) ? <LeadRow key={x.lead.agentId} lead={x.lead} asks={x.names} /> : threadRow((x as Waiting).agent, [asksOf(x as Waiting), where((x as Waiting).agent)].filter(Boolean).join(" · "))))}
            </Group>
            {threads.length > 0 && (
              <button type="button" className="link-btn talk-side-all" data-lane="all" onClick={() => setState({ view: "inbox" })}>
                Answer them in Decisions
              </button>
            )}
          </>
        )}
        {atWork.length > 0 && (
          <Group id="talk.working" title="Working" items={atWork} limit={6} className="desk-lane">
            {(shown) => shown.map((x) => ("agentId" in x ? <LeadRow key={x.agentId} lead={x} /> : "task" in x ? startedRow(x) : threadRow(x, where(x))))}
          </Group>
        )}
        {assistant && !needs.length && !atWork.length && waiting && <p className="desk-none" data-lane="none">Nothing waits on you, and nothing is running.</p>}
        {!assistant && !leads.length && (
          <p className="desk-none" data-lane="nolead">
            No project has a lead yet, so there's nobody to pass work to.{" "}
            <button type="button" className="link-btn" onClick={() => openSettings({ tab: "Leads" })}>
              Leads settings
            </button>
          </p>
        )}
        {handed.length > 0 && (
          <Group id="talk.handedover" title="Handed over" items={handed} limit={4} folded={!handed.some((h) => h.went === false)} className="desk-lane is-line">
            {(shown) => shown.map((h) => <HandedRow key={h.key} handed={h} lead={leads.find((l) => l.name.toLowerCase() === h.project.toLowerCase())} />)}
          </Group>
        )}
        {past.length > 0 && (
          <Group id="talk.startedtasks" title="Tasks it started" items={past} limit={4} folded={!past.some((x) => taskStep(x.task).tone === "bad")} className="desk-lane is-line">
            {(shown) => shown.map(startedRow)}
          </Group>
        )}
        {resting.length > 0 && (
          <Group id="talk.otherleads" title={resting.length === leads.length ? "Leads" : "Other leads"} items={resting} limit={8} folded={needs.length + atWork.length > 0} className="desk-lane is-line">
            {(shown) => shown.map((l) => <LeadRow key={l.agentId} lead={l} />)}
          </Group>
        )}
    </TalkPane>
  );
}

/** A project's lead: what it asks you, else its own line on where things
 *  stand. Opens its desk. */
function LeadRow({ lead, asks }: { lead: LeadEntry; asks?: string[] }) {
  const { agents, hubs } = useAppState();
  const agent = agents[lead.agentId];
  const now = useDeskRecords()[lead.agentId]?.desk.now;
  const link = hubs[lead.machine ?? ""]?.state;
  const says: { text: string; tone: Tone; asks?: boolean } =
    lead.machine && link !== "connected"
      ? { text: notHere(lead.where ?? lead.machine, link && { state: link }), tone: "" }
      : agent?.status === "terminated"
        ? { text: "Stopped", tone: "bad" }
        : agent?.status === "needs_feedback"
          ? { text: "Waiting on a prompt in its terminal", tone: "wait" }
          : asks?.length
            ? { asks: true, text: asks.join(", "), tone: "wait" }
            : now
              ? { text: plainLine(now.text), tone: "" }
              : agent?.status === "running"
                ? { text: "Working", tone: "run" }
                : { text: "Asleep until needed", tone: "" };
  return (
    <button type="button" className="desk-row" data-lane={`l:${lead.agentId}`} onClick={() => openLeadChat(lead.agentId)} title={`Open ${lead.title}'s desk`}>
      <LeadAvatar pet={lead.pet} size={24} status={says.tone === "wait" ? "calling" : agent?.status === "running" ? "working" : "idle"} />
      <span className="desk-row-name">
        {lead.name}
        {lead.where && <span className="talk-side-where"> {lead.where}</span>}
      </span>
      <span className="desk-row-age">{agent ? relativeTime(agent.status_changed_at) : ""}</span>
      <span className={`desk-row-sub${says.tone && !says.asks ? ` tone-${says.tone}` : ""}`}>
        {says.text}
      </span>
    </button>
  );
}

/** Work passed to a project's lead, and whether that lead has said anything
 *  since: a pass that went isn't one that was started. */
function HandedRow({ handed, lead }: { handed: Handed; lead: LeadEntry | undefined }) {
  const reply = useLeadReply(lead?.agentId ?? "");
  const status = useAppState().agents[lead?.agentId ?? ""]?.status;
  const [text, tone]: [string, Tone] =
    handed.went === false
      ? [`Didn't go: ${handed.why}`, "bad"]
      : !lead
        ? ["Its lead isn't running", "wait"]
        : reply && reply.at > handed.at
          ? ["Its lead has replied since", ""]
          : status === "running"
            ? ["Its lead is working", "run"]
            : ["No word back yet", "wait"];
  return (
    <button type="button" className="desk-row talk-handed" data-lane={`h:${handed.key}`} disabled={!lead} onClick={() => lead && openLeadChat(lead.agentId)} title={handed.brief}>
      <span className="desk-row-name">{handed.project}</span>
      <span className="desk-row-age">{relativeTime(handed.at * 1000)}</span>
      <span className="desk-row-sub">{plainLine(handed.brief)}</span>
      <span className={`desk-row-sub${tone && ` tone-${tone}`}`}>{text}</span>
    </button>
  );
}

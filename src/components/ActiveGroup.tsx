// What you're working on now: the threads, chats and leads you marked active,
// and the workspaces whose plan is under way (S207), each as one row,
// over the Inbox and Threads alike. It stands above the list's scroller, so
// switching between the two or scrolling one leaves it where it is, and a row
// keeps its place while its state changes. The Inbox lists the rest, and at
// its foot are the other threads of the project you're in (MoreInProject.tsx).
import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { activeOrder, allMarks, byWorkspace, moveMark } from "../nebula/activeGroup";
import { isChats } from "../nebula/chats";
import { itemsHolding, useItemFacts, type Item } from "../nebula/itemsNow";
import { useAssistantLead, useLeads } from "../nebula/leadCalls";
import type { LeadEntry } from "../nebula/leadChat";
import { useLitThread } from "../nebula/litThread";
import { openThread } from "../nebula/miniBoardBridge";
import { isFollowUp, retimeActive, threadRowKey } from "../nebula/organize";
import { onMachine } from "../nebula/remote";
import { reducedMotion } from "../nebula/reducedMotion";
import { useSidebarPrefs } from "../nebula/sidebarLayout";
import { standingNow, useStandings } from "../nebula/standingNow";
import { useIsPhone } from "../web/phone";
import { lastPrompt, relativeTime, statusLine } from "../nebula/status";
import { getState, machineFilterOf, projectOfWorktree, useAppState, type State } from "../nebula/store";
import { isShared, nextLine } from "../nebula/workspacePlan";
import { turnNow, useTurnClock } from "../nebula/workspaceRun";
import { progress, projectOf, workspacesIn, type Workspace } from "../nebula/workspaces";
import { changeWorkspaces, useShownWorkspace, useWorkspaces, workspaceFor } from "../nebula/workspaceStore";
import type { Agent } from "../nebula/types";
import { openFluidWorkspace } from "./FluidBoard";
import { useFluid } from "./FluidLayout";
import { Fold } from "./Fold";
import { PreviewArea } from "./HoverPreview";
import { MoreInProject } from "./MoreInProject";
import { LeadAvatar } from "./LeadAvatar";
import { leadClick } from "./leadClick";
import { useLeadsAsking, type LeadAsking } from "./LeadAsksRow";
import { moreShown, useMoreShown } from "../nebula/moreActive";
import { FlagGlyph } from "./Organize";
import { QuickAnswer } from "./QuickAnswer";
import { ACTIVE_ROWS, Resizer, usePanelHeight } from "./Resizer";
import { useRemembered } from "./SidebarChips";
import { SideThreadRow } from "./SideThreadRow";
import type { OpenMenu } from "./SessionRow";
import { StateWord } from "./StateWord";
import { selectAgent } from "./selectAgent";
import { useWorkspaceMenu } from "./ProjectWorkspaces";
import { folderName } from "./Workspace";
import { WorkspaceGlyph } from "./WorkspaceBar";
import { reorderKey, useReorder } from "./useReorder";
import "./activeGroup.css";

/** One row: a workspace, a lead, or a piece of work by the thread in it that's marked. */
type Row = { id: string; ws: Workspace; marked?: undefined; lead?: undefined; item?: undefined } | { id: string; ws?: undefined; marked: Agent; lead?: LeadEntry; item?: Item };

/** What's marked, whichever machine it's on. Fluid keeps the marked threads of a workspace that's going in sight. */
const marksOf = (s: State, fluid: boolean) => allMarks(s.prefs.activeThreads, workspacesIn(s.prefs), (t) => (fluid ? undefined : workspaceFor(s, s.agents[t])?.id));

/** Put a row at place `to` of the group, whose rows on screen are `shown`. */
function moveRow(id: string, to: number, shown: string[], fluid: boolean) {
  const s = getState();
  const was = marksOf(s, fluid);
  const times = moveMark(was, shown, id, to);
  if (Object.keys(s.prefs.activeThreads ?? {}).some((t) => t in times && times[t] !== was[t])) void retimeActive(times);
  const late = (w: Workspace) => w.active !== undefined && w.id in times && times[w.id] !== w.active;
  if (workspacesIn(s.prefs).some(late)) void changeWorkspaces((list) => (list.some(late) ? list.map((w) => (late(w) ? { ...w, active: times[w.id] } : w)) : list));
}

/** What the group lists, in its order. */
export function useActiveRows(): Row[] {
  const state = useAppState();
  const leads = useLeads();
  const assistant = useAssistantLead();
  const fluid = useFluid();
  return useMemo(() => {
    const marks = marksOf(state, fluid);
    const going = new Map(workspacesIn(state.prefs).map((w) => [w.id, w]));
    const filter = machineFilterOf(state);
    const byId = new Map([...leads, ...(assistant ? [assistant] : [])].map((l) => [l.agentId, l]));
    const order = activeOrder(Object.keys(marks), marks);
    const marked = order
      .map((id) => state.agents[id])
      .filter((a): a is Agent => !!a && !a.archived && onMachine(filter, state.machineOf[a.id] ?? null));
    const items = new Map(itemsHolding(state, marked.filter((a) => !byId.has(a.id))).map(({ item, found }) => [found[0].id, item]));
    const shown = new Map(marked.map((a) => [a.id, a]));
    return order.flatMap((id): Row[] => {
      const ws = going.get(id);
      if (ws) return onMachine(filter, ws.machine) ? [{ id, ws }] : [];
      const a = shown.get(id);
      if (!a) return [];
      const lead = byId.get(a.id);
      const item = items.get(a.id);
      return lead ? [{ id: a.id, marked: a, lead }] : item ? [{ id: a.id, marked: a, item }] : [];
    });
  }, [state, leads, assistant, fluid]);
}

export function ActiveGroup({ onMenu }: { onMenu: OpenMenu }) {
  useItemFacts();
  useStandings();
  useTurnClock();
  const state = useAppState();
  const wsMenu = useWorkspaceMenu();
  const rows = useActiveRows();
  const [folded, setFolded] = useRemembered("observatory.sidebar.activeFolded", (raw) => raw === "1", (on) => (on ? "1" : "0"));
  // In Fluid, what's in a workspace stands under its name, or under its row while it's going.
  const fluid = useFluid();
  const reorder = useReorder((id, to, ids) => moveRow(id, to, ids, fluid));
  const workspaces = useWorkspaces();
  const groups = fluid ? byWorkspace(rows.map((r) => r.id), (id) => rows.find((r) => r.id === id)?.ws?.id ?? workspaceFor(state, state.agents[id])?.id) : [{ workspace: null, ids: rows.map((r) => r.id) }];
  const ids = groups.flatMap((g) => [...g.ids].sort((a, b) => Number(b === g.workspace) - Number(a === g.workspace)));
  // While one is dragged, the order it was picked up in.
  const shown = reorder.frozen ? reorder.frozen.flatMap((id) => rows.find((r) => r.id === id) ?? []) : ids.flatMap((id) => rows.find((r) => r.id === id) ?? []);
  const headed = new Map(groups.length > 1 || groups[0]?.workspace ? groups.filter((g) => !g.workspace || !g.ids.includes(g.workspace)).map((g) => [g.ids[0], g.workspace]) : []);
  const asking = useLeadsAsking();
  // Those whose row says Needs you, or whose bigger task is at your turn, so folding it away doesn't change the number.
  const needs = rows.filter((r) => (r.ws ? !!wantsYou(state, r.ws) : asking.some((a) => a.lead.agentId === r.id) || (r.item?.threads ?? [r.marked!]).some((t) => standingNow(t) === "needs"))).length;
  const more = useMoreShown();
  const phone = useIsPhone();
  const [height, setHeight] = usePanelHeight(ACTIVE_ROWS);
  const sized = height !== null && !phone;
  // One marked from the list below joins at the end: bring it into sight.
  const box = useRef<HTMLElement>(null);
  const marked = () => box.current?.querySelector<HTMLElement>(".active-rows:not(.more-rows)");
  const had = useRef(rows.length);
  useEffect(() => {
    const list = marked();
    if (rows.length > had.current && moreShown() && list) list.scrollTo({ top: list.scrollHeight, behavior: reducedMotion() ? "auto" : "smooth" });
    had.current = rows.length;
  }, [rows.length]);
  // The Inbox has no list of projects, so the way to their threads is always there.
  const inbox = useSidebarPrefs().page === "inbox" || state.view === "inbox";
  if (!rows.length && !more && !inbox) return null;
  return (
    <section ref={box} className={`active-group${sized ? " is-sized" : ""}`} style={sized ? ({ "--active-h": `${height}px` } as CSSProperties) : undefined} aria-label="Active">
      {/* In one place whether or not anything is marked, so the first mark leaves the list below as it was. */}
      {rows.length > 0 && <h2>
        <button type="button" className="active-head" aria-expanded={!folded} onClick={() => setFolded(!folded)} title={`${folded ? "Show" : "Fold away"} what you marked active, and the workspaces under way. ⇧-click a thread, a chat, a lead or a workspace, or press ⇧⌘A with it open, to mark it or clear it. Drag to reorder.`}>
          Active <span className="projects-count">{rows.length}</span>
          {folded && needs > 0 && <span className="active-needs">{needs} waiting</span>}
        </button>
      </h2>}
      {rows.length > 0 && <Fold open={!folded}>
        <PreviewArea className="active-rows">
          <ul ref={reorder.list}>
            {shown.map((r, i) => (
              <Fragment key={r.id}>
              {headed.has(r.id) && <GroupHead name={workspaces.find((w) => w.id === headed.get(r.id))?.name} open={() => openFluidWorkspace(headed.get(r.id)!)} />}
              <li {...reorder.item(r.id)} onKeyDown={(e) => reorderKey(e, i, shown.length, (to) => moveRow(r.id, to, ids, fluid))}>
                {r.ws ? <WorkspaceRow ws={r.ws} fluid={fluid} row={wsMenu.row(r.id)} /> : r.lead ? <LeadRow lead={r.lead} agent={r.marked} asking={asking.find((a) => a.lead.agentId === r.id)} /> : <WorkRow item={r.item!} marked={r.marked} onMenu={onMenu} />}
              </li>
              </Fragment>
            ))}
          </ul>
        </PreviewArea>
      </Fold>}
      <MoreInProject folded={rows.length ? folded : !inbox} pick={inbox} onMenu={onMenu} />
      {/* Two rows are as short as it gets, so it takes a third to have anything to drag. */}
      {rows.length > 2 && !folded && !phone && <Resizer spec={ACTIVE_ROWS} width={height ?? ACTIVE_ROWS.initial} onWidth={setHeight} rows measure={() => marked()?.offsetHeight} onReset={() => setHeight(null)} />}
      {wsMenu.menu}
    </section>
  );
}

/** Whether a workspace waits on you: its step does, or a thread in it asks. */
function wantsYou(s: State, w: Workspace): string | null {
  if (nextLine(w, turnNow(s, w).turn)?.you) return "Your turn";
  return w.threads.some((t) => s.agents[t] && !s.agents[t].archived && standingNow(s.agents[t]) === "needs") ? "Needs you" : null;
}

function WorkspaceRow({ ws, fluid, row }: { ws: Workspace; fluid: boolean; row: ReturnType<ReturnType<typeof useWorkspaceMenu>["row"]> }) {
  const state = useAppState();
  const open = useShownWorkspace() === ws.id && state.view === "workspace";
  const { done, all } = progress(ws.plan);
  const you = wantsYou(state, ws);
  const next = nextLine(ws, turnNow(state, ws).turn);
  return (
    <button type="button" className={`side-row${open ? " is-selected" : ""}`} aria-current={open ? "page" : undefined} title={next?.text} {...row} onClick={(e) => (fluid && !e.shiftKey ? openFluidWorkspace(ws.id) : row.onClick(e))}>
      <span className="side-row-name">{ws.name}</span>
      <span className="side-row-sub">
        <WorkspaceGlyph />
        <span className="side-row-text">
          {projectOf(state, ws)?.name ?? folderName(ws)}
          {all > 0 && ` · ${done} of ${all}`}
          {(you || next) && " · "}
          {you ? <span className="state-word is-needs">{you}</span> : next && (isShared(ws) ? next.who : `Next: ${next.text}`)}
        </span>
      </span>
    </button>
  );
}

function GroupHead({ name, open }: { name: string | undefined; open: () => void }) {
  return (
    <li className="active-ws">
      {name ? (
        <button type="button" onClick={open} title={`Go back to ${name} as you left it`}>
          <WorkspaceGlyph />
          <span>{name}</span>
        </button>
      ) : (
        <span>Not in a workspace</span>
      )}
    </li>
  );
}

function WorkRow({ item, marked, onMenu }: { item: Item; marked: Agent; onMenu: OpenMenu }) {
  const state = useAppState();
  const [answering, setAnswering] = useState(false);
  const waits = item.threads.find((t) => t.status === "needs_feedback");
  // Answered, or moved on by itself: its panel doesn't open again next time.
  useEffect(() => {
    if (!waits) setAnswering(false);
  }, [waits]);
  const chat = isChats(projectOfWorktree(state, marked.worktree_id));
  const flagged = item.threads.some((t) => isFollowUp(state, t.id));
  return (
    <div className={`active-row${waits ? " is-waiting" : ""}${answering ? " is-answering" : ""}`}>
      <SideThreadRow
        agent={item.lead}
        item={item}
        inProject={chat}
        mark={marked}
        asker={waits}
        asks={waits ? (statusLine(waits) ?? "") : undefined}
        text={lastPrompt(item.lead)}
        onOpen={() => (chat ? openThread(item.lead.id) : selectAgent(waits ?? item.opens))}
        onMenu={onMenu}
      >
        {flagged && (
          <span className="feed-kind is-followup" title="Flagged to follow up">
            <FlagGlyph />
          </span>
        )}
      </SideThreadRow>
      {waits && (
        <button type="button" className={`feed-act active-answer${answering ? " is-on" : ""}`} onClick={() => setAnswering(!answering)} aria-expanded={answering} aria-label={`${answering ? "Hide" : "Answer"} ${item.lead.name} here`} title={answering ? "Hide" : "Answer without opening it"}>
          {answering ? "Hide" : "Answer"}
        </button>
      )}
      {answering && waits && <QuickAnswer agent={waits} onOpen={() => selectAgent(waits)} />}
    </div>
  );
}

function LeadRow({ lead, agent, asking }: { lead: LeadEntry; agent: Agent; asking?: LeadAsking }) {
  const open = useLitThread() === agent.id;
  return (
    <button
      type="button"
      className={`side-row${open ? " is-selected" : ""}`}
      aria-current={open ? "true" : undefined}
      onClick={(e) => leadClick(e, agent.id)}
      onKeyDown={(e) => void (e.key === "a" && threadRowKey(e, agent))}
      aria-keyshortcuts="A"
    >
      <span className="side-row-name">{lead.title}</span>
      <span className="side-row-age">{relativeTime(asking?.at || agent.status_changed_at)}</span>
      <span className="side-row-sub">
        <LeadAvatar pet={lead.pet} size={14} />
        {asking ? <span className="state-word is-needs">Needs you</span> : <StateWord agent={agent} />}
        {asking && asking.names.length > 0 && (
          <>
            <span className="row-detail-separator" aria-hidden>
              ·
            </span>
            <span className="side-row-text">{asking.names.join(", ")}</span>
          </>
        )}
      </span>
    </button>
  );
}

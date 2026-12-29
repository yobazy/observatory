// A thread's row in the Active group and the like, in the same two calm lines as a
// project's thread rows: its name and age (and a dot for a turn you haven't
// read), then its project, state word, agent and what it's doing. Only the
// open thread is shaded; one marked active has the cyan edge. Its `data-agent` lets the hover card (HoverPreview.tsx) find it.
import type { ReactNode } from "react";
import { projectOfWorktree, useAppState } from "../nebula/store";
import { harnessLabel, relativeTime } from "../nebula/status";
import { activeClick, isActive, threadRowKey } from "../nebula/organize";
import type { Item } from "../nebula/itemsNow";
import { useLitThread } from "../nebula/litThread";
import { ItemLine, ItemUnread } from "./StageLine";
import type { Agent, Project } from "../nebula/types";
import { AskWord, StateWord, UnreadDot } from "./StateWord";
import { ProjectIcon } from "./ProjectIcon";
import { RowMeter } from "./HealthParts";
import { selectAgent } from "./selectAgent";
import { MachineTag } from "./MachineTag";
import type { OpenMenu } from "./SessionRow";

export function SideThreadRow({
  agent,
  item,
  at,
  ageTitle,
  text,
  asks,
  asker,
  error,
  inProject,
  mark,
  onOpen,
  onMenu,
  children,
}: {
  agent: Agent;
  /** The piece of work it's a row for (S161), when it's more than the thread. */
  item?: Item;
  /** Listed under its own project, so its project goes without saying. */
  inProject?: boolean;
  /** The time its age counts from; when its status last changed, unset. */
  at?: number;
  ageTitle?: string;
  /** What it did or is doing, last on its second line. */
  text?: string | null;
  /** What it asks you, said as that whatever its stage: for a list of what needs you. */
  asks?: string;
  /** Which of its threads asks, when it may be another one. */
  asker?: Agent;
  /** The second line in the error color: it stopped with an error. */
  error?: boolean;
  /** The thread in it that's marked active, when that's another one. */
  mark?: Agent;
  onOpen?: () => void;
  /** Right-click: the thread's menu (RowMenu.tsx). */
  onMenu?: OpenMenu;
  /** Marks after its name (priority, a flag). */
  children?: ReactNode;
}) {
  const state = useAppState();
  const lit = useLitThread();
  const project = inProject ? undefined : projectOfWorktree(state, agent.worktree_id);
  const selected = (item?.threads ?? [agent]).some((t) => t.id === lit);
  const active = !agent.archived && isActive(state, agent);
  const plain = (
    <>
        <StateWord agent={agent} />
        <span className="row-detail-separator" aria-hidden>
          ·
        </span>
        <span className="side-row-agent">{harnessLabel(agent)}</span>
        {text && (
          <>
            <span className="row-detail-separator" aria-hidden>
              ·
            </span>
            <span className="side-row-text">{text}</span>
          </>
        )}
    </>
  );
  return (
    <button
      className={`side-row${selected ? " is-selected" : ""}${active ? " is-active-thread" : ""}`}
      data-agent={agent.id}
      aria-current={selected ? "true" : undefined}
      onClick={(e) => activeClick(e, mark ?? agent) || (onOpen ? onOpen() : selectAgent(item?.opens ?? agent))}
      onContextMenu={onMenu && ((e) => onMenu(e, { Agent: agent }))}
      onKeyDown={(e) => void threadRowKey(e, e.key === "a" ? (mark ?? agent) : agent)}
      aria-keyshortcuts={agent.archived ? "F" : "F A P"}
    >
      <span className="side-row-name">
        {agent.name}
        <MachineTag id={agent.id} />
        {children}
        <RowMeter agent={agent.id} />
      </span>
      <span className="side-row-age" title={ageTitle}>
        {relativeTime(at ?? (item?.speaks ?? agent).status_changed_at)}
        {item ? <ItemUnread item={item} /> : <UnreadDot agent={agent} />}
      </span>
      <span className={`side-row-sub${error ? " is-error" : ""}`}>
        {project && (
          <>
            <RowProject project={project} />
            <span className="row-detail-separator" aria-hidden>
              ·
            </span>
          </>
        )}
        {asks !== undefined ? (
          <>
            {/* Its own word, whichever of the work's threads speaks for it: the question beside it is its own. */}
            <AskWord agent={asker ?? agent} />
            {asks && (
              <>
                <span className="row-detail-separator" aria-hidden>
                  ·
                </span>
                <span className="side-row-text">{asks}</span>
              </>
            )}
          </>
        ) : item ? (
          <ItemLine item={item} plain={plain} />
        ) : (
          plain
        )}
      </span>
      {active && <span className="sr-only">, marked active</span>}
    </button>
  );
}

/** Which project a thread listed outside it is in: its icon and name, as the
 *  project list has them. */
export function RowProject({ project }: { project: Project }) {
  return (
    <span className="row-project">
      <ProjectIcon project={project} size={14} />
      <span>{project.name}</span>
    </span>
  );
}

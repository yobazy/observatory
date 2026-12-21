// A folder of projects in the sidebar (Sidebar.tsx), and how a dragged
// project is filed into one or out to the list.
import { oneEach } from "../nebula/itemsNow";
import { projectAgents, useAppState } from "../nebula/store";
import type { Project } from "../nebula/types";
import { moveInFolder, moveToFolder, toggleFolder } from "../nebula/organize";
import type { ProjectFolder } from "../nebula/folders";
import { FolderGlyph } from "./ProjectOrganize";
import { useReorder, type DropInto } from "./useReorder";
import { Fold } from "./Fold";
import { StatusPips } from "./SidebarParts";

/** The drop group (useReorder's `data-drop-into`) of the projects in no
 *  folder; a folder's is its id. */
export const LOOSE = "";

/** A project held over a folder goes into it; over the list, out of its folder. */
export const fileInto = (own: string): DropInto => ({
  own,
  onDrop: (repo, into) => void moveToFolder(repo, into === LOOSE ? null : into),
});

/** A folder of projects: its header folds it away, keeping what's inside
 *  waiting, working or unread in sight, and drags it among the folders. Its
 *  projects drag among themselves, onto another folder, or out to the list;
 *  a project dragged onto it goes in. */
export function FolderGroup({
  folder,
  projects,
  row,
  onMenu,
  onHeadDown,
  onHeadKey,
}: {
  folder: ProjectFolder;
  projects: Project[];
  row: (p: Project, i: number, count: number, move: (to: number) => void) => React.ReactNode;
  onMenu: (e: React.MouseEvent, folder: ProjectFolder) => void;
  onHeadDown: (e: React.PointerEvent<HTMLElement>) => void;
  onHeadKey: (e: React.KeyboardEvent) => void;
}) {
  const state = useAppState();
  const reorder = useReorder((repo, to) => void moveInFolder(folder.id, repo, to), true, fileInto(folder.id));
  const agents = oneEach(state, projects.flatMap((p) => projectAgents(state, p.id)));
  const needs = agents.filter((a) => a.status === "needs_feedback").length;
  const running = agents.filter((a) => a.status === "running").length;
  const unseen = agents.filter((a) => a.status === "finished" && a.unseen).length;
  const open = !folder.collapsed;
  return (
    <section className={`folder${open ? " is-open" : ""}`} aria-label={`${folder.name} folder`} data-drop-into={folder.id}>
      <button
        className="folder-head"
        onClick={() => void toggleFolder(folder.id)}
        onContextMenu={(e) => onMenu(e, folder)}
        onPointerDown={onHeadDown}
        onKeyDown={onHeadKey}
        aria-expanded={open}
        aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
        title={`${folder.name}: ${projects.length} ${projects.length === 1 ? "project" : "projects"}. Click to ${open ? "fold it away" : "open it"}; drag to move it; right-click to rename or delete it. Drag a project onto it to put it in.`}
      >
        <span className="folder-chev" aria-hidden>▸</span>
        <FolderGlyph open={open} />
        <span className="folder-name">{folder.name}</span>
        <span className="folder-count">{projects.length}</span>
        {!open && (
          <span className="project-meta">
            <StatusPips needs={needs} running={running} unseen={unseen} />
          </span>
        )}
      </button>
      <Fold open={open}>
        <ul className="project-list in-folder" ref={reorder.list}>
          {projects.map((p, i) => (
            <li key={p.id} {...reorder.item(p.repo_path)}>
              {row(p, i, projects.length, (to) => void moveInFolder(folder.id, p.repo_path, to))}
            </li>
          ))}
          {projects.length === 0 && <li className="folder-empty">Empty. Drag a project here, or right-click one and pick Move to folder.</li>}
        </ul>
      </Fold>
    </section>
  );
}

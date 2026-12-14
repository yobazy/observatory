import { useEffect, useRef, useState } from "react";
import { IS_WEB, isPreview, request } from "../nebula/client";
import {
  colorOf,
  findProjectImages,
  iconFor,
  pickIconImage,
  setProjectColor,
  setProjectIcon,
  type FoundImage,
  type ShownIcon,
} from "../nebula/icons";
import { flash, getState, openSettings, useAppState } from "../nebula/store";
import type { Project } from "../nebula/types";
import { ContextMenu, type MenuItem } from "./Menu";
import { ConfirmDialog, type ConfirmDialogSpec } from "./Dialogs";
import { ColorRow, PriorityDialog, TagListDialog } from "./Organize";
import { moveToFolder, resetProjectOrder, setProjectHidden, setProjectPriority } from "../nebula/organize";
import { isHidden } from "../nebula/hiddenProjects";
import { priorityLabel } from "../nebula/priority";
import { foldAllProjects, getSidebarPrefs, togglePinned } from "../nebula/sidebarLayout";
import { FolderDialog, ProjectDetailsDialog } from "./ProjectOrganize";
import { locateProject } from "../nebula/relocate";
import { useCards } from "../nebula/cards";
import { syncActions } from "../nebula/mainSync";
import { moveCommits, setSyncMode, stopSyncing, syncNow, syncOf } from "../nebula/mainSyncRunner";
import { openLeadSettings } from "./LeadDialog";
import { Plate } from "./Plate";
import { Scrim } from "./Scrim";

/** A project's icon: the emoji or image picked for it, its repo's logo, or
 *  else its sigil, a still sand plate drawn from its folder, the same figure
 *  every time. `onlyPicked` leaves the sigil out where the project's own
 *  plate already shows. */
export function ProjectIcon({ project, size = 18, onlyPicked = false }: { project: Project; size?: number; onlyPicked?: boolean }) {
  const { prefs, logos } = useAppState();
  const icon = iconFor(project, prefs.projectIcons, logos, prefs.projectColors);
  if (icon.kind === "monogram") {
    if (onlyPicked) return null;
    return (
      <span className="picon picon-sigil" style={{ width: size, height: size }} aria-hidden>
        <Plate seed={project.repo_path} work={0} tone="sand" size={size} />
      </span>
    );
  }
  return <IconView icon={icon} size={size} />;
}

function IconView({ icon, size }: { icon: ShownIcon; size: number }) {
  const style = { width: size, height: size, fontSize: Math.round(size * 0.62) };
  if (icon.kind === "image") return <img className="picon" src={icon.value} alt="" style={style} draggable={false} />;
  if (icon.kind === "emoji")
    return (
      <span className="picon picon-emoji" style={{ ...style, fontSize: Math.round(size * 0.8) }} aria-hidden>
        {icon.value}
      </span>
    );
  return (
    <span className="picon picon-mono" style={{ ...style, "--hue": icon.hue } as React.CSSProperties} aria-hidden>
      {icon.value}
    </span>
  );
}

const EMOJI = ["🚀", "🛒", "🧪", "📦", "🧠", "⚙️", "🎨", "📱", "💳", "🌐", "📊", "🔒", "🐛", "✨", "🔥", "🌙", "⭐", "🧩", "📝", "🎵", "🎮", "🤖", "💡", "🏗️"];

/** The first character a person would see in `text` (so a flag or a
 *  skin-toned emoji stays whole). */
function firstGrapheme(text: string): string {
  const seg = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  return seg.segment(text.trim())[Symbol.iterator]().next().value?.segment ?? "";
}

/** Pick an emoji or an image and a color for a project, or go back to its defaults. */
export function IconPicker({ project, onClose }: { project: Project; onClose: () => void }) {
  const { prefs, logos } = useAppState();
  const picked = prefs.projectIcons?.[project.repo_path];
  const color = prefs.projectColors?.[project.repo_path] ?? null;
  const logo = logos[project.repo_path];
  const [typed, setTyped] = useState("");
  const [found, setFound] = useState<FoundImage[] | null>(null);
  const dialog = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    findProjectImages(project.repo_path)
      .then((images) => live && setFound(images))
      .catch(() => live && setFound([]));
    return () => {
      live = false;
    };
  }, [project.repo_path]);

  useEffect(() => {
    dialog.current?.querySelector<HTMLElement>("button")?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const choose = (value: Parameters<typeof setProjectIcon>[1]) =>
    void setProjectIcon(project.repo_path, value).catch((e) => flash(`Couldn't save the icon: ${e}`));

  return (
    <Scrim onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={dialog} className="dialog dialog-narrow icon-picker" role="dialog" aria-modal="true" aria-labelledby="icon-title">
        <header className="icon-picker-head">
          <ProjectIcon project={project} size={40} />
          <h2 id="icon-title">{project.name}</h2>
        </header>

        <div className="picker-section" id="color-label">
          Color
        </div>
        <ColorRow
          value={color}
          labelledBy="color-label"
          onPick={(name) => void setProjectColor(project.repo_path, name).catch((e) => flash(String(e)))}
        />

        {found && found.length > 0 && (
          <>
            <div className="picker-section">From the project</div>
            <div className="emoji-grid" role="group" aria-label="Images in the project">
              {found.map((img) => (
                <button
                  key={img.path}
                  className={`emoji-cell found-cell${picked?.kind === "image" && picked.value === img.url ? " is-on" : ""}`}
                  onClick={() => choose({ kind: "image", value: img.url })}
                  aria-label={`Use ${img.path}`}
                  title={img.path}
                >
                  <img src={img.url} alt="" draggable={false} />
                </button>
              ))}
            </div>
          </>
        )}

        <div className="picker-section">Icon</div>
        <div className="emoji-grid" role="group" aria-label="Emoji">
          {EMOJI.map((e) => (
            <button
              key={e}
              className={`emoji-cell${picked?.kind === "emoji" && picked.value === e ? " is-on" : ""}`}
              onClick={() => choose({ kind: "emoji", value: e })}
              aria-label={`Use ${e}`}
            >
              {e}
            </button>
          ))}
        </div>

        <form
          className="emoji-typed"
          onSubmit={(ev) => {
            ev.preventDefault();
            const g = firstGrapheme(typed);
            if (g) choose({ kind: "emoji", value: g });
            setTyped("");
          }}
        >
          <input
            className="setting-input"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            placeholder="Or type any emoji (⌃⌘Space opens the picker)"
            aria-label="Any emoji"
          />
          <button type="submit" className="btn" disabled={!typed.trim()}>
            Use
          </button>
        </form>

        <div className="icon-picker-actions">
          <button
            className="btn"
            onClick={async () => {
              try {
                const img = await pickIconImage(project.repo_path);
                if (img) choose({ kind: "image", value: img });
              } catch (e) {
                flash(String(e));
              }
            }}
          >
            Choose image…
          </button>
          {logo && picked && (
            <button className="btn" onClick={() => choose(null)}>
              Use the repo’s logo
            </button>
          )}
          {picked && !logo && (
            <button className="btn" onClick={() => choose(null)}>
              Reset
            </button>
          )}
        </div>

        <footer className="dialog-foot">
          <span className="hint">
            {logo ? "Without a pick, the repo’s own logo shows." : "Without a pick, its sand plate shows."}
          </span>
          <button className="btn btn-primary" onClick={onClose}>
            Done
          </button>
        </footer>
      </div>
    </Scrim>
  );
}

/** The project row's right-click menu, and the icon picker it opens. */
export function useProjectMenu() {
  const [menu, setMenu] = useState<{ items: MenuItem[]; x: number; y: number; label: string } | null>(null);
  const [picking, setPicking] = useState<Project | null>(null);
  const [confirm, setConfirm] = useState<ConfirmDialogSpec | null>(null);
  const [details, setDetails] = useState<Project | null>(null);
  const [filing, setFiling] = useState<Project | null>(null);
  const [tagging, setTagging] = useState<Project | null>(null);
  const [ranking, setRanking] = useState<Project | null>(null);
  const { prefs, missingProjects } = useAppState();
  const cards = useCards();

  const openFor = (e: React.MouseEvent, project: Project) => {
    e.preventDefault();
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const items: MenuItem[] = [];
    if (missingProjects[project.id]) {
      items.push({ label: "Locate folder…", run: () => void locateProject(project) });
    }
    items.push({
      label: cards[project.id]?.isHome ? "Project settings (Home)…" : "Project settings…",
      run: () => openSettings({ tab: "Projects", project: project.id }),
      separated: items.length > 0,
    });
    items.push({
      label: "Lead…",
      run: () => openLeadSettings(project.id),
    });
    // Its main branch, when the last sync skipped it (S87).
    const sync = syncActions(syncOf(project.repo_path));
    if (sync.syncNow) items.push({ label: "Sync now", run: () => void syncNow(project), separated: true });
    if (sync.moveCommits) items.push({ label: "Move my commits to a branch and match origin", run: () => void moveCommits(project) });
    if (sync.stop) items.push({ label: "Stop syncing this project", run: () => void stopSyncing(project) });
    if (sync.resume) items.push({ label: "Keep main up to date again", run: () => void setSyncMode(project.repo_path, "default"), separated: !sync.syncNow });
    const pinned = getSidebarPrefs().pinned.includes(project.id);
    items.push({ label: pinned ? "Unpin" : "Pin", run: () => togglePinned(project.id), separated: true });
    // In the river each project folds on its own; these do them all.
    if (getSidebarPrefs().layout === "river") {
      items.push({ label: "Collapse all projects", run: () => foldAllProjects(Object.keys(getState().projects), false) });
      items.push({ label: "Expand all projects", run: () => foldAllProjects(Object.keys(getState().projects), true) });
    }
    items.push({ label: "Name and tags…", run: () => setDetails(project) });
    items.push({ label: "Thread tags…", run: () => setTagging(project) });
    items.push({ label: "Icon & color…", run: () => setPicking(project) });
    const level = priorityLabel(prefs.projectPriorities?.[project.repo_path]);
    items.push({ label: level ? `Priority: ${level}…` : "Priority…", run: () => setRanking(project) });
    const folder = prefs.projectFolders?.find((f) => f.projects.includes(project.repo_path));
    items.push({ label: folder ? "Move to another folder…" : "Move to folder…", run: () => setFiling(project), separated: true });
    if (folder) {
      items.push({
        label: `Take out of ${folder.name}`,
        run: () => void moveToFolder(project.repo_path, null),
      });
    }
    if (prefs.projectIcons?.[project.repo_path] || prefs.projectColors?.[project.repo_path]) {
      items.push({
        label: "Reset icon & color",
        run: () => void setProjectIcon(project.repo_path, null).then(() => setProjectColor(project.repo_path, null)),
      });
    }
    if (prefs.projectOrder?.length) {
      items.push({
        label: "Reset project order",
        run: () => void resetProjectOrder().catch((err) => flash(String(err))),
      });
    }
    // The web app runs on another machine than the one holding the folder, as
    // does a project on pc listed in the Mac app (S44).
    if (!IS_WEB && !getState().machineOf[project.id]) {
      items.push({
        label: "Show in Finder",
        separated: true,
        run: async () => {
          if (isPreview()) return flash(`Showed ${project.repo_path}`);
          const { revealItemInDir } = await import("@tauri-apps/plugin-opener");
          await revealItemInDir(project.repo_path).catch((err) => flash(String(err)));
        },
      });
    }
    // Out of the list and ⌘1–9 until shown again; its threads still reach the Inbox.
    const hidden = isHidden(prefs, project.repo_path);
    items.push({
      label: hidden ? "Unhide" : "Hide from list",
      separated: true,
      run: () => void setProjectHidden(project.repo_path, project.name, !hidden),
    });
    items.push({
      label: "Remove from list…",
      destructive: true,
      separated: true,
      run: () => setConfirm(removeSpec(project)),
    });
    setMenu({ items, x: e.clientX || r.left + 24, y: e.clientY || r.bottom, label: `${project.name} actions` });
  };

  const element = (
    <>
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
      {picking && <IconPicker project={picking} onClose={() => setPicking(null)} />}
      {confirm && <ConfirmDialog d={confirm} onClose={() => setConfirm(null)} />}
      {details && <ProjectDetailsDialog project={details} onClose={() => setDetails(null)} />}
      {filing && <FolderDialog project={filing} onClose={() => setFiling(null)} />}
      {tagging && <TagListDialog repo={tagging.repo_path} onClose={() => setTagging(null)} />}
      {ranking && (
        <PriorityDialog
          name={ranking.name}
          value={prefs.projectPriorities?.[ranking.repo_path]}
          onPick={(p) => setProjectPriority(ranking.repo_path, p)}
          onClose={() => setRanking(null)}
        />
      )}
    </>
  );
  return { openFor, element };
}

/** The confirm before a project leaves nebula's list, as the TUI's: the
 *  daemon forgets it and stops its sessions, and the folder stays. */
function removeSpec(project: Project): ConfirmDialogSpec {
  const s = getState();
  const worktrees = new Set(
    Object.values(s.worktrees)
      .filter((w) => w.project_id === project.id)
      .map((w) => w.id),
  );
  // Archived ones too: the daemon drops every task under the project.
  const tasks = Object.values(s.agents).filter((a) => worktrees.has(a.worktree_id));
  const running = tasks.filter((a) => a.alive).length;
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const stopped = !running
    ? ""
    : running === 1
      ? ", and the session still open is stopped"
      : `, and the ${running} sessions still open are stopped`;
  const losing = tasks.length ? ` Its ${plural(tasks.length, "task goes", "tasks go")} with it${stopped}.` : "";
  return {
    kind: "confirm",
    title: `Remove ${project.name}?`,
    message: `Remove “${project.name}” from nebula? Nothing on disk is touched.${losing} You can add the folder again later.`,
    confirm: "Remove",
    onConfirm: async () => {
      await request("RemoveProject", { id: project.id });
      flash(`Removed ${project.name} from the list.`);
    },
  };
}

/** A project's color as CSS custom properties (`--pc`, the hue), or
 *  nothing when it has none. */
export function useProjectColorStyle(project: Project | undefined): React.CSSProperties | undefined {
  const { prefs } = useAppState();
  const hue = project ? colorOf(project, prefs.projectColors) : null;
  return hue === null ? undefined : ({ "--pc": hue } as React.CSSProperties);
}

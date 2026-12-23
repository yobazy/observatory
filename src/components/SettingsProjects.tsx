// Settings › Projects: the defaults every project follows, then a page per
// project (ProjectPage.tsx), listed down Settings' side under Projects. Which
// page shows is the store's `settingsProject` (openSettings), else the
// project you're in.
import { useState, type ReactNode } from "react";
import { homeCard, isFolderKey, type Cards } from "../nebula/cards";
import type { Settings } from "../nebula/settings";
import { DEFAULTS_PAGE } from "../nebula/settingsRows";
import { setState, sortedProjects, useAppState, type State } from "../nebula/store";
import { ProjectPage, type ProjectTarget } from "./ProjectPage";
import { ProjectDefaults } from "./ProjectPageRows";
import { ProjectIcon } from "./ProjectIcon";
import { SectionGlyph } from "./SettingsGlyphs";
import { ChangedDot } from "./SettingsNav";

/** Every page Projects has: each project, then Home when it's a plain folder. */
export function projectTargets(app: State, cards: Cards): ProjectTarget[] {
  const list: ProjectTarget[] = sortedProjects(app).map((p) => ({ key: p.id, name: p.name, folder: p.repo_path, project: p }));
  const home = homeCard(cards);
  if (home && isFolderKey(home.key)) list.push({ key: home.key, name: "Home", folder: home.card.homeFolder ?? home.key.slice("folder:".length) });
  return list;
}

/** The page on show: the one asked for, else the project you're in, else
 *  the first; the defaults page when asked for or there are no projects. */
export function shownPage(app: State, list: ProjectTarget[]): ProjectTarget | typeof DEFAULTS_PAGE {
  return app.settingsProject === DEFAULTS_PAGE ? DEFAULTS_PAGE : (projectPage(app, list) ?? DEFAULTS_PAGE);
}

/** The project page Projects shows, or would with the defaults open: the
 *  one asked for, else the project you're in, else the first. */
export function projectPage(app: State, list: ProjectTarget[]): ProjectTarget | undefined {
  return list.find((t) => t.key === app.settingsProject) ?? list.find((t) => t.key === app.selectedProject) ?? list[0];
}

/** Everything Settings needs of Projects: its pages, the one on show (and
 *  its key, null for the defaults), and the project whose rows count as
 *  changed: the one on show, or with the defaults open, the one searching
 *  shows under them. */
export function projectsView(app: State, cards: Cards) {
  const list = projectTargets(app, cards);
  const page = shownPage(app, list);
  const target = projectPage(app, list);
  const changeCtx = { repo: target?.project?.repo_path, card: target ? (cards[target.key] ?? null) : null, folderHome: !!target && isFolderKey(target.key) };
  return { list, page, pageKey: page === DEFAULTS_PAGE ? null : page.key, target, changeCtx };
}

/** The section's content: the page on show, or while searching or showing
 *  changed rows, the defaults and a project's page both, so either can match. */
export function ProjectsSection(p: { page: ProjectTarget | typeof DEFAULTS_PAGE; target?: ProjectTarget; cards: Cards; settings: Settings; filtering: boolean; onCommands: () => void }) {
  const shown = p.page === DEFAULTS_PAGE ? (p.filtering ? p.target : undefined) : p.page;
  const project = shown ? <ProjectPage key={shown.key} target={shown} saved={p.cards[shown.key] ?? null} settings={p.settings} onCommands={p.onCommands} /> : null;
  if (p.filtering) {
    return (
      <>
        <ProjectDefaults titled />
        {project}
      </>
    );
  }
  return project ?? <ProjectDefaults />;
}

/** Projects listed before Show all: enough for the ones you're in and out of. */
const LISTED = 6;

/** The entries under Projects down Settings' side: the defaults, then the
 *  first few projects in the sidebar's order, the one you're in and the one
 *  on show among them. Show all opens the rest, with a box to find one. */
export function ProjectsNav(p: { list: ProjectTarget[]; page: string | null; /** The project whose changes are counted (projectsView's target). */ counted?: string; onTab: boolean; changed: { defaults: number; page: number } }) {
  const { selectedProject } = useAppState();
  const [all, setAll] = useState(false);
  const [find, setFind] = useState("");
  const words = find.trim().toLowerCase();
  const kept = new Set([...(p.onTab && p.page ? [p.page] : []), ...(selectedProject ? [selectedProject] : [])]);
  const extra = p.list.slice(LISTED).filter((t) => kept.has(t.key)).length;
  const shown = all
    ? p.list.filter((t) => t.name.toLowerCase().includes(words))
    : p.list.filter((t, i) => i < LISTED - extra || kept.has(t.key));
  const open = (key: string) => setState({ settingsTab: "Projects", settingsProject: key });
  const entry = (key: string, label: ReactNode, title: string, n: number) => {
    const on = p.onTab && p.page === key;
    return (
      <button
        key={key}
        className={`settings-tab settings-project-tab${on ? " is-on" : ""}`}
        aria-current={on ? "page" : undefined}
        title={title}
        onClick={() => open(key)}
      >
        <span className="settings-project-name">{label}</span>
        {n > 0 && <ChangedDot n={n} />}
      </button>
    );
  };
  return (
    <>
      {entry(
        DEFAULTS_PAGE,
        <>
          <SectionGlyph tab="Defaults" />
          Defaults
        </>,
        "What every project follows unless it sets its own",
        p.changed.defaults,
      )}
      {all && (
        <input
          type="search"
          className="setting-input settings-project-find"
          placeholder="Find a project"
          aria-label="Find a project"
          value={find}
          spellCheck={false}
          autoFocus
          onChange={(e) => setFind(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && words && shown[0]) open(shown[0].key);
          }}
        />
      )}
      {shown.map((t) =>
        entry(
          t.key,
          <>
            {t.project ? <ProjectIcon project={t.project} size={16} /> : <span className="settings-project-home" aria-hidden>⌂</span>}
            <span className="settings-project-label">{t.name}</span>
          </>,
          t.folder,
          t.key === p.counted ? p.changed.page : 0,
        ),
      )}
      {all && !shown.length && <p className="settings-project-none">No project called that.</p>}
      {p.list.length > LISTED && (
        <button
          className="settings-tab settings-project-more"
          aria-expanded={all}
          onClick={() => {
            setAll(!all);
            setFind("");
          }}
        >
          {all ? "Show fewer" : `Show all ${p.list.length} projects`}
        </button>
      )}
    </>
  );
}

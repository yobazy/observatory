// Settings › Projects: the defaults every project follows, then a page per
// project (ProjectPage.tsx), listed down Settings' side under Projects. Which
// page shows is the store's `settingsProject` (openSettings), else the
// project you're in.
import type { ReactNode } from "react";
import { homeCard, isFolderKey, type Cards } from "../nebula/cards";
import type { Settings } from "../nebula/settings";
import { DEFAULTS_PAGE } from "../nebula/settingsRows";
import { setState, sortedProjects, type State } from "../nebula/store";
import { ProjectPage, type ProjectTarget } from "./ProjectPage";
import { ProjectDefaults } from "./ProjectPageRows";
import { ProjectIcon } from "./ProjectIcon";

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
  if (app.settingsProject === DEFAULTS_PAGE) return DEFAULTS_PAGE;
  return list.find((t) => t.key === app.settingsProject) ?? list.find((t) => t.key === app.selectedProject) ?? list[0] ?? DEFAULTS_PAGE;
}

/** The section's content: the page on show, or while searching or showing
 *  changed rows, the defaults and that page both, so either can match. */
export function ProjectsSection(p: { page: ProjectTarget | typeof DEFAULTS_PAGE; cards: Cards; settings: Settings; filtering: boolean; onCommands: () => void }) {
  const project =
    p.page === DEFAULTS_PAGE ? null : <ProjectPage key={p.page.key} target={p.page} saved={p.cards[p.page.key] ?? null} settings={p.settings} onCommands={p.onCommands} />;
  if (p.filtering) {
    return (
      <>
        <ProjectDefaults />
        {project}
      </>
    );
  }
  return project ?? <ProjectDefaults />;
}

/** The entries under Projects down Settings' side: the defaults, then each project. */
export function ProjectsNav(p: { list: ProjectTarget[]; page: string | null; onTab: boolean; changed: { defaults: number; page: number } }) {
  const entry = (key: string, label: ReactNode, title: string, n: number) => {
    const on = p.onTab && p.page === key;
    return (
      <button
        key={key}
        className={`settings-tab settings-project-tab${on ? " is-on" : ""}`}
        aria-current={on ? "page" : undefined}
        title={title}
        onClick={() => setState({ settingsTab: "Projects", settingsProject: key })}
      >
        <span className="settings-project-name">{label}</span>
        {on && n > 0 && (
          <span className="settings-tab-changed">
            {n}
            <span className="sr-only"> changed</span>
          </span>
        )}
      </button>
    );
  };
  return (
    <>
      {entry(DEFAULTS_PAGE, "Defaults", "What every project follows unless it sets its own", p.changed.defaults)}
      {p.list.map((t) =>
        entry(
          t.key,
          <>
            {t.project ? <ProjectIcon project={t.project} size={16} /> : <span className="settings-project-home" aria-hidden>⌂</span>}
            <span className="settings-project-label">{t.name}</span>
          </>,
          t.folder,
          p.changed.page,
        ),
      )}
    </>
  );
}

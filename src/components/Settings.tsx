import { useEffect, useMemo, useRef, useState } from "react";
import { DEFAULTS_PAGE, PROJECT_DEFAULT_ROWS, SETTINGS_TABS, type SettingsTab } from "../nebula/settingsRows";
import { settingEntry, settingsEntries } from "../nebula/settingsIndex";
import { changedCounts, changedRows, resetFor, settingDefaults, type ChangeCtx } from "../nebula/settingsChanged";
import { useSettingsFind } from "./SettingsFind";
import { SettingsNav } from "./SettingsNav";
import { SettingsPage } from "./SettingsSummary";
import { ChangedRows, Group, Machines, Rows } from "./SettingsKit";
import { useMachines } from "../web/machineWatch";
import { flash, getState, setState, useAppState } from "../nebula/store";
import { setSidebarPrefs, useSidebarPrefs } from "../nebula/sidebarLayout";
import { AutomationsSettings, DispatchSettings } from "./SettingsDispatch";
import { AGENTS_HEAD, dataRows, loadSettings, MACHINE_ROWS, SESSIONS, TUI_APPEARANCE, TUI_BEHAVIOUR, TUI_SOUNDS, WORKTREES, writeProjectSetting, writeSetting, type Row, type Settings } from "../nebula/settings";
import { savePrefs } from "../nebula/theme";
import { Shortcuts } from "./SettingsHotkeys";
import { Updates } from "./SettingsUpdates";
import { AutoClean } from "./SettingsAutoClean";
import { LeadHands } from "./SettingsLeadHands";
import { ThreadsSettings } from "./SettingsThreads";
import { Appearance } from "./SettingsAppearance";
import { AssistantSettings } from "./SettingsAssistant";
import { LeadsSettings } from "./SettingsLeads";
import { CodeEditor, MenuBar, Previews } from "./SettingsPreviews";
import { AgentTable } from "./SettingsHarness";
import { useCards } from "../nebula/cards";
import { resetCard } from "../nebula/machineLevelRunner";
import { ProjectsNav, ProjectsSection, projectsView } from "./SettingsProjects";
import { AgentCliUpdates, Drafting, Handoffs, MachinesPane, PhoneNotifications, StartingAgents, StatusHooks, WorktreeCleanup } from "./SettingsMore";
import { SessionHealth } from "./HealthSettings";
import { QuickCommandsSettings } from "./SettingsQuick";
import { PrivacySettings } from "./SettingsPrivacy";
import { PhonePushes, QuietHours, Sounds } from "./SettingsNotify";
import { Empty, Pending, useLoadPhase } from "./Marks";
import { ReadView } from "./SettingsReadView";
import { SettingsN8n } from "./SettingsN8n";

const TABS = SETTINGS_TABS;
type Tab = SettingsTab;
const DEFAULTS = settingDefaults(dataRows());

/** nebula's settings and the desktop app's own, in sections listed down the
 *  side (SettingsNav.tsx). Every change saves as it's made, to the same files
 *  the TUI reads, so the two apps never disagree. Every row carries its id
 *  (`data-setting`, settingsRows.ts), which search, ⌘K and links open it by,
 *  and a row changed from its default says so and can be put back
 *  (settingsChanged.ts). */
export function SettingsView() {
  const app = useAppState();
  const sidebar = useSidebarPrefs();
  const [settings, setSettings] = useState<Settings | null>(null);
  const reload = () => void loadSettings().then(setSettings);
  const load = useLoadPhase(!settings);
  useEffect(reload, []);

  // The page Projects shows: a project's (or Home's folder's), or the defaults.
  const cards = useCards();
  const { list: projectList, page, pageKey, target, changeCtx } = projectsView(app, cards);

  const ctx: ChangeCtx = { prefs: app.prefs, settings: settings ?? {}, layout: sidebar.layout, ...changeCtx };
  const now = useRef(ctx);
  now.current = ctx;
  const pageKeyNow = useRef(target?.key);
  pageKeyNow.current = target?.key;
  const changedList = settings ? [...changedRows(DEFAULTS, settingsEntries(), ctx)] : [];
  const changedKey = changedList.join(" ");
  // The same set while nothing in it moves, so the rows don't all redraw on every store change.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const changed = useMemo(() => new Set(changedList), [changedKey]);
  const counts = useMemo(() => changedCounts(settingsEntries(), changed), [changed]);
  const defaultsChanged = PROJECT_DEFAULT_ROWS.filter((id) => changed.has(id)).length;

  // Who else there is, for the rows that cover this machine alone (settingsWhere.ts).
  const machines = useMachines();
  const peers = (machines?.peers ?? []).map((p) => p.name).join("\n");
  const where = useMemo(() => ({ here: machines?.here ?? "This Mac", others: peers ? peers.split("\n") : [] }), [machines?.here, peers]);

  const pane = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const find = useSettingsFind({ pane, body, ready: !!settings, changed, projects: projectList, projectName: target?.name });
  const { tab, query, filtering, found, scope, openTab, showAll } = find;

  const save = async (key: string, v: unknown) => {
    setSettings((s) => ({ ...s, [key]: v }));
    if (key === "theme" && typeof v === "string") setState({ theme: v });
    try {
      await writeSetting(key, v);
      // Taken out, it reads as what's under it, which may not be the default.
      if (v === null) setSettings(await loadSettings());
    } catch (e) {
      // By the row's name, not nebula's key for it.
      flash(`Couldn't save ${settingEntry(key)?.label ?? key}: ${e instanceof Error ? e.message : String(e)}`);
      setSettings(await loadSettings());
    }
  };

  const reset = (id: string) => {
    const r = resetFor(DEFAULTS, id, now.current);
    if (!r) return;
    if (r.kind === "prefs") void savePrefs({ ...getState().prefs, ...r.prefs });
    else if (r.kind === "setting") void save(r.key, r.value);
    else if (r.kind === "layout") setSidebarPrefs({ layout: r.layout });
    else if (r.kind === "card") {
      const key = pageKeyNow.current;
      if (key) resetCard(key, r.patch);
    } else
      void writeProjectSetting(r.repo, r.field, "")
        .then(reload)
        .catch((e) => flash(`Couldn't save: ${e instanceof Error ? e.message : String(e)}`));
  };

  // reset reads the latest values through `now`, so it's fine to keep the first one.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const rowsCtx = useMemo(() => ({ changed, reset }), [changed]);

  const rows = (list: Row[]) => settings && <Rows rows={list} settings={settings} save={save} />;
  const tabContent = (t: Tab) =>
    !settings ? null : t === "Appearance" ? (
      <Appearance settings={settings} save={save} />
    ) : t === "Sessions" ? (
      <>
        <Group>{rows(SESSIONS)}</Group>
        <ThreadsSettings />
        <Group title="Worktrees">
          {rows(WORKTREES)}
          <CodeEditor />
          <AutoClean />
          <WorktreeCleanup />
        </Group>
        <Drafting />
      </>
    ) : t === "Reading & previews" ? (
      <>
        <ReadView />
        <Previews />
      </>
    ) : t === "Dispatch & automations" ? (
      <>
        <DispatchSettings />
        <AutomationsSettings />
      </>
    ) : t === "Agents" ? (
      <>
        <Group title="New tasks">{rows(AGENTS_HEAD)}</Group>
        <AgentTable settings={settings} save={save} />
        <StartingAgents />
        <SessionHealth />
        <StatusHooks />
        <AgentCliUpdates />
        <Handoffs />
      </>
    ) : t === "Quick commands" ? (
      <QuickCommandsSettings />
    ) : t === "Assistant" ? (
      <AssistantSettings />
    ) : t === "Leads" ? (
      <LeadsSettings />
    ) : t === "Projects" ? (
      <ProjectsSection page={page} target={target} cards={cards} settings={settings} filtering={filtering} onCommands={reload} />
    ) : t === "Machines" ? (
      <>
        <MachinesPane />
        <Group title="Project leads">
          <LeadHands />
        </Group>
        <Group title="Over ssh">{rows(MACHINE_ROWS)}</Group>
      </>
    ) : t === "n8n" ? (
      <SettingsN8n />
    ) : t === "Updates" ? (
      <Updates />
    ) : t === "Notifications" ? (
      <>
        <Sounds />
        <QuietHours />
        <PhonePushes />
        <PhoneNotifications or={<MenuBar />} />
      </>
    ) : t === "Privacy" ? (
      <PrivacySettings />
    ) : t === "Shortcuts" ? (
      <Shortcuts />
    ) : (
      <>
        <Group title="How it looks">{rows(TUI_APPEARANCE)}</Group>
        <Group title="How it behaves">{rows(TUI_BEHAVIOUR)}</Group>
        <Group title="Sounds">{rows(TUI_SOUNDS)}</Group>
      </>
    );

  const nothing = found && !find.pages && (scope ? found[scope] === 0 : Object.values(found).every((n) => n === 0));
  return (
    <section className="settings" aria-labelledby="settings-title">
      <header className="usage-head top-band" data-tauri-drag-region>
        <div data-tauri-drag-region>
          <h1 id="settings-title" title="Shared with nebula's terminal app: a change here shows up there, and the other way round.">
            Settings
          </h1>
        </div>
        <div className="usage-controls">
          <button className="btn btn-sm" onClick={() => setState({ view: "sessions" })} title="Close (Esc)">
            Done
          </button>
        </div>
      </header>
      <Machines.Provider value={where}>
      <ChangedRows.Provider value={rowsCtx}>
        <div className="settings-body" ref={body}>
          <SettingsNav
            field={find.field}
            tab={tab}
            filtering={filtering}
            scope={scope}
            found={found}
            changed={counts}
            changedOnly={find.changedOnly}
            onChangedOnly={find.toggleChangedOnly}
            onOpen={openTab}
            onShowAll={showAll}
            projects={
              <ProjectsNav
                list={projectList}
                page={pageKey ?? DEFAULTS_PAGE}
                counted={target?.key}
                onTab={tab === "Projects"}
                changed={{ defaults: defaultsChanged, page: (counts.Projects ?? 0) - defaultsChanged }}
              />
            }
            projectList={projectList}
            page={pageKey ?? DEFAULTS_PAGE}
          />
          <div className={`settings-pane${filtering ? " is-filtering" : ""}${find.searching ? " is-searching" : ""}${find.changedOnly ? " is-changed-only" : ""}${load.fresh ? " is-loaded" : ""}`} ref={pane} aria-busy={load.phase !== "content" || undefined}>
            {!settings || load.phase !== "content" ? (
              <Pending phase={load.phase} rows={8} />
            ) : filtering ? (
              <>
                {scope && (
                  <p className="settings-scope">
                    {find.searching ? "Matches" : "Changed settings"} in {scope}.{" "}
                    <button className="link-btn" onClick={showAll}>
                      Show every section
                    </button>
                  </p>
                )}
                {TABS.map((t) => (
                  <section key={t} className="settings-found" data-settings-tab={t} hidden={!!scope && scope !== t}>
                    <h2 className="settings-found-tab">
                      <button className="link-btn" onClick={() => openTab(t)} title={`Show only ${t}'s matches`}>
                        {t}
                      </button>
                    </h2>
                    {tabContent(t)}
                  </section>
                ))}
                {nothing && (
                  <Empty icon={find.searching ? "search" : "gear"} mark={find.searching ? "none" : "good"} action={find.changedOnly ? { label: "Show all settings", run: find.toggleChangedOnly } : undefined} line={find.searching
                    ? `No ${find.changedOnly ? "changed " : ""}settings ${scope ? `in ${scope} ` : ""}match “${query.trim()}”. Try another word.`
                    : `Every setting ${scope ? `in ${scope} ` : ""}is at its default. Ones you change gather here.`} />
                )}
              </>
            ) : (
              <SettingsPage tab={tab} settings={settings} project={tab === "Projects" && page !== DEFAULTS_PAGE}>{tabContent(tab)}</SettingsPage>
            )}
          </div>
        </div>
      </ChangedRows.Provider>
      </Machines.Provider>
    </section>
  );
}

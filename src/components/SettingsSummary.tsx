// A Settings page as it opens on its own: the section's title, one sentence
// on how things stand there (settingsSummary.ts), then its rows. Search
// shows matches from every section instead, without the sentences.
import type { ReactNode } from "react";
import type { SettingsTab } from "../nebula/settingsRows";
import { summaryFor } from "../nebula/settingsSummary";
import { EXPERIMENTAL, value, type Settings } from "../nebula/settings";
import { sortedProjects, useAppState } from "../nebula/store";
import { useCards } from "../nebula/cards";
import { useUpdateState } from "../nebula/updates";
import { metricsHub } from "../nebula/metricsDesktop";
import { H24 } from "./SettingsNotify";
import { firstInstance, useN8n } from "../nebula/n8nLoad";

export function SettingsPage({ tab, settings, project, children }: { tab: SettingsTab; settings: Settings; project: boolean; children: ReactNode }) {
  const app = useAppState();
  const { prefs, projects, agents } = app;
  const cards = useCards();
  const update = useUpdateState();
  const n8n = useN8n();
  const inst = firstInstance(n8n);
  const line = summaryFor(tab, prefs, {
    settings,
    projects: Object.keys(projects),
    listed: sortedProjects(app).length,
    cards,
    agents,
    update,
    metricsHub: metricsHub(prefs)?.name ?? null,
    experimental: EXPERIMENTAL.filter((r) => r.type === "bool" && value(settings, r) === true).map((r) => r.label),
    h24: H24,
    n8n: { instance: inst, snapshot: inst ? (n8n.snapshots[inst.id] ?? null) : null, now: Date.now() },
  });
  // A project's page has its own name at the top (ProjectPage.tsx).
  if (project) return children;
  return (
    <>
      <h2 className="settings-section-title">{tab === "Projects" ? "Project defaults" : tab}</h2>
      <p className="settings-summary">{line}</p>
      {children}
    </>
  );
}

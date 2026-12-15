// A Settings page as it opens on its own: the section's title, one sentence
// on how things stand there (settingsSummary.ts), then its rows. Search
// shows matches from every section instead, without the sentences.
import type { ReactNode } from "react";
import type { SettingsTab } from "../nebula/settingsRows";
import { summaryFor } from "../nebula/settingsSummary";
import { EXPERIMENTAL, value, type Settings } from "../nebula/settings";
import { useAppState } from "../nebula/store";
import { useCards } from "../nebula/cards";
import { useUpdateState } from "../nebula/updates";
import { metricsHub } from "../nebula/metricsDesktop";
import { H24 } from "./SettingsNotify";

export function SettingsPage({ tab, settings, children }: { tab: SettingsTab; settings: Settings; children: ReactNode }) {
  const { prefs, projects, agents } = useAppState();
  const cards = useCards();
  const update = useUpdateState();
  const line = summaryFor(tab, prefs, {
    settings,
    projects: Object.keys(projects),
    cards,
    agents,
    update,
    metricsHub: metricsHub(prefs)?.name ?? null,
    experimental: EXPERIMENTAL.filter((r) => r.type === "bool" && value(settings, r) === true).map((r) => r.label),
    h24: H24,
  });
  return (
    <>
      <h2 className="settings-section-title">{tab}</h2>
      <p className="settings-summary">{line}</p>
      {children}
    </>
  );
}

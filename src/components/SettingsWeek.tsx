// Settings › Privacy › Weekly review (S181): both switches off until you turn
// them on, and which projects it may read what you wrote in. They're kept on
// the machine that runs it, the one that holds the metrics.
import { useId } from "react";
import { metricsHub, metricsOn } from "../nebula/metricsDesktop";
import { flash, useAppState } from "../nebula/store";
import { projectName, type WeekSettings } from "../nebula/week";
import { useWeek, weekDo } from "../nebula/weekLoad";
import { Group, More, Setting, Switch } from "./SettingsKit";
import "./week.css";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function WeeklyReview() {
  const { prefs } = useAppState();
  const { week, error } = useWeek();
  const list = useId();
  const hub = metricsHub(prefs)?.name;
  const at = hub ?? "this machine";
  const s: WeekSettings = week?.settings ?? { on: false, talk: false, projects: [] };
  const save = (next: Partial<WeekSettings>) => void weekDo({ do: "set", settings: { ...s, ...next } }).catch((e) => flash(`Couldn't save that: ${errText(e)}`));
  // One picked and gone since stays listed, so it can be unpicked.
  const projects = [...new Set([...(week?.projects ?? []), ...s.projects])].sort((a, b) => projectName(a).localeCompare(projectName(b)));
  return (
    <Group title="Weekly review">
      <Setting id="week-review">
        <div className="setting-text">
          <label className="setting-label" htmlFor="set-week-review">
            Suggest what to fix, once a week
          </label>
          <span className="setting-hint">
            {!metricsOn(prefs)
              ? "Needs the workflow metrics above."
              : !week && error
                ? `Couldn't ask ${at}: ${error.replace(/\.$/, "")}.`
                : `Your own Claude on ${at} reads the week and suggests at most three things. It starts nothing.`}{" "}
            <More>
              On Monday mornings it&apos;s given the numbers in Metrics, errors by kind, and the notes of the moments you marked on this machine{hub ? ` and on ${hub}` : ""}, with no tools. That goes to
              whoever runs your Claude, as your threads do. What it suggests is kept on {at} only.
            </More>
          </span>
        </div>
        <Switch id="set-week-review" on={s.on} onChange={(on) => save({ on })} disabled={!week || !metricsOn(prefs)} />
      </Setting>
      {s.on && (
        <Setting id="week-talk" sub>
          <div className="setting-text">
            <label className="setting-label" htmlFor="set-week-talk">
              Read what I wrote, in projects I pick
            </label>
            <span className="setting-hint">
              Your messages that week, to find why things went wrong. No other project&apos;s threads are read.{" "}
              <More>
                It gets your messages after each conversation&apos;s first, from Claude and Codex threads that ran on {at}, and those projects&apos;
                CLAUDE.md with your own, so it can suggest a change to them. That goes to whoever runs your Claude. A project whose settings send its Claude
                threads elsewhere is left out. None of it goes into the metrics. A suggestion is in Claude's words but may draw on yours; a task started from one is told not to put them in a pull request.
              </More>
            </span>
          </div>
          <Switch id="set-week-talk" on={s.talk} onChange={(talk) => save({ talk })} />
        </Setting>
      )}
      {s.on && s.talk && (
        <Setting id="week-projects" sub stack>
          <div className="setting-text">
            <span className="setting-label" id={list}>
              Projects it may read
            </span>
            <span className="setting-hint">{projects.length ? (s.projects.length ? "Only the ones ticked." : "None yet, so nothing you wrote is read.") : `No projects on ${at} yet.`}</span>
          </div>
          <div className="week-projects" role="group" aria-labelledby={list}>
            {projects.map((p) => (
              <label key={p} title={p}>
                <input type="checkbox" checked={s.projects.includes(p)} onChange={(e) => save({ projects: e.target.checked ? [...s.projects, p] : s.projects.filter((x) => x !== p) })} />
                {projectName(p)}
              </label>
            ))}
          </div>
        </Setting>
      )}
    </Group>
  );
}

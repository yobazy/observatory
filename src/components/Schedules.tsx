import { useState } from "react";
import { ConfirmDialog, type ConfirmDialogSpec } from "./Dialogs";
import { ScheduleDialog } from "./ScheduleDialog";
import { ago } from "../nebula/automations";
import { cadenceGroups, cadenceLine } from "../nebula/cadence";
import { KIND_LABEL } from "../nebula/harnesses";
import { flash, setState, useAppState } from "../nebula/store";
import { formOf, lastRun, OUTCOME_LABEL, PLACE_LABEL, runText, runTone, type ScheduleForm, type ScheduledTask } from "../nebula/schedules";
import { deleteSchedule, pauseSchedule, runScheduleNow, useSchedules } from "../nebula/schedulesLoad";
import type { AgentKind } from "../nebula/types";
import "../schedules.css";
import { Empty } from "./Marks";
import { Group } from "./Group";

const RUNNER: Record<string, string> = {
  serve: "This machine's serve starts the runs, with the laptop closed too.",
  app: "This app starts the runs while it's open; a serve on this machine would take over.",
};

/** Scheduled tasks on the Automations page: each with its schedule, last
 *  run and its thread, next run, and Run now, Edit, Pause. */
export function ScheduledTasks({ editing, setEditing }: { editing: ScheduleForm | "new" | null; setEditing: (f: ScheduleForm | "new" | null) => void }) {
  const state = useAppState();
  const listing = useSchedules();
  const [dialog, setDialog] = useState<ConfirmDialogSpec | null>(null);
  const tasks = listing?.tasks ?? [];
  const now = Date.now();
  /** The threads at work now: a task whose last run's thread is one is running. */
  const working = new Set(Object.values(state.agents).filter((a) => a.status === "running").map((a) => a.id));
  const projectName = (repo: string) => Object.values(state.projects).find((p) => p.repo_path === repo)?.name ?? repo.split("/").pop() ?? repo;
  const act = (what: string, p: Promise<void>) => p.catch((e) => flash(`Couldn't ${what}: ${e instanceof Error ? e.message : e}`, 6000));
  const openThread = (agentId: string) => {
    const a = state.agents[agentId];
    const w = a && state.worktrees[a.worktree_id];
    if (!a || !w) return;
    setState({ view: "sessions", selectedProject: w.project_id, selectedSession: { Agent: a.id } });
  };
  const remove = (t: ScheduledTask) =>
    setDialog({
      kind: "confirm",
      title: `Delete ${t.name}?`,
      message: "It won't run again. The threads it started stay.",
      confirm: "Delete",
      onConfirm: () => deleteSchedule(t.id),
    });

  return (
    <section className="sched" aria-labelledby="sched-heading">
      <div className="sched-head">
        <h2 id="sched-heading">Scheduled tasks</h2>
        <span className="usage-note">{listing?.runner ? RUNNER[listing.runner] : tasks.length ? "Nothing is starting runs here yet: the app or a serve takes over within a minute." : ""}</span>
      </div>
      {!tasks.length && (
        <Empty
          icon="clock"
          line="No scheduled tasks yet. Schedule a prompt to run as a thread, like a nightly triage."
          action={{ label: "Schedule a task", run: () => setEditing("new") }}
          title="A prompt that runs in a project on a schedule, as a thread that lands in your Inbox: a nightly triage, a weekly dependency bump."
        />
      )}
      {cadenceGroups(tasks, working).map((g) => (
        <Group key={g.id} id={`schedules.${g.id}`} title={g.title} items={g.jobs} className={g.id === "not running" ? "is-stopped" : undefined}>
          {(rows) => (
            <ul className="auto-list">
              {rows.map((t) => {
                const last = lastRun(t);
                const thread = [...t.runs].reverse().find((r) => r.agent && state.agents[r.agent]);
                const tone = t.enabled ? runTone(last) : null;
                return (
                  <li key={t.id} className={`auto-job sched-task${t.enabled ? "" : " is-paused"}`}>
                    <div className="auto-head sched-row">
                      <span />
                      <span className={`auto-dot${tone ? ` is-${tone}` : ""}`} aria-hidden />
                      <span className="auto-name">
                        <span className="auto-title-line">
                          <span className="auto-title">{t.name}</span>
                          <span className="auto-label" title={t.prompt}>
                            {projectName(t.repo)} · {KIND_LABEL[t.agent as AgentKind] ?? t.agent} · {PLACE_LABEL[t.where]}
                            {t.onlyIf ? " · only if" : ""}
                          </span>
                        </span>
                        <span className="auto-cadence" title={t.enabled && t.nextRun ? `Next run ${new Date(t.nextRun).toLocaleString()}` : undefined}>
                          {cadenceLine(t, now)}
                        </span>
                      </span>
                      <span className="auto-cell" title={last ? new Date(last.at).toLocaleString() : undefined}>
                        <span className="auto-k">Last run</span>
                        {last ? ago(last.at, now) : "Not yet"}
                      </span>
                      <span className={`auto-health${tone ? ` is-${tone}` : ""}`}>
                        <span className="auto-k">{last ? OUTCOME_LABEL[last.outcome] : "No runs yet"}</span>
                        <span className="auto-reason" title={last ? runText(last) : undefined}>
                          {last?.why ?? (last?.thread || "")}
                        </span>
                      </span>
                    </div>
                    <div className="sched-actions">
                      {thread?.agent && (
                        <button className="link-btn" onClick={() => openThread(thread.agent!)} title={thread.thread}>
                          Open its thread
                        </button>
                      )}
                      <button className="btn btn-sm" disabled={!!t.runNow} onClick={() => void act("run it", runScheduleNow(t.id))} title="Start a run now, whatever the schedule">
                        {t.runNow ? "Starting…" : "Run now"}
                      </button>
                      <button className="btn btn-sm" onClick={() => setEditing(formOf(t))}>
                        Edit
                      </button>
                      <button className="btn btn-sm" onClick={() => void act(t.enabled ? "pause it" : "resume it", pauseSchedule(t.id, t.enabled))}>
                        {t.enabled ? "Pause" : "Resume"}
                      </button>
                      <button className="btn btn-sm" onClick={() => remove(t)}>
                        Delete
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
            )}
          </Group>
      ))}
      {editing && <ScheduleDialog initial={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
      {dialog && <ConfirmDialog d={dialog} onClose={() => setDialog(null)} />}
    </section>
  );
}

import { useEffect, useMemo, useRef, useState } from "react";
import { Scrim } from "./Scrim";
import { useEscape } from "./Dialogs";
import { byName } from "../nebula/byName";
import { readSettings } from "../nebula/client";
import { defaultKind, enabledKinds, KIND_LABEL } from "../nebula/harnesses";
import { flash, sortedProjects, useAppState } from "../nebula/store";
import { draftOf, PLACE_LABEL, type Place, type ScheduleForm } from "../nebula/schedules";
import { saveSchedule } from "../nebula/schedulesLoad";
import type { AgentKind } from "../nebula/types";

const KINDS: { kind: ScheduleForm["kind"]; label: string }[] = [
  { kind: "daily", label: "Every day" },
  { kind: "weekdays", label: "Weekdays" },
  { kind: "hours", label: "Every N hours" },
  { kind: "weekly", label: "Weekly" },
];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const PLACES: Place[] = ["main", "new", "reuse"];
const PLACE_HINT: Record<Place, string> = {
  main: "Works in the project's main checkout, as it is.",
  new: "Makes a worktree from the project's base branch for each run.",
  reuse: "Makes one worktree on the first run and comes back to it each time.",
};

/** New automation, or Edit: a prompt that runs in a project on a schedule,
 *  as a thread. The machine saves it (schedules_save) and runs it. */
export function ScheduleDialog({ initial, onClose }: { initial: ScheduleForm | null; onClose: () => void }) {
  const state = useAppState();
  const projects = useMemo(() => sortedProjects(state), [state.projects]);
  const [f, setF] = useState<ScheduleForm>(
    () =>
      initial ?? {
        name: "",
        prompt: "",
        repo: projects.find((p) => p.id === state.selectedProject)?.repo_path ?? projects[0]?.repo_path ?? "",
        agent: "claude",
        kind: "daily",
        time: "09:00",
        every: 3,
        day: 1,
        where: "main",
        onlyIf: "",
        enabled: true,
      },
  );
  const [kinds, setKinds] = useState<AgentKind[]>(["claude"]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const nameBox = useRef<HTMLInputElement>(null);
  useEscape(onClose, busy);
  useEffect(() => nameBox.current?.focus(), []);
  useEffect(() => {
    void readSettings().then(
      (s) => {
        const on = enabledKinds(s);
        setKinds(on.length ? on : ["claude"]);
        if (!initial) setF((x) => ({ ...x, agent: defaultKind(s) }));
      },
      () => {},
    );
  }, [initial]);
  const put = <K extends keyof ScheduleForm>(k: K, v: ScheduleForm[K]) => setF((x) => ({ ...x, [k]: v }));

  async function submit() {
    if (busy) return;
    const made = draftOf(f, Date.now());
    if ("error" in made) {
      setError(made.error);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await saveSchedule(made.draft);
      flash(f.id ? `Saved ${f.name.trim()}` : `${f.name.trim()} is scheduled`, 3000);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  }

  const shown = kinds.includes(f.agent as AgentKind) ? kinds : [...kinds, f.agent as AgentKind];
  return (
    <Scrim onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <form
        className="dialog sched-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="sched-title"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <h2 id="sched-title">{f.id ? `Edit ${initial?.name ?? "automation"}` : "New automation"}</h2>
        <div className="field">
          <label htmlFor="sched-name">Name</label>
          <input id="sched-name" ref={nameBox} value={f.name} onChange={(e) => put("name", e.target.value)} placeholder="Nightly triage" spellCheck={false} />
        </div>
        <textarea
          className="task-box"
          rows={4}
          value={f.prompt}
          onChange={(e) => put("prompt", e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && e.metaKey) {
              e.preventDefault();
              void submit();
            }
          }}
          placeholder="What should the agent do each time? It starts as a thread with this as its first message."
          aria-label="Prompt"
        />
        <div className="field">
          <label htmlFor="sched-project">Project</label>
          <select id="sched-project" aria-label="Project" value={f.repo} onChange={(e) => put("repo", e.target.value)}>
            {!projects.some((p) => p.repo_path === f.repo) && <option value={f.repo}>{f.repo || "Pick one…"}</option>}
            {byName(projects).map((p) => (
              <option key={p.id} value={p.repo_path}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
        {shown.length > 1 && (
          <div className="field">
            <span className="field-label" id="sched-agent">
              Agent
            </span>
            <div className="segmented" role="radiogroup" aria-labelledby="sched-agent">
              {shown.map((k) => (
                <button type="button" key={k} role="radio" aria-checked={f.agent === k} className={f.agent === k ? "is-on" : ""} onClick={() => put("agent", k)}>
                  {KIND_LABEL[k] ?? k}
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="field">
          <span className="field-label" id="sched-when">
            Runs
          </span>
          <div className="sched-when">
            <div className="segmented" role="radiogroup" aria-labelledby="sched-when">
              {KINDS.map((k) => (
                <button type="button" key={k.kind} role="radio" aria-checked={f.kind === k.kind} className={f.kind === k.kind ? "is-on" : ""} onClick={() => put("kind", k.kind)}>
                  {k.label}
                </button>
              ))}
            </div>
            <div className="sched-when-row">
              {f.kind === "hours" && (
                <>
                  every
                  <input
                    type="number"
                    min={1}
                    max={168}
                    value={f.every}
                    onChange={(e) => put("every", Number(e.target.value))}
                    aria-label="Hours between runs"
                    className="sched-num"
                  />
                  hours, from
                </>
              )}
              {f.kind === "weekly" && (
                <>
                  on
                  <select value={f.day} onChange={(e) => put("day", Number(e.target.value))} aria-label="Day of the week">
                    {DAYS.map((d, i) => (
                      <option key={d} value={i}>
                        {d}
                      </option>
                    ))}
                  </select>
                </>
              )}
              {f.kind !== "hours" && "at"}
              <input type="time" value={f.time} onChange={(e) => put("time", e.target.value)} aria-label="Time" className="sched-time" />
              <span className="hint">this machine's time</span>
            </div>
          </div>
        </div>
        <div className="field">
          <label htmlFor="sched-where">Where</label>
          <select id="sched-where" aria-label="Where" value={f.where} onChange={(e) => put("where", e.target.value as Place)} title={PLACE_HINT[f.where]}>
            {PLACES.map((p) => (
              <option key={p} value={p}>
                {PLACE_LABEL[p]}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="sched-only-if">Only if</label>
          <input
            id="sched-only-if"
            className="auto-mono"
            value={f.onlyIf}
            onChange={(e) => put("onlyIf", e.target.value)}
            placeholder="Optional: a command run first in the project; non-zero skips the run"
            spellCheck={false}
          />
        </div>
        <label className="field-check">
          <input type="checkbox" checked={f.enabled} onChange={(e) => put("enabled", e.target.checked)} />
          On: runs on its schedule (off keeps it, paused)
        </label>
        {error && (
          <p className="dialog-error" role="alert">
            {error}
          </p>
        )}
        <footer className="dialog-foot">
          <span className="hint">Runs on this machine.</span>
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {f.id ? "Save" : "Schedule it"}
          </button>
        </footer>
      </form>
    </Scrim>
  );
}

import { useEffect, useMemo, useRef, useState } from "react";
import {
  dismissMoment,
  momentProject,
  momentShot,
  noteMoment,
  taskMoment,
  useMark,
  type MarkState,
  type MomentBox,
  type MomentMarks as Marks,
} from "../nebula/moments";
import { getState, sortedProjects, useAppState } from "../nebula/store";
import { MomentMarks, markedPng } from "./MomentMarks";
import { usePresence } from "./usePresence";
import { useRunOn } from "./RunOnField";

type Saved = Extract<MarkState, { kind: "saved" }>;

/** After ⇧⌘M (moments.ts): the screenshot fills the window to box what you
 *  mean on (MomentMarks.tsx), and this card says the moment's saved and its
 *  path copied, and takes a line on what you noticed. ↵ saves both, ⌘↵
 *  starts a task on it in the background, on this Mac or another machine
 *  (the moment copied there), Esc goes without either. */
export function MomentCard() {
  const mark = useMark();
  const state = useAppState();
  const projects = useMemo(() => sortedProjects(state), [state.projects]);
  const [note, setNote] = useState("");
  const [project, setProject] = useState("");
  const [shot, setShot] = useState<HTMLImageElement | null>(null);
  const [boxes, setBoxes] = useState<MomentBox[]>([]);
  const [top, setTop] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  // Where the task runs, as New task picks it (RunOnField.tsx): where the
  // project's last task ran, else Settings' "New tasks run on".
  const runOn = useRunOn(state, state.projects[project], null);
  const canStart = !!project && !runOn.cantRun;
  const start = () => {
    if (!canStart) return;
    runOn.remember();
    void taskMoment(project, note, marks(), runOn.runProject ? { machine: runOn.machine, projectId: runOn.runProject } : undefined);
  };

  // The saved moment stays on screen while it leaves.
  const open = mark.kind === "saved";
  const last = useRef<Saved | null>(null);
  if (open) last.current = mark;
  const shown = last.current;
  const { mounted, state: presence } = usePresence(open);

  useEffect(() => {
    if (mark.kind === "saved") {
      setNote("");
      setShot(null);
      setBoxes([]);
      setTop(false);
      setProject(momentProject(getState()) ?? "");
      runOn.pick(undefined);
      field.current?.focus();
    }
    if (mark.kind !== "error") return;
    const t = setTimeout(dismissMoment, 5000);
    return () => clearTimeout(t);
  }, [mark]);

  // The screenshot, once it's saved, to draw on.
  const dir = mark.kind === "saved" && !mark.noScreenshot ? mark.dir : null;
  useEffect(() => {
    if (!dir) return;
    let url: string | null = null;
    let gone = false;
    void momentShot(dir).then((src) => {
      if (!src) return;
      url = src;
      if (gone) return URL.revokeObjectURL(src);
      const el = new Image();
      el.onload = () => !gone && setShot(el);
      el.src = src;
    });
    return () => {
      gone = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [dir]);
  useEffect(() => {
    if (!mounted) setShot(null);
  }, [mounted]);

  const undo = () => setBoxes((b) => b.slice(0, -1));
  // Esc from anywhere while it's open; ⌘Z takes back a box unless it's
  // undoing typing.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        dismissMoment();
      } else if (e.metaKey && !e.shiftKey && e.key === "z" && (document.activeElement !== field.current || !field.current?.value)) {
        e.preventDefault();
        e.stopPropagation();
        undo();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open]);

  const marks = (): Marks | undefined => (shot && boxes.length ? { boxes, png: markedPng(shot, boxes) } : undefined);

  if (mark.kind === "error")
    return (
      <div className="notice moment-float" role="alert">
        Couldn’t mark this moment: {mark.message}
      </div>
    );
  // Nothing while it saves, so the screenshot is what you saw.
  if (!mounted || !shown) return null;

  return (
    <>
      {shot && <MomentMarks img={shot} boxes={boxes} onBoxes={setBoxes} state={presence} />}
      <form
        className={`notice moment-float moment-card${top ? " is-top" : ""}`}
        data-state={presence}
        inert={!open || undefined}
        role="dialog"
        aria-label="Marked moment"
        onSubmit={(e) => {
          e.preventDefault();
          void noteMoment(note, marks());
        }}
      >
        <p>
          <strong>Marked.</strong> Its path is copied: paste it wherever you’re reporting this.
          {shot && " Drag on the screen to box what you mean."}
          {shown.noScreenshot && <span className="moment-hint"> {shown.noScreenshot}</span>}
        </p>
        <input
          ref={field}
          className="setting-input"
          value={note}
          placeholder="What did you notice? (optional)"
          aria-label="What did you notice"
          spellCheck={false}
          onChange={(e) => setNote(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && e.metaKey && canStart) {
              e.preventDefault();
              start();
            }
          }}
        />
        <div className="moment-actions">
          <select
            value={project}
            onChange={(e) => {
              setProject(e.target.value);
              runOn.pick(undefined);
            }}
            aria-label="Project for the task"
            title="Where “Start task” starts one"
          >
            <option value="" disabled>
              Project…
            </option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          {runOn.choices.length > 1 && (
            <select
              className="moment-machine"
              value={runOn.machine ?? ""}
              onChange={(e) => runOn.pick(e.target.value || null)}
              aria-label="Machine for the task"
              title={runOn.cantRun ?? "Where “Start task” runs: the moment is copied there for it"}
            >
              {runOn.choices.map((c) => (
                <option key={c.machine ?? ""} value={c.machine ?? ""} disabled={!c.ready || !c.projectId}>
                  {c.label}
                  {!c.ready ? " · unreachable" : !c.projectId ? " · not set up" : ""}
                </option>
              ))}
            </select>
          )}
          {boxes.length > 0 && (
            <button type="button" className="link-btn moment-boxes" onClick={undo} title="Take back the last box (⌘Z)">
              {boxes.length} {boxes.length === 1 ? "box" : "boxes"} · Undo
            </button>
          )}
          {shot && (
            <button
              type="button"
              className="icon-btn"
              onClick={() => setTop((t) => !t)}
              aria-label={top ? "Move this card to the bottom" : "Move this card to the top"}
              title={top ? "Move this card to the bottom, to box what’s under it" : "Move this card to the top, to box what’s under it"}
            >
              {top ? "↓" : "↑"}
            </button>
          )}
          <button type="button" className="btn btn-sm" onClick={dismissMoment}>
            Skip
          </button>
          <button type="submit" className="btn btn-sm">
            Save
          </button>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            disabled={!canStart}
            onClick={start}
            title={
              runOn.cantRun ??
              `Start an agent${runOn.machine ? ` on ${runOn.machine}` : ""} that fixes this in its own worktree and opens a PR for a second agent to review and merge. You stay where you are (⌘↵)`
            }
          >
            Start task
          </button>
        </div>
      </form>
    </>
  );
}

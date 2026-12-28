import { useEffect, useMemo, useRef, useState } from "react";
import { byName } from "../nebula/byName";
import {
  dismissMoment,
  focusBack,
  momentProject,
  momentShot,
  noteMoment,
  taskMoment,
  tellDraft,
  useMark,
  type MarkState,
  type MomentAgent,
  type MomentBox,
  type MomentMarks as Marks,
} from "../nebula/moments";
import { getState, sortedProjects, useAppState } from "../nebula/store";
import { readSettings } from "../nebula/client";
import { defaultKind, enabledKinds, KIND_LABEL } from "../nebula/harnesses";
import type { AgentKind } from "../nebula/types";
import { MomentMarks, markedPng } from "./MomentMarks";
import { StartModel } from "./StartModel";
import { usePresence } from "./usePresence";
import { useRunOn } from "./RunOnField";

function fitCard(el: HTMLElement, x: number, y: number) {
  return {
    left: Math.max(0, Math.min(x, innerWidth - el.offsetWidth)),
    top: Math.max(0, Math.min(y, innerHeight - el.offsetHeight)),
  };
}

type Saved = Extract<MarkState, { kind: "saved" }>;

/** After ⇧⌘M (moments.ts): a card in the corner, with the app still yours to
 *  use behind it, says the moment's saved and its path copied, and takes a
 *  line on what you noticed. Its picture opens to fill the window and box
 *  what you mean on (MomentMarks.tsx). ↵ saves both, ⌘↵ queues a task on it,
 *  on this Mac or another machine (the moment copied there), with the agent
 *  and model picked for it, Esc goes without either. Focus goes back to where it was. */
export function MomentCard() {
  const mark = useMark();
  const state = useAppState();
  const projects = useMemo(() => sortedProjects(state), [state.projects]);
  const [note, setNote] = useState("");
  const [project, setProject] = useState("");
  const [shot, setShot] = useState<HTMLImageElement | null>(null);
  const [boxes, setBoxes] = useState<MomentBox[]>([]);
  const [drawing, setDrawing] = useState(false);
  const [pinnedTop, setTop] = useState(false);
  // The agent, model and effort for this one's task; Settings' until picked.
  const [agent, setAgent] = useState<MomentAgent | null>(null);
  const [settings, setSettings] = useState<Record<string, unknown>>({});
  const kind = agent?.kind ?? defaultKind(settings);
  const kinds = [...new Set([...enabledKinds(settings), kind])];
  const field = useRef<HTMLInputElement>(null);
  const card = useRef<HTMLFormElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  const grip = useRef<{ id: number; x: number; y: number } | null>(null);
  const open = mark.kind === "saved";
  const moved = position !== null;
  const top = position ? position.top < innerHeight / 2 : pinnedTop;
  useEffect(() => {
    const el = card.current;
    if (!el || !moved || !open) return;
    const fit = () => setPosition((p) => p && fitCard(el, p.left, p.top));
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    window.addEventListener("resize", fit);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", fit);
    };
  }, [moved, open]);
  const cameFrom = useRef<HTMLElement | null>(null);
  // Where the task runs, as New task picks it (RunOnField.tsx): where the
  // project's last task ran, else Settings' "New tasks run on".
  const runOn = useRunOn(state, state.projects[project], null);
  const canStart = !!project && !runOn.cantRun;
  const start = () => {
    if (!canStart) return;
    runOn.remember();
    void taskMoment(project, note, marks(), runOn.runProject ? { machine: runOn.machine, projectId: runOn.runProject } : undefined, agent ?? undefined);
  };

  // The saved moment stays on screen while it leaves.
  const last = useRef<Saved | null>(null);
  if (open) last.current = mark;
  const shown = last.current;
  const { mounted, state: presence } = usePresence(open);
  const picture = usePresence(open && drawing);

  useEffect(() => {
    if (mark.kind === "saved") {
      setNote("");
      setShot(null);
      setBoxes([]);
      setTop(false);
      setPosition(null);
      grip.current = null;
      setDrawing(false);
      setProject(momentProject(getState()) ?? "");
      runOn.pick(undefined);
      setAgent(null);
      void readSettings().then(setSettings, () => {});
      const was = document.activeElement as HTMLElement | null;
      cameFrom.current = focusBack(was, { page: document.body, inCard: !!card.current?.contains(was), kept: cameFrom.current });
      field.current?.focus();
    } else if (mark.kind === "idle") {
      // Back to the terminal or box you were in, unless you've moved on.
      const now = document.activeElement;
      if (!now || now === document.body || card.current?.contains(now)) cameFrom.current?.focus();
      cameFrom.current = null;
    }
    if (mark.kind !== "error") return;
    const t = setTimeout(dismissMoment, 5000);
    return () => clearTimeout(t);
  }, [mark]);

  // The card's buttons come and go (the picture, Undo), and WebKit takes
  // focus from the note for a click on any: it goes back, so typing, ⌘↵ and
  // Esc carry on.
  useEffect(() => {
    if (open) field.current?.focus();
  }, [drawing, top, boxes.length]);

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
  // Over the picture, Esc puts it away and ⌘Z takes back a box unless it's
  // undoing typing. In the corner, Esc is the card's only from inside it:
  // the app behind keeps its own.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      // The model menu open over the card has its own keys.
      if (document.activeElement?.closest(".strip-menu")) return;
      if (e.key === "Escape" && (drawing || card.current?.contains(document.activeElement))) {
        e.preventDefault();
        e.stopPropagation();
        if (drawing) setDrawing(false);
        else dismissMoment();
      } else if (drawing && e.metaKey && !e.shiftKey && e.key === "z" && (document.activeElement !== field.current || !field.current?.value)) {
        e.preventDefault();
        e.stopPropagation();
        undo();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, drawing]);

  const marks = (): Marks | undefined => (shot && boxes.length ? { boxes, png: markedPng(shot, boxes) } : undefined);
  useEffect(() => {
    tellDraft(open ? () => ({ note, marks: marks() }) : null);
    return () => tellDraft(null);
  });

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
      {shot && picture.mounted && <MomentMarks img={shot} boxes={boxes} onBoxes={setBoxes} state={picture.state} />}
      <form
        ref={card}
        style={position ? { ...position, bottom: "auto", right: "auto", margin: 0 } : undefined}
        className={`notice moment-float moment-card${drawing ? (top ? " is-top" : "") : " is-corner"}`}
        data-state={presence}
        inert={!open || undefined}
        role="dialog"
        aria-label="Marked moment"
        onSubmit={(e) => {
          e.preventDefault();
          void noteMoment(note, marks());
        }}
        // From the pickers too, not only the note.
        onKeyDown={(e) => {
          if (e.key === "Enter" && e.metaKey && canStart) {
            e.preventDefault();
            start();
          }
        }}
      >
        <div
          className="moment-head"
          title="Drag to move this card"
          onPointerDown={(e) => {
            if (!e.isPrimary || e.button !== 0 || (e.target as Element).closest("button")) return;
            e.preventDefault();
            const el = card.current!;
            grip.current = { id: e.pointerId, x: e.clientX - el.offsetLeft, y: e.clientY - el.offsetTop };
            if (e.isTrusted) e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            const g = grip.current;
            if (!g || g.id !== e.pointerId) return;
            setPosition(fitCard(card.current!, e.clientX - g.x, e.clientY - g.y));
          }}
          onPointerUp={() => (grip.current = null)}
          onLostPointerCapture={() => (grip.current = null)}
        >
          {shot && !drawing && (
            <button type="button" className="moment-thumb" onClick={() => setDrawing(true)} aria-label="Box what you mean on the picture" title="Box what you mean on the picture">
              <img src={shot.src} alt="" draggable={false} />
            </button>
          )}
          <p>
            <strong>Marked.</strong> Its path is copied.
            {shot && (drawing ? " Drag on the picture to box what you mean." : boxes.length ? ` ${boxes.length} boxed; click the picture to change that.` : " Click the picture to box what you mean.")}
            {shown.noScreenshot && <span className="moment-hint"> {shown.noScreenshot}</span>}
          </p>
        </div>
        <input
          ref={field}
          className="setting-input"
          value={note}
          placeholder="What did you notice? (optional)"
          aria-label="What did you notice"
          spellCheck={false}
          onChange={(e) => setNote(e.target.value)}
        />
        <div className="moment-agent">
          {kinds.length > 1 && (
            <select value={kind} onChange={(e) => setAgent({ kind: e.target.value as AgentKind })} aria-label="Agent for the task" title="The agent “Start task” starts">
              {kinds.map((k) => (
                <option key={k} value={k}>
                  {KIND_LABEL[k]}
                </option>
              ))}
            </select>
          )}
          <StartModel kind={kind} settings={settings} picked={agent ?? {}} onPick={(p) => setAgent({ ...p, kind })} machine={runOn.machine} card={top && (drawing || moved) ? "down" : "up"} apart />
        </div>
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
            {byName(projects).map((p) => (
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
          {drawing && boxes.length > 0 && (
            <button type="button" className="link-btn moment-boxes" onClick={undo} title="Take back the last box (⌘Z)">
              {boxes.length} {boxes.length === 1 ? "box" : "boxes"} · Undo
            </button>
          )}
          {drawing && (
            <button
              type="button"
              className="icon-btn"
              onClick={() => {
                setPosition(null);
                setTop(!top);
              }}
              aria-label={top ? "Move this card to the bottom" : "Move this card to the top"}
              title={top ? "Move this card to the bottom, to box what’s under it" : "Move this card to the top, to box what’s under it"}
            >
              {top ? "↓" : "↑"}
            </button>
          )}
          {drawing ? (
            <button type="button" className="btn btn-sm" onClick={() => setDrawing(false)}>
              Back
            </button>
          ) : (
            <button type="button" className="btn btn-sm" onClick={dismissMoment}>
              Skip
            </button>
          )}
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
              `Start an agent${runOn.machine ? ` on ${runOn.machine}` : ""} that fixes this in its own worktree and opens a PR for a second agent to review and merge. Two run at once and the rest wait their turn. You stay where you are (⌘↵)`
            }
          >
            Start task
          </button>
        </div>
      </form>
    </>
  );
}

import { reviewer } from "./fluidDesign";
import { useFluid } from "./FluidLayout";
import { FluidFeedback } from "./FluidFeedback";
import { useEffect, useMemo, useRef, useState } from "react";
import { byName } from "../nebula/byName";
import { useGrow } from "./launch/useGrow";
import { GeminiModel, Part, useMachineItems } from "./launch/RunLine";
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
import { useOpened, useWorkspaces } from "../nebula/workspaceStore";
import { lastWorkspace, rememberWorkspace, workspaceAt, workspaceChoices } from "../nebula/workspaceStarts";
import { homeAgent } from "../nebula/gemini";
import { defaultKind, enabledKinds, KIND_LABEL, settingsThere } from "../nebula/harnesses";
import { MomentMarks, markedPng } from "./MomentMarks";
import { StartModel } from "./StartModel";
import { usePresence } from "./usePresence";
import { useRunOn, useSettingsOn } from "./RunOnField";
import "./moments.css";

function fitCard(el: HTMLElement, x: number, y: number) {
  return {
    left: Math.max(0, Math.min(x, innerWidth - el.offsetWidth)),
    top: Math.max(0, Math.min(y, innerHeight - el.offsetHeight)),
  };
}

type Saved = Extract<MarkState, { kind: "saved" }>;

/** After ⇧⌘M (moments.ts): a card in the corner, with the app still yours to
 *  use behind it, says the moment's saved and its path copied, and takes
 *  what you noticed, with New task's run line for where a task on it runs. Its picture opens to fill the window and box
 *  what you mean on (MomentMarks.tsx). ↵ saves both (⇧↵ is a new line), ⌘↵ sends to the chosen thread or queues a task,
 *  on this Mac or another machine (the moment copied there), with the agent
 *  and model picked for it, Esc goes without either. Focus goes back to where it was. */
export function MomentCard() {
  const mark = useMark();
  const fluid = useFluid();
  const [target, setTarget] = useState<string | null>("");
  const feedback = fluid && target !== "";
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
  const field = useRef<HTMLTextAreaElement>(null);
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
  const there = useSettingsOn(runOn.machine);
  const targetSettings = settingsThere(settings, there);
  const enabled = enabledKinds(targetSettings);
  const usual = defaultKind(targetSettings);
  const gem = homeAgent(runOn.machine ? there : settings, enabled, { kind: agent?.kind ?? usual, picked: agent ?? {} }, agent?.kind, agent?.kind === "custom" ? agent.model : null);
  const kind = gem.kind;
  const kinds = [...new Set([...gem.kinds, kind])];
  const machines = useMachineItems(runOn.choices, runOn.machine, runOn.pick);
  // The workspace its thread joins: the one the last moment's went in, until
  // picked. One on another machine moves the task there.
  const [group, setGroup] = useState<string | null>(null);
  const groups = workspaceChoices(state, useWorkspaces(), runOn.choices, useOpened());
  const workspace = workspaceAt(groups, group, runOn.machine);
  const canStart = !!project && !runOn.cantRun && !gem.blocked;
  const start = () => {
    if (!canStart) return;
    runOn.remember();
    // With none to pick from, there was no saying no to the last one.
    if (groups.length) rememberWorkspace(workspace?.id ?? null);
    const picked: MomentAgent | undefined = gem.preset
      ? { kind: "custom", model: gem.model.model ?? undefined, preset: { ...gem.preset, model: gem.model.model ?? null } }
      : agent ?? undefined;
    void taskMoment(project, note, marks(), runOn.runProject ? { machine: runOn.machine, projectId: runOn.runProject, workspaceId: workspace?.id } : undefined, picked);
  };

  // The saved moment stays on screen while it leaves.
  const last = useRef<Saved | null>(null);
  if (open) last.current = mark;
  const shown = last.current;
  const { mounted, state: presence } = usePresence(open);
  const picture = usePresence(open && drawing);
  useGrow(field, note, mounted);

  useEffect(() => {
    if (mark.kind === "saved") {
      setNote("");
      setTarget(reviewer() || (mark.design ? null : ""));
      setShot(null);
      setBoxes([]);
      setTop(false);
      setPosition(null);
      grip.current = null;
      setDrawing(false);
      setProject(momentProject(getState()) ?? "");
      runOn.pick(undefined);
      setGroup(lastWorkspace());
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
      // A picker's menu open over the card has its own keys.
      if (document.activeElement?.closest(".strip-menu, .menu")) return;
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
  const save = () => void noteMoment(note, marks());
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
        className={`notice moment-float moment-card${drawing ? ` is-wide${top ? " is-top" : ""}` : " is-corner"}`}
        data-state={presence}
        inert={!open || undefined}
        role="dialog"
        aria-label="Marked moment"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
        // From the pickers too, not only the note.
        onKeyDown={(e) => {
          if (e.key === "Enter" && e.metaKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            e.stopPropagation();
            if (feedback) card.current?.querySelector<HTMLButtonElement>("[data-send-feedback]")?.click();
            else if (canStart) start();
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
          <div className="moment-says">
            <h2>Moment marked</h2>
            <p>
              {drawing ? "Drag on the picture to box what you mean." : boxes.length ? `${boxes.length} boxed. Click the picture to change that.` : shot ? "Path copied. Click the picture to box what you mean." : "Path copied."}
              {shown.noScreenshot && ` ${shown.noScreenshot}`}
            </p>
          </div>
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
        </div>
        <textarea
          ref={field}
          className="task-box moment-note"
          rows={2}
          value={note}
          placeholder="What did you notice? (optional)"
          aria-label="What did you notice"
          spellCheck={false}
          onChange={(e) => setNote(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.shiftKey || e.metaKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            save();
          }}
        />
        {fluid && mark.kind === "saved" && <FluidFeedback target={target} setTarget={setTarget} key={mark.dir} mark={mark} note={note} marks={marks} />}
        {/* A press on a picker leaves the focus in the note, for its menu to give back. */}
        {!feedback && <div className="task-run" role="group" aria-label="Where and how a task on it runs" onMouseDown={(e) => e.preventDefault()}>
          <span className="task-run-pair">
            <span className="task-run-word">In</span>
            <Part
              name="Project"
              words={state.projects[project]?.name ?? "Pick a project"}
              items={byName(projects).map((p) => ({
                label: p.name,
                checked: p.id === project,
                run: () => {
                  setProject(p.id);
                  runOn.pick(undefined);
                },
              }))}
              note="The project a task on it is for"
              over
            />
          </span>
          {runOn.choices.length > 1 && (
            <span className="task-run-pair">
              <span className="task-run-word">on</span>
              <Part name="Machine" words={runOn.chosen?.label ?? "This Mac"} items={machines} changed={!!runOn.cantRun} note="Where the task runs: the moment is copied there for it" over />
            </span>
          )}
          {groups.length > 0 && (
            <span className="task-run-pair">
              <span className="task-run-word">workspace</span>
              <Part
                name="Workspace"
                words={workspace?.name ?? "None"}
                items={[
                  { label: "None", checked: !workspace, run: () => setGroup(null) },
                  ...groups.map((g, i) => ({
                    label: g.workspace.name,
                    // Picking it moves the task to its machine.
                    hint: g.machine === runOn.machine ? undefined : `on ${g.machine ?? "This Mac"}`,
                    separated: i === 0,
                    checked: g.workspace === workspace,
                    run: () => {
                      setGroup(g.workspace.id);
                      runOn.pick(g.machine);
                    },
                  })),
                ]}
                note="The workspace the task’s thread joins once it starts"
                over
              />
            </span>
          )}
          <span className="task-run-pair">
            <span className="task-run-word">with</span>
            {kinds.length > 1 ? (
              <Part
                name="Agent"
                words={kind === "custom" ? "Gemini" : KIND_LABEL[kind]}
                items={kinds.map((k) => ({ label: k === "custom" ? "Gemini" : KIND_LABEL[k], checked: k === kind, run: () => setAgent({ kind: k }) }))}
                changed={kind !== usual}
                over
              />
            ) : (
              <span className="task-run-fixed">{kind === "custom" ? "Gemini" : KIND_LABEL[kind]}</span>
            )}
          </span>
          {kind === "custom" ? (
            gem.preset && <GeminiModel task={gem.task} picked={gem.model.model ?? null} onPick={(m) => setAgent({ kind: "custom", model: m ?? undefined })} disabled={false} over />
          ) : (
            <StartModel kind={kind} settings={targetSettings} picked={agent ?? {}} onPick={(p) => setAgent({ ...p, kind })} machine={runOn.machine} over apart />
          )}
        </div>}
        <div className="moment-foot">
          {feedback ? <button type="button" className="link-btn" onClick={() => setTarget("")}>Separate task…</button> : <span className="moment-foot-note" role="status">
            {project ? runOn.cantRun : ""}
          </span>}
          {drawing ? (
            <button type="button" className="btn" onClick={() => setDrawing(false)} title="Back to the app, keeping the boxes (Esc)">
              Back
            </button>
          ) : (
            <button type="button" className="btn" onClick={dismissMoment} title="Close this without a note. The moment stays saved (Esc)">
              Skip
            </button>
          )}
          <button type="submit" className="btn" title="Keep the note and boxes with the moment, and start nothing (↵)">
            Save
          </button>
          {!feedback && <button
            type="button"
            className="btn btn-primary"
            disabled={!canStart}
            onClick={start}
            title={
              runOn.cantRun ??
              `Start an agent${runOn.machine ? ` on ${runOn.machine}` : ""} that fixes this in its own worktree and opens a PR for a second agent to review and merge. Two run at once and the rest wait their turn. You stay where you are (⌘↵)`
            }
          >
            {fluid ? "Start separate task" : "Start task"}
            <kbd aria-hidden>⌘↵</kbd>
          </button>}
        </div>
      </form>
    </>
  );
}

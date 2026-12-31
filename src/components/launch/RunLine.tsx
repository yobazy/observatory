// New task's run line (LaunchDialog.tsx): where and how the task will run,
// as one sentence under the task box, "On pc in the main checkout with
// Claude, Opus · high, care Standard". Each part is a button that opens its
// choices, so the box above keeps the room and nothing about the start is
// out of sight.
import { named } from "../../nebula/copies";
import { useRef, useState, type ReactNode } from "react";
import { defaultKind, enabledKinds } from "../../nebula/actions";
import type { CareDefault, CareLevel } from "../../nebula/care";
import { careRows, careWords, FAN_OUT, NEW_WORKTREE, whereRows, whereWords } from "../../nebula/runLine";
import type { RunOnChoice } from "../../nebula/runOn";
import { writeSetting } from "../../nebula/settings";
import { KIND_LABEL, settingsStem } from "../../nebula/status";
import { flash } from "../../nebula/store";
import type { GeminiTask } from "../../nebula/gemini";
import type { AgentKind, Worktree } from "../../nebula/types";
import { AttachMenu } from "../AttachMenu";
import { ContextMenu, type MenuItem } from "../Menu";
import { retryMachine, useMachineWord } from "../RunOnField";
import { LimitSuggestion } from "./LimitSuggestion";
import "./launch.css";

type Settings = Record<string, unknown>;

const WHERE_HINT: Record<string, string> = {
  [NEW_WORKTREE]: "A copy on a branch of its own, so it can't trip over other work",
  [FAN_OUT]: "The same task tried more than once, to keep the best",
};

/** One part of the line: its words, and the menu they open. */
export function Part({ name, words, items, changed, disabled, note, over }: { name: string; words: string; items: MenuItem[]; changed?: boolean; disabled?: boolean; note?: string; over?: boolean }) {
  const [at, setAt] = useState<DOMRect | null>(null);
  // A press on the button while its menu is open closes it (the menu sees
  // the press first): the click that follows mustn't open it again.
  const closed = useRef(0);
  const shut = useRef(false);
  return (
    <>
      <button
        type="button"
        className={`run-part${changed ? " is-changed" : ""}`}
        onMouseDown={() => (shut.current = performance.now() - closed.current < 80)}
        data-part={name.toLowerCase()}
        aria-haspopup="menu"
        aria-expanded={!!at}
        aria-label={`${name}: ${words}`}
        title={note}
        disabled={disabled}
        onClick={(e) => {
          if (!shut.current) setAt(e.currentTarget.getBoundingClientRect());
          shut.current = false;
        }}
      >
        <span className="run-part-words">{words}</span>
        <span className="run-part-caret" aria-hidden>
          ▾
        </span>
      </button>
      {at && (
        <ContextMenu
          // Each part is one choice of several.
          items={items.map((i) => (i.checked === undefined ? i : { ...i, radio: true }))}
          x={at.left}
          y={at.bottom + 4}
          above={at.top - 4}
          label={name}
          over={over}
          onClose={() => {
            closed.current = performance.now();
            setAt(null);
          }}
        />
      )}
    </>
  );
}

/** The machines a task can run on, as its menu has them. One out of reach
 *  can't be picked: it's offered a retry instead. */
export function useMachineItems(choices: RunOnChoice[], machine: string | null, onMachine: (machine: string | null) => void): MenuItem[] {
  const word = useMachineWord();
  return [
    ...choices.filter((c) => c.ready).map((c) => ({ label: c.label, hint: word(c) ?? undefined, checked: c.machine === machine, run: () => onMachine(c.machine) })),
    ...choices
      .filter((c) => !c.ready && c.machine)
      .map((c, i) => ({ label: `Try ${c.label} again`, hint: word(c) ?? undefined, separated: i === 0, run: () => retryMachine(c.machine!) })),
  ];
}

export function RunLine(p: {
  /** More than one: the machine is said, and can be picked. */
  choices: RunOnChoice[];
  machine: string | null;
  onMachine: (machine: string | null) => void;
  /** The project on the machine picked; none there, no checkout to pick. */
  runProject: string | null;
  worktrees: Worktree[];
  where: string;
  onWhere: (where: string) => void;
  enabled: AgentKind[];
  kind: AgentKind;
  /** Picked here, rather than what the box opened on. */
  kindPicked: boolean;
  onKind: (k: AgentKind) => void;
  /** Takes the agent offered when this one's plan is short, for this task
   *  only; absent when the agent isn't the box's to suggest. */
  onRoute?: (k: AgentKind) => void;
  gemini: GeminiTask;
  preset: string;
  onPreset: (name: string) => void;
  settings: Settings;
  onSettings: (s: Settings) => void;
  care: CareLevel | null;
  onCare: (c: CareLevel | null) => void;
  inherited: { level: CareDefault; from: string };
  /** The model and effort button (StartModel.tsx). */
  model: ReactNode;
  busy: boolean;
}) {
  const machines = useMachineItems(p.choices, p.machine, p.onMachine);
  const fanning = p.where === FAN_OUT;
  const chosen = p.choices.find((c) => c.machine === p.machine);

  const wheres: MenuItem[] = whereRows(p.worktrees.map(named)).map((r) => ({
    label: r.label,
    hint: WHERE_HINT[r.id] ?? (p.worktrees.find((w) => w.id === r.id)?.is_main ? "Your own copy of the project, as it is now" : undefined),
    separated: r.separated,
    checked: r.id === p.where,
    run: () => p.onWhere(r.id),
  }));

  // One that's on only on the machine picked can't be this one's default.
  const canDefault = defaultKind(p.settings) !== p.kind && enabledKinds(p.settings).includes(p.kind);
  async function makeDefault() {
    try {
      await writeSetting("quick_prompt_kind", settingsStem(p.kind));
      p.onSettings({ ...p.settings, quick_prompt_kind: settingsStem(p.kind) });
      flash(`New tasks start with ${KIND_LABEL[p.kind]} now`);
    } catch (e) {
      flash(`Couldn't make ${KIND_LABEL[p.kind]} the default: ${e instanceof Error ? e.message : e}`);
    }
  }
  const agents: MenuItem[] = [
    ...p.enabled.map((k) => ({
      label: KIND_LABEL[k],
      checked: !p.preset && k === p.kind,
      run: () => (p.onPreset(""), p.onKind(k)),
    })),
    ...p.gemini.presets.map((x, i) => ({
      label: x === p.gemini.agent ? x.name : `Preset: ${x.name}`,
      hint: x === p.gemini.agent ? "Google Antigravity" : undefined,
      separated: i === (p.gemini.agent ? 1 : 0),
      checked: x.name === p.preset,
      run: () => p.onPreset(x.name),
    })),
    ...(!p.preset && canDefault ? [{ label: `Make ${KIND_LABEL[p.kind]} the default`, separated: true, run: () => void makeDefault() }] : []),
  ];

  const cares: MenuItem[] = careRows(p.inherited).map((c) => ({ label: c.label, hint: c.note, checked: c.id === p.care, run: () => p.onCare(c.id) }));

  return (
    <>
      <div className="task-run" role="group" aria-label="Where and how it runs">
        <AttachMenu agent={null} disabled={p.busy} />
        {/* A word stays with its part when the line wraps. */}
        {p.choices.length > 1 && (
          <span className="task-run-pair">
            <span className="task-run-word">On</span>
            <Part name="Machine" words={chosen?.label ?? "This Mac"} items={machines} changed={!!chosen && (!chosen.ready || !chosen.projectId)} disabled={p.busy} />
          </span>
        )}
        {p.runProject && (
          <span className="task-run-pair">
            <span className="task-run-word">{p.choices.length > 1 ? "in" : "In"}</span>
            <Part name="Checkout" words={whereWords(p.where, p.worktrees.map(named))} items={wheres} disabled={p.busy} note="The checkout it works in: one that's there, or a new worktree on a branch of its own" />
          </span>
        )}
        {!fanning && (
          <>
            <span className="task-run-pair">
              <span className="task-run-word">with</span>
              {p.enabled.length > 1 || p.gemini.presets.length > 0 || !!p.preset ? (
                <Part name="Agent" words={p.preset || KIND_LABEL[p.kind]} items={agents} changed={!!p.preset || p.kindPicked} disabled={p.busy} />
              ) : (
                <span className="task-run-fixed">{KIND_LABEL[p.kind]}</span>
              )}
            </span>
            {p.model}
            <span className="task-run-pair">
              <span className="task-run-word">care</span>
              <Part name="Care" words={careWords(p.care, p.inherited)} items={cares} changed={!!p.care} disabled={p.busy} note="How much checking the thread gets before it counts as done" />
            </span>
          </>
        )}
      </div>
      {/* The limits read are this machine's, and a pick by hand stands. */}
      {p.onRoute && !p.machine && !fanning && !p.preset && !p.kindPicked && (
        <LimitSuggestion gemini={!!p.gemini.agent} kind={p.kind} enabled={p.enabled} busy={p.busy} onPick={p.onRoute} />
      )}
    </>
  );
}

/** Antigravity models already include the effort in their id. */
export function GeminiModel({ task, picked, onPick, disabled, over }: {
  over?: boolean;
  task: GeminiTask;
  picked?: string | null;
  onPick: (id: string | null) => void;
  disabled: boolean;
}) {
  if (!task.models.length) return null;
  const base = task.agent?.model;
  const selected = picked || base;
  const rows = base && task.models.some((m) => m.id === base)
    ? task.models
    : [{ id: "", label: base || "Default model" }, ...task.models];
  return (
    <Part
      name="Model"
      over={over}
      words={task.models.find((m) => m.id === selected)?.label ?? base ?? "Default model"}
      changed={!!picked && picked !== base}
      disabled={disabled}
      items={rows.map(({ id, label }) => ({
        label, checked: id === (selected ?? "") || (!id && !picked), run: () => onPick(id === base ? null : id || null),
      }))}
    />
  );
}

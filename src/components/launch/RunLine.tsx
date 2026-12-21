// New task's run line (LaunchDialog.tsx): where and how the task will run,
// as one sentence under the task box, "On pc in main with Claude, Opus ·
// high, Standard care". Each part is a button that opens its choices, so the
// box above keeps the room and nothing about the start is out of sight.
import { useState, type ReactNode } from "react";
import { defaultKind } from "../../nebula/actions";
import type { CareDefault, CareLevel } from "../../nebula/care";
import { careRows, careWords, FAN_OUT, whereRows, whereWords } from "../../nebula/runLine";
import type { RunOnChoice } from "../../nebula/runOn";
import { writeSetting } from "../../nebula/settings";
import { KIND_LABEL, settingsStem } from "../../nebula/status";
import { flash } from "../../nebula/store";
import type { AgentKind, AgentPreset, Worktree } from "../../nebula/types";
import { ContextMenu, type MenuItem } from "../Menu";
import { retryMachine, useMachineWord } from "../RunOnField";
import "./launch.css";

type Settings = Record<string, unknown>;

/** One part of the line: its words, and the menu they open. */
function Part({ name, words, items, changed, disabled, note }: { name: string; words: string; items: MenuItem[]; changed?: boolean; disabled?: boolean; note?: string }) {
  const [at, setAt] = useState<DOMRect | null>(null);
  return (
    <>
      <button
        type="button"
        className={`run-part${changed ? " is-changed" : ""}`}
        data-part={name.toLowerCase()}
        aria-haspopup="menu"
        aria-expanded={!!at}
        aria-label={`${name}: ${words}`}
        title={note}
        disabled={disabled}
        onClick={(e) => setAt(e.currentTarget.getBoundingClientRect())}
      >
        <span className="run-part-words">{words}</span>
        <span className="run-part-caret" aria-hidden>
          ▾
        </span>
      </button>
      {at && <ContextMenu items={items} x={at.left} y={at.bottom + 4} label={name} onClose={() => setAt(null)} />}
    </>
  );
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
  onKind: (k: AgentKind) => void;
  presets: AgentPreset[];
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
  const word = useMachineWord();
  const fanning = p.where === FAN_OUT;
  const chosen = p.choices.find((c) => c.machine === p.machine);

  const machines: MenuItem[] = p.choices.map((c) => {
    const state = word(c);
    return {
      label: `${c.label}${state ? ` · ${state}` : ""}${c.ready ? "" : ", try again"}`,
      checked: c.machine === p.machine,
      run: () => (c.ready ? p.onMachine(c.machine) : retryMachine(c.machine!)),
    };
  });

  const wheres: MenuItem[] = whereRows(p.worktrees).map((r) => ({
    label: r.label,
    separated: r.separated,
    checked: r.id === p.where,
    run: () => p.onWhere(r.id),
  }));

  const isDefault = defaultKind(p.settings) === p.kind;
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
    ...p.presets.map((x, i) => ({ label: `Preset: ${x.name}`, separated: i === 0, checked: x.name === p.preset, run: () => p.onPreset(x.name) })),
    ...(!p.preset && !isDefault ? [{ label: `Make ${KIND_LABEL[p.kind]} the default`, separated: true, run: () => void makeDefault() }] : []),
  ];

  const cares: MenuItem[] = careRows(p.inherited).map((c) => ({ label: c.label, checked: c.id === p.care, run: () => p.onCare(c.id) }));
  const careNote = careRows(p.inherited).find((c) => c.id === p.care)?.note;

  return (
    <div className="task-run" role="group" aria-label="Where and how it runs">
      {p.choices.length > 1 && (
        <>
          <span className="task-run-word">On</span>
          <Part name="Machine" words={chosen?.label ?? "This Mac"} items={machines} changed={!!chosen && (!chosen.ready || !chosen.projectId)} disabled={p.busy} />
        </>
      )}
      {p.runProject && (
        <>
          <span className="task-run-word">{p.choices.length > 1 ? "in" : "In"}</span>
          <Part name="Checkout" words={whereWords(p.where, p.worktrees)} items={wheres} disabled={p.busy} note="The checkout it works in: one that's there, or a new worktree on a branch of its own" />
        </>
      )}
      {!fanning && (
        <>
          <span className="task-run-word">with</span>
          {p.enabled.length > 1 || p.presets.length > 0 ? (
            <Part name="Agent" words={p.preset || KIND_LABEL[p.kind]} items={agents} changed={!!p.preset || !isDefault} disabled={p.busy} />
          ) : (
            <span className="task-run-fixed">{KIND_LABEL[p.kind]}</span>
          )}
          {p.model}
          <Part name="Care" words={careWords(p.care, p.inherited)} items={cares} changed={!!p.care} disabled={p.busy} note={careNote} />
        </>
      )}
    </div>
  );
}

import { useEffect, useMemo, useState } from "react";
import { type CardLead } from "../nebula/cards";
import { readSettings } from "../nebula/client";
import { geminiTask } from "../nebula/gemini";
import { KIND_LABEL, settingsThere } from "../nebula/harnesses";
import { leadName, leadState, MAX_INSTRUCTIONS, MAX_PERSONALITY } from "../nebula/lead";
import { defaultLeadModel, LEAD_AGENTS, leadAgents, type LeadRun } from "../nebula/leadModel";
import { setLeadVoice } from "../nebula/leadRunner";
import { LEVELS, type LeadLevel } from "../nebula/leadLevel";
import { flash, useAppState } from "../nebula/store";
import { PET_CHOICES, personalityPresets, petFromKey, petKey, petOf, type LeadPet } from "../nebula/leadChat";
import { AgentModel } from "./AgentModel";
import { GeminiModel } from "./launch/RunLine";
import { LeadAvatar } from "./LeadAvatar";
import { useSettingsOn } from "./RunOnField";

/** A project lead's level (leadLevel.ts), 1 to 4, with what the picked one
 *  lets it do. The app refuses anything above it. */
export function LevelPicker({ id, level, onPick, compact }: { id: string; level: LeadLevel; onPick: (level: LeadLevel) => void; compact?: boolean }) {
  const info = LEVELS[level - 1];
  return (
    <span className={`lead-level${compact ? " is-compact" : ""}`}>
      <select
        id={id}
        className="setting-input"
        value={String(level)}
        onChange={(e) => onPick(Number(e.target.value) as LeadLevel)}
        aria-label="What the lead may do on its own"
        title={compact ? info.what : undefined}
      >
        {LEVELS.map((l) => (
          <option key={l.level} value={l.level}>
            {l.level} · {l.name}
          </option>
        ))}
      </select>
      {!compact && <span className="dialog-note card-flat">{info.what}</span>}
    </span>
  );
}

/** Settings as the lead's machine has them, for the agents it can run on. */
export function useLeadSettings(machine: string | null): Record<string, unknown> {
  const [here, setHere] = useState<Record<string, unknown>>({});
  useEffect(() => void readSettings().then(setHere, () => {}), []);
  const there = useSettingsOn(machine);
  return useMemo(() => settingsThere(here, there), [here, there]);
}

/** What a lead runs on: Claude or Codex, and any model and effort the agent
 *  has on the lead's machine. What a pick does is the caller's: a running
 *  lead waits for Restart. */
export function RunPicker({ run, settings, machine, label, cap = "model", onPick }: { run: LeadRun; settings: Record<string, unknown>; machine: string | null; label: string; cap?: string; onPick: (run: LeadRun) => void }) {
  const { kind } = run;
  const usual = defaultLeadModel(kind);
  const gem = useMemo(() => geminiTask(settings, []), [settings]);
  return (
    <>
      <div className="card-cap lead-model-pick" role="group" aria-label={label}>
        {cap}
        <AgentModel
          lead
          kind={kind}
          kinds={LEAD_AGENTS.filter((k) => k === kind || leadAgents(settings).includes(k))}
          label="The lead's agent"
          hint="A lead can run on Claude, Codex or Gemini, the agents whose replies Observatory can act on. Settings › Agents turns them on."
          onKind={(k) => onPick({ kind: k, model: k === "custom" ? (gem.agent?.model ?? "") : defaultLeadModel(k) })}
          settings={settings}
          preset={{ model: usual || null }}
          picked={{ model: run.model === usual ? null : run.model, effort: run.effort }}
          onPick={(p) => onPick({ kind, model: p.model || usual, ...(p.effort ? { effort: p.effort } : {}) })}
          machine={machine}
        />
        {kind === "custom" && gem.agent && (
          <GeminiModel task={gem} picked={run.model || null} onPick={(m) => onPick({ kind: "custom", model: m ?? "" })} disabled={false} />
        )}
      </div>
      {kind !== "claude" && (
        <span className="dialog-note lead-run-note">
          Its own commands and edits go by {kind === "custom" ? "Gemini" : KIND_LABEL[kind]}&apos;s permissions, not the check that keeps a Claude lead to its limits. What it asks Observatory to do is
          still checked.
        </span>
      )}
    </>
  );
}

/** Which pixel-pets animal a lead is (S27): its face in the sidebar and
 *  its chat (S30). */
export function PetPicker({ pet, label, cap = "looks like", onPick }: { pet: LeadPet; label: string; cap?: string; onPick: (pet: LeadPet) => void }) {
  const kinds = [...new Set(PET_CHOICES.map((c) => c.kind))];
  return (
    <label className="card-cap lead-pet-pick">
      {cap}
      <LeadAvatar pet={pet} size={34} />
      <select
        value={petKey(pet)}
        onChange={(e) => {
          const next = petFromKey(e.target.value);
          if (next) onPick(next);
        }}
        aria-label={label}
      >
        {kinds.map((k) => (
          <optgroup key={k} label={k[0].toUpperCase() + k.slice(1)}>
            {PET_CHOICES.filter((c) => c.kind === k).map((c) => (
              <option key={petKey(c)} value={petKey(c)}>
                {c.label}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
    </label>
  );
}

/** What Settings and the chat say about a lead's personality and
 *  instructions: where they go, and that they can't override the app. */
export const VOICE_HELP =
  "Both go in the lead's prompt after the app's own rules: its notes file, how it handles events, what it may do, and which project it leads. Those come first and can't be overridden. A change takes effect on the lead's next start; a running lead is also told the new text now.";

/** A project lead's personality (a line, with presets that suit its pet)
 *  and your instructions to it. Each is saved when you leave it. */
export function LeadVoiceFields({ projectId, projectName, lead, help = true }: { projectId: string; projectName: string; lead: CardLead; help?: boolean }) {
  const { agents } = useAppState();
  const running = leadState(lead, agents) === "running";
  const pet = petOf(lead, projectName);
  const [personality, setPersonality] = useState(lead.personality ?? "");
  const [instructions, setInstructions] = useState(lead.instructions ?? "");
  // Changed from another place (the chat, or Settings): show what's saved.
  useEffect(() => setPersonality(lead.personality ?? ""), [lead.personality]);
  useEffect(() => setInstructions(lead.instructions ?? ""), [lead.instructions]);
  const save = (what: "personality" | "instructions", text: string) => {
    if (!setLeadVoice(projectId, lead, what, text)) return;
    flash(
      running
        ? `Told ${leadName(projectName)} its new ${what}, which it keeps on its next start too`
        : `${projectName}'s lead gets its new ${what} when it next starts`,
    );
  };
  const id = `lead-voice-${projectId}`;
  return (
    <div className="lead-voice">
      <label className="card-cap lead-voice-cap" htmlFor={`${id}-p`}>
        personality
      </label>
      <input
        id={`${id}-p`}
        className="setting-input lead-voice-line"
        value={personality}
        maxLength={MAX_PERSONALITY}
        placeholder="How it talks, e.g. dry and brief"
        spellCheck={false}
        onChange={(e) => setPersonality(e.target.value)}
        onBlur={() => save("personality", personality)}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
      />
      <div className="chips lead-voice-presets" role="group" aria-label={`Personalities that suit a ${pet.kind}`}>
        {personalityPresets(pet.kind).map((p) => (
          <button
            key={p}
            type="button"
            className={`chip${p === personality.trim() ? " is-on" : ""}`}
            aria-pressed={p === personality.trim()}
            onClick={() => {
              setPersonality(p);
              save("personality", p);
            }}
          >
            {p}
          </button>
        ))}
      </div>
      <label className="card-cap lead-voice-cap" htmlFor={`${id}-i`}>
        instructions
      </label>
      <textarea
        id={`${id}-i`}
        className="lead-voice-text"
        rows={3}
        value={instructions}
        maxLength={MAX_INSTRUCTIONS}
        placeholder={"Added to its prompt, e.g.\nalways run checks on the pc\nnever touch the release"}
        onChange={(e) => setInstructions(e.target.value)}
        onBlur={() => save("instructions", instructions)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && e.metaKey) e.currentTarget.blur();
        }}
      />
      {help && <span className="dialog-note lead-voice-help">{VOICE_HELP}</span>}
    </div>
  );
}

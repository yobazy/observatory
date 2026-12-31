// What a lead runs on: its agent, model and effort, picked in its dialog and
// in Settings › Leads and kept on its card. Kept free of the app so its tests
// run under plain Node.
import type { CardLead } from "./cards";
import { geminiTask } from "./gemini.ts";
import { defaultKind, enabledKinds, KIND_LABEL } from "./harnesses.ts";
import type { ModelOption } from "./modelCatalog.ts";
import { startWords } from "./startModel.ts";
import type { AgentKind } from "./types";

/** The agents a lead can run on: the ones whose replies the app reads for
 *  its action lines (leadCalls.ts readLog()). "custom" represents Gemini. */
export const LEAD_AGENTS: readonly AgentKind[] = ["claude", "codex", "custom"];
export const canLead = (kind: unknown): kind is AgentKind => LEAD_AGENTS.includes(kind as AgentKind);

/** A lead decides what merges, so a new one starts on Claude's strongest
 *  model. One already running keeps the model saved on its card. */
export const DEFAULT_LEAD_MODEL = "opus";
/** The model a lead starts on when none is picked: "" is Settings' for the
 *  agent, else the CLI's own. */
export const defaultLeadModel = (kind: AgentKind) => (kind === "claude" ? DEFAULT_LEAD_MODEL : "");

export interface LeadRun {
  kind: AgentKind;
  model: string;
  /** Unset is Settings' for the agent. */
  effort?: string;
}

/** Those of LEAD_AGENTS that Settings › Agents has on (plus Gemini when configured). */
export const leadAgents = (settings: Record<string, unknown>): AgentKind[] => {
  const base = enabledKinds(settings).filter((k) => k === "claude" || k === "codex");
  return geminiTask(settings, []).agent ? [...base, "custom"] : base;
};

/** What a new lead runs on until something is picked. */
export function newLeadRun(settings: Record<string, unknown>): LeadRun {
  const on = leadAgents(settings);
  const usual = defaultKind(settings);
  const kind = on.includes(usual) ? usual : (on[0] ?? "claude");
  return { kind, model: defaultLeadModel(kind) };
}

/** What a saved lead runs on. One from before its agent was kept goes by its
 *  thread's (`agent`), else Claude. */
export function leadRunOf(lead: Pick<CardLead, "model" | "kind" | "effort">, agent?: AgentKind | null): LeadRun {
  const kind = lead.kind ?? (canLead(agent) ? agent : "claude");
  return { kind, model: lead.model.trim() || defaultLeadModel(kind), ...(lead.effort ? { effort: lead.effort } : {}) };
}

export const sameRun = (a: LeadRun, b: LeadRun) => a.kind === b.kind && a.model === b.model && (a.effort ?? "") === (b.effort ?? "");

/** "Codex · gpt-6.3-astra · high", for a notice or a button. */
export const leadRunWords = (r: LeadRun, offered: readonly ModelOption[] = []) =>
  `${r.kind === "custom" ? "Gemini" : KIND_LABEL[r.kind]} · ${startWords({ model: r.model || null, effort: r.effort ?? null }, offered)}`;

/** A lead with what it runs on changed, the rest as it was. */
export function withRun<T extends CardLead>(lead: T, run: LeadRun): T {
  const { effort: _was, ...rest } = lead;
  return { ...rest, kind: run.kind, model: run.model, ...(run.effort ? { effort: run.effort } : {}) } as T;
}

/** Something else for a lead to run on. A running lead is restarted on it
 *  (its old thread archived, as Restart does), since it's only set at launch;
 *  a stopped one just has it saved for its next start. The same again does
 *  nothing. */
export async function changeLeadRun<T extends CardLead>(
  lead: T,
  run: LeadRun,
  running: boolean,
  deps: { save: (lead: T) => void; restart: (run: LeadRun) => Promise<CardLead> },
): Promise<CardLead> {
  if (lead.kind && sameRun(leadRunOf(lead), run)) return lead;
  if (running) return deps.restart(run);
  const changed = withRun(lead, run);
  deps.save(changed);
  return changed;
}

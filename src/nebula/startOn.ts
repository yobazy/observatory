// What a task or a chat from Home starts on, on the Mac and the phone (S205):
// the agent, model and effort picked by hand, else asked for in its words
// (saidStart.ts), else the project's usual agent on its Settings. What's
// shown on the box is what this says, so nothing starts on something you
// couldn't see. Pure, so its tests run under Node.
import { KIND_LABEL } from "./harnesses.ts";
import { currentModel, fitEffort, type ModelOption } from "./modelCatalog.ts";
import type { SaidStart } from "./saidStart.ts";
import { launchFor, startWords, type Launch, type Picked } from "./startModel.ts";
import { effortLabel } from "./stripMenus.ts";
import type { AgentKind } from "./types";

/** Picked by hand. A model and effort are the agent's they were picked for. */
export interface Hand {
  kind?: AgentKind;
  model?: Picked & { kind: AgentKind; /** Back on Settings' own, whatever the words ask for. */ own?: boolean };
}

/** Record only the field selected in the menu. The other may have come
 *  from the words, which can still change before the task starts. */
export function manualPick(previous: Hand["model"], kind: AgentKind, picked: Picked, field: "model" | "effort" | "reset"): Hand["model"] {
  if (field === "reset") return { kind, own: true };
  const keep = previous?.kind === kind && !previous.own ? previous : {};
  return { ...keep, kind, [field]: picked[field] };
}

export interface StartOn {
  /** null until its machine has said which agents it has. */
  kind: AgentKind | null;
  /** What to send over Settings'. */
  picked: Picked;
  /** What it comes to. */
  launch: Launch;
  /** Asked for in words, and not on there. */
  missing: AgentKind | null;
}

export function startOn(i: { hand: Hand; said: SaidStart | null; kinds: readonly AgentKind[] | null; usual: string | undefined; settings: Record<string, unknown> | null; models(kind: AgentKind): readonly ModelOption[] }): StartOn {
  const { hand, said, kinds } = i;
  const has = (k: string | undefined) => kinds?.find((x) => x === k);
  const wanted = hand.kind ?? said?.kind;
  const kind = kinds ? (has(wanted) ?? has(i.usual) ?? kinds[0] ?? null) : (wanted ?? null);
  const missing = kinds && !hand.kind && said?.kind && !has(said.kind) ? said.kind : null;
  if (!kind) return { kind, picked: said?.effort ? { effort: said.effort } : {}, launch: { model: null, effort: said?.effort ?? null }, missing };

  const byHand = hand.model?.kind === kind ? hand.model : undefined;
  const inWords = !byHand?.own && !missing && (!said?.kind || said.kind === kind) ? said : null;
  const model = byHand?.model ?? inWords?.model;
  // A null effort means the default row was picked. Only an untouched
  // effort can come from the words. launchFor resolves the default below.
  const effort = byHand?.effort === undefined ? inWords?.effort : byHand.effort;
  const launch = launchFor(kind, i.settings ?? {}, null, { model, effort });
  // Settings' own, untouched, when nothing was asked for.
  if (!model && effort === undefined) return { kind, picked: {}, launch, missing };
  // A level the model doesn't take is the nearest one under it that it does.
  const offered = i.models(kind);
  const fits = fitEffort((launch.model ? currentModel(offered, null, launch.model) : offered[0])?.efforts ?? [], launch.effort);
  const picked: Picked = { ...(model ? { model } : {}), ...(effort !== undefined || fits !== launch.effort ? { effort: fits } : {}) };
  return { kind, picked, launch: { ...launch, effort: fits }, missing };
}

/** Whether an agent, a model or an effort was asked for, by hand or in words. */
export const asksFor = (hand: Hand, said: SaidStart | null) => !!(hand.kind || hand.model || said);

/** "Opus 5.6 · High", or the agent's name when it starts on its own model. */
export function onWords(on: Pick<StartOn, "kind" | "launch">, models: readonly ModelOption[]): string {
  if (!on.kind) return "Your default agent";
  const offered = currentModel(models, null, on.launch.model);
  const model = on.launch.model ? (offered?.name ?? startWords({ model: on.launch.model, effort: null }, models)) : KIND_LABEL[on.kind];
  // One with no levels runs as it does, whatever Settings has.
  const levels = offered ? offered.efforts.length > 0 : true;
  return on.launch.effort && levels ? `${model} · ${effortLabel(on.launch.effort)}` : model;
}

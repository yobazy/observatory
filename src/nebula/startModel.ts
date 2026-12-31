// A new thread's model and effort, picked as it starts (S139): the
// "model · effort" choice next to Start in New task (StartModel.tsx). What's
// picked goes to nebula with the thread (CreateAgent's model and effort,
// which it passes to the CLI as `--model` and `--effort`), so it's for that
// thread only: Settings › Agents and Claude Code's own default stay as they
// are, unlike `/model` on a running thread (stripMenus.ts). The rows and
// their words are the strip's. Kept free of the app so its tests run under
// plain Node.
import { launchSetting } from "./harnesses.ts";
import { modelWord } from "./inspectorThread.ts";
import { fitEffort, versionOf, type ModelOption } from "./modelCatalog.ts";
import { effortLabel, modelMenu, type MenuRow } from "./stripMenus.ts";
import type { AgentKind } from "./types";

type Settings = Record<string, unknown>;

/** A model and effort picked for one new thread; an unset one is left to
 *  its preset, else Settings. */
export interface Picked {
  custom_harness?: string | null;
  model?: string | null;
  effort?: string | null;
}

/** What a thread starts on; null is the CLI's own. */
export interface Launch {
  model: string | null;
  effort: string | null;
}

/** The model and effort a new thread of `kind` starts on: what was picked
 *  for it, else its preset's, else Settings' for the kind. */
export function launchFor(kind: AgentKind, settings: Settings, preset?: Picked | null, picked?: Picked | null): Launch {
  return {
    model: picked?.model ?? preset?.model ?? launchSetting(settings, kind, "model"),
    effort: picked?.effort ?? preset?.effort ?? launchSetting(settings, kind, "effort"),
  };
}

/** Whether anything was picked. */
export function isPicked(p: Picked | null | undefined): boolean {
  return !!(p?.model || p?.effort);
}

/** The choice's words: "Opus 5.5 · high", "Default model · low". An alias is
 *  said as the version it runs, once the CLI has said which (`offered`). */
export function startWords(l: Launch, offered: readonly ModelOption[] = []): string {
  const model = l.model ? modelWord(versionOf(offered, l.model)) : "Default model";
  return l.effort ? `${model} · ${l.effort}` : model;
}

/** The effort on its own, where it has its own control (a marked moment's
 *  card): each level the model takes, with what it starts on when none is
 *  picked as `value` "". Null for a model with no levels. */
export function effortChoices(levels: readonly string[], base: string | null, picked: string | null | undefined): { value: string; choices: { value: string; label: string }[] } | null {
  if (!levels.length) return null;
  const value = picked && picked !== base ? picked : "";
  const words = (e: string) => `${effortLabel(e)} effort`;
  const rows = levels.map((e) => (e === base ? { value: "", label: `${words(e)} (default)` } : { value: e, label: words(e) }));
  if (base && levels.includes(base)) return { value, choices: rows };
  // Settings' level isn't one to go back to on a model that doesn't take it.
  const own = !base ? "Default effort" : !value ? `${words(base)} (default)` : null;
  return { value, choices: own ? [{ value: "", label: own }, ...rows] : rows };
}

/** `picked` once `model` is picked too. An effort the model doesn't take
 *  becomes the nearest one under it that it does. */
export function pickModel(model: ModelOption, now: Launch, picked: Picked): Picked {
  const effort = fitEffort(model.efforts, now.effort);
  return { ...picked, model: model.id, ...(effort !== now.effort ? { effort } : {}) };
}

/** Said under the menu's title. */
export const THIS_THREAD = "For this thread only. New threads still start on Settings › Agents.";

/** The menu for a new thread of `kind` that would start on `l`: the strip's
 *  model and effort rows with those ticked, or null when nebula starts the
 *  kind on neither. */
export function startMenu(kind: AgentKind, l: Launch, offered?: readonly ModelOption[]): { models: MenuRow[]; efforts: MenuRow[]; noEffort: string | null; sub: string } | null {
  const menu = modelMenu({ kind, model: l.model, effort: l.effort, offered });
  if (!menu) return null;
  // Nothing here reaches a running thread, so no row needs to say it won't.
  const mine = (r: MenuRow): MenuRow => ({ ...r, note: null });
  return { models: menu.models.map(mine), efforts: menu.efforts.map(mine), noEffort: menu.noEffort, sub: THIS_THREAD };
}

/** Room enough under the button for the menu to be of use there. */
const MENU_ROOM = 320;

/** Whether the menu opens under its button: when it has the room, or more of
 *  it than over the button. Near the window's bottom edge it opens upward. */
export function menuBelow(at: { top: number; bottom: number }, windowHeight: number): boolean {
  const under = windowHeight - at.bottom;
  return under >= MENU_ROOM || under >= at.top;
}

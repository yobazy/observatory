// What a task starts on when its words say so: "with Opus on high", "use
// Codex Astra", "on low effort", "fix the badge, sonnet max". Typed or
// dictated, on the Mac's Home and the phone's. saidLaunch (cornerPet.ts)
// reads an agent that's asked for; this adds a level on its own, a model
// named as a clause of its own, the way levels are said aloud, and the version
// that was named. What's found is shown beside the box before anything is
// sent, and a pick by hand wins over it. Pure, so its tests run under Node.
import { saidLaunch, type CodexModel } from "./cornerPet.ts";
import type { ModelOption } from "./modelCatalog.ts";
import type { AgentKind } from "./types";

/** An agent, model and effort the words ask for; an unset one is left be. */
export interface SaidStart {
  kind?: AgentKind;
  model?: string;
  effort?: string;
}

/** The levels as they're said aloud, in the words the CLIs have for them. */
const ALOUD: [RegExp, string][] = [
  [/\b(?:extra|x|very)[\s-]high\b/gi, "xhigh"],
  [/\bmax(?:imum|ed out)\b/gi, "max"],
  // "Opus, high effort." is one thing to ask for, with a breath in it.
  [/(\w),\s+(?=(?:minimal|low|medium|high|xhigh|max|ultra)(?:\s+(?:effort|thinking|reasoning))?\s*(?:[,;:.!?]|$))/gi, "$1 "],
];
/** "Don't use Opus" asks for nothing. */
const REFUSED = /\b(?:don['’]?t|do not|never|not|stop|instead of|rather than)\s+(?:(?:use|using|with|on|start|ask|get|have|tell|via)\s+)?\S+/gi;
/** A level on its own has to say what it's a level of: "on low battery" doesn't. */
const LEVEL = /\b(?:on|at|with|using|use)\s+(?:an?\s+)?(minimal|low|medium|high|xhigh|max|ultra)\s+(?:effort|thinking|reasoning)\b/i;

/** What `text` asks to start on, or null when it says nothing of it. */
export function saidStart(text: string, codex: readonly CodexModel[] = [], claude: readonly ModelOption[] = []): SaidStart | null {
  const said = ALOUD.reduce((t, [re, word]) => t.replace(re, word), text).replace(REFUSED, " ");
  const launch = saidLaunch(said, codex)?.launch ?? clause(said, codex);
  if (!launch) {
    const level = LEVEL.exec(said)?.[1].toLowerCase();
    return level ? { effort: level } : null;
  }
  return launch.kind === "claude" && launch.model ? { ...launch, model: versionSaid(said, launch.model, claude) } : launch;
}

/** "Fix the badge, opus high": a model or a level as a clause of its own,
 *  with no "with" before it. An agent's name alone could be the subject. */
function clause(said: string, codex: readonly CodexModel[]) {
  const parts = said.split(/[,;:\n]|[.!?](?=\s|$)/).map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2) return null;
  for (const p of [parts[parts.length - 1], parts[0]]) {
    const got = saidLaunch(`with ${p}`, codex);
    if (got && !got.rest && (got.launch.model || got.launch.effort)) return got.launch;
  }
  return null;
}

/** "Opus 5.5" is that version when the CLI has it; else the family's latest. */
function versionSaid(said: string, family: string, claude: readonly ModelOption[]): string {
  const v = new RegExp(`\\b${family}\\s+(\\d+(?:\\.\\d+)?)\\b`, "i").exec(said)?.[1];
  return (v && claude.find((m) => m.name.toLowerCase() === `${family} ${v}`)?.id) || family;
}

// What a task starts on when its words say so: "with Opus on high", "use
// Codex Astra", "on low effort", "fix the badge, sonnet max". Typed or
// dictated, on the Mac's Home and the phone's. It has to read as asked for:
// most tasks that name a model or a level are about it ("users can't log in
// with Cursor", "it crashes on low effort"), so a name only counts after
// "with", "using" or a "use" that opens a clause, and only where the phrase
// ends. What's found is shown beside the box before anything is sent, and a
// pick by hand wins over it. Pure, so its tests run under Node.
import { AGENT_WORDS, CLAUDE_WORDS, codexName, type CodexModel } from "./cornerPet.ts";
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
  [/\bmaximum\b/gi, "max"],
];
const LEVEL = "minimal|low|medium|high|xhigh|max|ultra";
const OF = "(?:effort|thinking|reasoning)";
/** "with", or a "use" that opens a clause: "how to use Codex" isn't asking. */
const OPENS = "(?:^|[.,;:!?\\n]\\s*|\\b(?:please|then|and|just|can you|could you|let['’]?s)\\s+)";
/** Said of what the app does, not of how to do the task. */
const MENTION = /\b(?:(?:log|sign)(?:s|ged|ed|ging|ing)?[\s-]?in|integrat\w*|works?|working|compatible|compar\w*|sync\w*|connect\w*|authenticat\w*)\s*$/i;
/** The same of a level: "it crashes on low effort". */
const HAPPENS = /\b(?:when|if|while|runs?|running|works?|working|crash\w*|fails?|failing|breaks?|broken|hangs?|slow\w*|wrong|stuck|stops?)\s*$/i;
/** "Without using Opus", "don't stop on low effort". */
const REFUSED = /(?:\b(?:don['’]?t|never|without|avoid|stop|instead of|rather than)|(?<!\b(?:does|did|is|was|are|has|can)\s)\bnot)(?:\s+\w+)?\s*$/i;

/** Runs of blank space as one: a paste full of them would take seconds to match. */
const oneSpace = (s: string) => s.split("\n").flatMap((l) => l.split(/\s+/).filter(Boolean).join(" ") || []).join("\n");

const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const either = (words: string[]) => [...words].sort((a, b) => b.length - a.length).map(escaped).join("|");

/** What `text` asks to start on, or null when it says nothing of it. */
export function saidStart(text: string, codex: readonly CodexModel[] = [], claude: readonly ModelOption[] = []): SaidStart | null {
  const said = ALOUD.reduce((t, [re, word]) => t.replace(re, word), oneSpace(text));
  const names = codex.flatMap((c) => codexName(c.slug)?.[2] ?? []);
  const model = either([...CLAUDE_WORDS, ...new Set(names), ...codex.map((c) => c.slug)]);
  const agent = either(Object.keys(AGENT_WORDS));
  const what = `(?:the\\s+|an?\\s+)?(?:(?:(?<agent>${agent})\\s+)?(?:gpt[\\s-]?)?(?:(?<before>\\d+(?:\\.\\d+)?)[\\s-]+)?(?<model>${model})(?:\\s+(?<after>\\d+(?:\\.\\d+)?))?|(?<!\\b(?:the|an?)\\s)(?<alone>${agent}))(?:\\s+model)?`;
  const level = `\\s*,?\\s*(?:and\\s+)?(?:(?:on|at|with)\\s+(?:an?\\s+)?)?(?<level>${LEVEL})(?:\\s+${OF})?`;
  const named = `(?:${model}|${agent})\\b`;
  const stop = `\\s*(?:$|[.!?;:)\\n]|,(?!\\s*(?:or\\s+|and\\s+)?${named})|please\\b|thanks\\b)`;
  const ends = `(?=${stop}|\\s+(?:and(?!\\s+${named})|then|but|to|not|instead|because|since|rather than|for\\s+(?:this|that|it|the))\\b|\\s+(?:on|in)\\s+(?!(?:the|an?|${LEVEL})\\b)\\S)`;

  const asks = [`\\b(?:with|using|via)\\s+`, `${OPENS}(?:(?:use|on|start|try|get|have|ask|tell)\\s+)`, `\\b(?:it|this|that)\\s+on\\s+`];
  for (const lead of asks)
    for (const m of said.matchAll(new RegExp(`${lead}${what}(?:${level})?${ends}`, "gi"))) {
      const before = said.slice(0, m.index);
      if (REFUSED.test(before) || (MENTION.test(before) && !m.groups!.level)) continue;
      return found(m.groups!, codex, claude);
    }
  // "Fix the badge, opus high": a clause of its own, so long as it has a
  // level; a name alone could be what the task is about.
  const bare = [...said.matchAll(new RegExp(`(?:^|[.,;:!?\\n]\\s*)${what}${level}(?=${stop})`, "gi"))];
  if (bare.length === 1) return found(bare[0].groups!, codex, claude);

  const effort = [
    `${OPENS}(?:use|with|on|at)\\s+(?:an?\\s+)?(?<level>${LEVEL})\\s+${OF}(?=${stop}|\\s+(?:and|to|for)\\b)`,
    `\\b(?:on|at|with|using)\\s+(?:an?\\s+)?(?<level>${LEVEL})\\s+${OF}(?=${stop})`,
    `(?:^|[.,;:!?\\n]\\s*)(?<level>${LEVEL})\\s+${OF}(?=${stop})`,
  ];
  for (const one of effort)
    for (const m of said.matchAll(new RegExp(one, "gi"))) {
      const before = said.slice(0, m.index);
      if (!REFUSED.test(before) && !HAPPENS.test(before)) return { effort: m.groups!.level.toLowerCase() };
    }
  return null;
}

function found(g: Record<string, string | undefined>, codex: readonly CodexModel[], claude: readonly ModelOption[]): SaidStart {
  const effort = g.level ? { effort: g.level.toLowerCase() } : {};
  const word = g.model?.toLowerCase();
  if (!word) return { kind: AGENT_WORDS[g.alone!.toLowerCase()], ...effort };
  const version = g.after ?? g.before;
  if (CLAUDE_WORDS.includes(word)) {
    // "Opus 5.5" is that version when the CLI has it; else the family's latest.
    const exact = version && claude.find((m) => m.name.toLowerCase() === `${word} ${version}`)?.id;
    return { kind: "claude", model: exact || word, ...effort };
  }
  const slug = codex.find((c) => c.slug === word || (codexName(c.slug)?.[2] === word && (!version || codexName(c.slug)?.[1] === version)))?.slug;
  return { kind: "codex", ...(slug ? { model: slug } : {}), ...effort };
}

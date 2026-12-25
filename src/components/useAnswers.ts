// What you've picked and written on each thread's question in Decisions, still
// there after a restart.
import { keep, kept, useKept } from "./useKept";
import { takeOver } from "../nebula/decideLeft";
import { NO_ANSWER, type Answer } from "../nebula/inboxAnswers";

const KEY = "decisions";
const STORED = "observatory.decisions.answers";
const MAX = 300;
export type Answers = Record<string, Answer>;

const begun = (a: Answer) => !!a.draft.trim() || Object.values(a.picks).some(Boolean) || Object.values(a.back).some((b) => Object.values(b).some(Boolean));

function load(): Answers {
  try {
    const got: unknown = JSON.parse(localStorage.getItem(STORED) ?? "{}");
    if (!got || typeof got !== "object" || Array.isArray(got)) return {};
    return Object.fromEntries(
      Object.entries(got as Answers)
        .filter(([, a]) => typeof a?.draft === "string" && !!a.picks && typeof a.picks === "object")
        .map(([id, a]) => [id, { ...NO_ANSWER, ...a }]),
    );
  } catch {
    return {};
  }
}
const write = (all: Answers) => localStorage.setItem(STORED, JSON.stringify(Object.fromEntries(Object.entries(all).filter(([, a]) => begun(a)).slice(-MAX))));

function start(): Answers {
  const all = load();
  try {
    return takeOver(all, localStorage, write);
  } catch {
    return all;
  }
}
keep(KEY, start());

const store = () => (kept(KEY) as Answers | undefined) ?? {};

function save() {
  try {
    write(store());
  } catch {
    // Kept while the app runs.
  }
}

export function useAnswers(): [Answers, (next: (was: Answers) => Answers) => void] {
  const [answers] = useKept<Answers>(KEY, {});
  return [answers, setAnswers];
}

export function setAnswers(next: (was: Answers) => Answers) {
  keep(KEY, next(store()));
  save();
}

/** What's kept for `id` now. */
export const answerIn = (id: string): Answer | undefined => store()[id];

export const setAnswer = (id: string, f: (a: Answer) => Answer) => setAnswers((s) => ({ ...s, [id]: f(s[id] ?? NO_ANSWER) }));

/** Let go of what was picked and written for `id`, unless it has changed since it was `sent`. */
export const forgetAnswer = (id: string, sent?: Answer) =>
  setAnswers((s) => {
    if (sent && JSON.stringify(s[id]) !== JSON.stringify(sent)) return s;
    const { [id]: _, ...rest } = s;
    return rest;
  });

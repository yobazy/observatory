// What you've picked and written on each thread's question, the same on
// Decisions and on Home's Decide, and still there after a restart.
import { keep, kept, useKept } from "./useKept";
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
keep(KEY, load());

const store = () => (kept(KEY) as Answers | undefined) ?? {};

function save() {
  try {
    localStorage.setItem(STORED, JSON.stringify(Object.fromEntries(Object.entries(store()).filter(([, a]) => begun(a)).slice(-MAX))));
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
export const answerOf = (agent: string): Answer => store()[agent] ?? NO_ANSWER;
export const setAnswer = (agent: string, f: (a: Answer) => Answer) => setAnswers((s) => ({ ...s, [agent]: f(s[agent] ?? NO_ANSWER) }));
export const forgetAnswer = (agent: string) => setAnswers(({ [agent]: _, ...rest }) => rest);

// The work between replies: runs of tool calls, what was thought before
// them, and the todo lists they keep.
import { memo } from "react";
import { EDITS, failedSteps, stepExit, stepTook, stepsSentence, thoughtLine, type Entry } from "../../nebula/transcript";
import { currentTodo, isPlanStep, planStepSaid, todosDone, type EntryPlan, type Todo, type TodoStatus } from "../../nebula/readerTodos";
import { isSubagentStep, subagentOf, type Subagent } from "../../nebula/subagents";
import { parseStepDiff } from "../../nebula/readerDiff";
import { Fold } from "../ReaderFold";
import { Md } from "./Md";
import { Counts, StepDetail } from "./Diffs";
import { SubagentRow } from "./SubagentRow";

/** A todo's mark: a circle to do, a dotted one under way, a checked one
 *  done. */
function TodoMark({ status }: { status: TodoStatus }) {
  return (
    <svg className="rd-todo-mark" width="14" height="14" viewBox="0 0 16 16" aria-hidden>
      <circle
        cx="8"
        cy="8"
        r="6.25"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeDasharray={status === "in_progress" ? "2 2.2" : undefined}
      />
      {status === "completed" && (
        <path d="M5.2 8.3l1.9 1.9 3.7-4" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
      )}
    </svg>
  );
}

const TODO_SAID: Record<TodoStatus, string> = { pending: "To do", in_progress: "Under way", completed: "Done" };

/** A todo list: the one under way in medium weight, done ones struck
 *  through.
 *  Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
 *  src/renderer/src/components/native-chat/tools/tasks/NativeChatTaskList.tsx */
export function TodoList({ todos }: { todos: Todo[] }) {
  return (
    <ul className="rd-todos" aria-label="Tasks">
      {todos.map((t, i) => (
        <li key={i} className={`rd-todo is-${t.status}`}>
          <TodoMark status={t.status} />
          <span className="sr-only">{TODO_SAID[t.status]}: </span>
          <span className="rd-todo-text">{t.content}</span>
        </li>
      ))}
    </ul>
  );
}

/** The thread's todo list over the reply box while some of it is left: how
 *  many are done and what's under way, opening to the whole list.
 *  Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
 *  src/renderer/src/components/native-chat/tools/tasks/NativeChatDockedTaskList.tsx */
export function DockedTodos({ todos }: { todos: Todo[] }) {
  const now = currentTodo(todos);
  return (
    <details className="rd-open rd-docked-todos">
      <summary>
        <span className="rd-docked-now">{now ?? "Tasks"}</span>
        <span className="rd-docked-count" aria-label={`${todosDone(todos).replace("/", " of ")} done`}>
          {todosDone(todos)}
        </span>
        <span className="rd-open-fold" aria-hidden />
      </summary>
      <TodoList todos={todos} />
    </details>
  );
}

/** What Claude thought before a reply or a run of steps: "Thought for 12s". */
export const Thought = memo(function Thought({ thought }: { thought: NonNullable<Entry["thought"]> }) {
  return (
    <Fold line={thoughtLine(thought.secs)}>
      <Md text={thought.text} />
    </Fold>
  );
});

/** A run of tool calls, said in one sentence that opens to each call: a
 *  live run's sentence pulses, a finished one gets a check, and what failed
 *  is counted beside it. A command says how long it took, and its exit code
 *  when it failed.
 *  Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
 *  src/renderer/src/components/native-chat/tools/runs/NativeChatToolRun.tsx */
export const Steps = memo(function Steps({
  entry,
  root,
  fresh,
  live,
  plan: planned,
  subsRunning,
  thisTurn,
  onOpenAgent,
}: {
  entry: Entry;
  root: string;
  fresh: boolean;
  live: boolean;
  /** What it shows of the plan (entryPlan). */
  plan: EntryPlan | null;
  /** Where the thread is, for how its subagents are going: whether its
   *  subagents can still be running, and whether this is in its turn under way. */
  subsRunning: boolean;
  thisTurn: boolean;
  onOpenAgent?: (sub: Subagent) => void;
}) {
  const rel = (t: string) => (root && t.startsWith(`${root}/`) ? t.slice(root.length + 1) : t);
  // Subagents get rows of their own under the run, in view without opening it.
  const others = entry.steps.filter((s) => !isSubagentStep(s));
  const subs = entry.steps.flatMap((s) => {
    const sub = subagentOf(s, { running: subsRunning, thisTurn });
    return sub ? [sub] : [];
  });
  const failed = failedSteps(others);
  const running = live && others.some((s) => s.ok === null);
  const done = !running && others.every((s) => s.ok === true);
  // The plan as this run left it, under its last step that set or read it.
  const plan = planned?.run ?? null;
  const rows = subs.length > 0 && (
    <div className={`rd-subs${fresh ? " is-new" : ""}`} data-n={others.length ? undefined : entry.n}>
      {subs.map((sub, i) => (
        <SubagentRow key={sub.call ?? i} sub={sub} onOpen={sub.call ? onOpenAgent : undefined} />
      ))}
    </div>
  );
  if (!others.length) return rows || null;
  return (
    <>
      <details data-n={entry.n} className={`rd-steps${failed ? " has-failed" : ""}${fresh ? " is-new" : ""}`}>
        <summary aria-live="polite">
          <span className={`rd-steps-say${running ? " is-live" : ""}`}>{stepsSentence(others, running)}</span>
          {failed > 0 && <span className="rd-steps-failed"> · {failed} failed</span>}
          {done && (
            <span className="rd-steps-done" aria-label="All done">
              ✓
            </span>
          )}
        </summary>
        <ul>
          {entry.steps.map((s, i) => {
            if (isSubagentStep(s)) return null;
            const took = s.tool === "Bash" ? stepTook(s) : null;
            const exit = stepExit(s);
            const change = s.detail && EDITS.has(s.tool) && s.ok !== false ? parseStepDiff(s.detail) : null;
            const isPlan = isPlanStep(s);
            // A Task step names its task; a TodoWrite's list says it all.
            const named = s.tool === "TaskCreate" ? s.target : planned?.named[i];
            return (
              <li key={i}>
                <span className={`ts-mark ${s.ok === null ? "is-pending" : s.ok ? "is-ok" : "is-bad"}`} aria-hidden>
                  {s.ok === null ? "…" : s.ok ? "✓" : "✕"}
                </span>
                <span className="rd-tool">{isPlan ? planStepSaid(s) : s.tool.replace(/^mcp__.+?__/, "")}</span>
                {isPlan
                  ? named && <span className="rd-task-name">{named}</span>
                  : s.target && <code title={s.target}>{rel(s.target)}</code>}
                {plan?.at === i && plan.list.length > 0 && <TodoList todos={plan.list} />}
                {(exit || took || change) && (
                  <span className="rd-step-meta">
                    {change && <Counts added={change.added} removed={change.removed} />}
                    {change?.truncated && <span>Diff truncated</span>}
                    {exit && <span className="is-bad">{exit}</span>}
                    {took && <span>{took}</span>}
                  </span>
                )}
                {s.detail && <StepDetail detail={s.detail} failed={s.ok === false} output={s.ok === false || s.tool === "Bash"} />}
              </li>
            );
          })}
        </ul>
      </details>
      {rows}
    </>
  );
});

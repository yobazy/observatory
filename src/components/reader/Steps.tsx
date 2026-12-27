// The work between replies: runs of tool calls, what was thought before
// them, and the todo lists they keep.
import { memo, useContext } from "react";
import {
  EDITS,
  countsLine,
  failedStep,
  runSucceeded,
  saidWhole,
  stepCounts,
  stepExit,
  stepTook,
  thoughtLine,
  toolName,
  type Entry,
  type TStep,
} from "../../nebula/transcript";
import { hasOutput } from "../../nebula/stepOutput";
import { runLines, type Warning } from "../../nebula/stepFold";
import { currentTodo, isPlanStep, planStepSaid, todosDone, type EntryPlan, type Todo, type TodoStatus } from "../../nebula/readerTodos";
import { isSubagentStep, subagentOf, type Subagent } from "../../nebula/subagents";
import { parseStepDiff } from "../../nebula/readerDiff";
import { Fold } from "../ReaderFold";
import { DockFold } from "./DockFold";
import { Md } from "./Md";
import { ChangeIcon, Counts, MovedFrom, StepDetail } from "./Diffs";
import { SubagentRow } from "./SubagentRow";
import { StepOutput, StepSource } from "./StepOutput";
import { StepFile, useExisting } from "./FileLink";

/** Tools whose target is a file, shown as a link to it when it's there. */
const FILE_TOOLS = new Set([...EDITS, "Read", "NotebookRead"]);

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
    <DockFold
      className="rd-docked-todos"
      line={
        <>
          <span className="rd-docked-now">{now ?? "Tasks"}</span>
          <span className="rd-docked-count" aria-label={`${todosDone(todos).replace("/", " of ")} done`}>
            {todosDone(todos)}
          </span>
        </>
      }
    >
      <TodoList todos={todos} />
    </DockFold>
  );
}

/** What failed, in a few words: only how many is in the error colour. */
function WarnWords({ warn }: { warn: Warning }) {
  return (
    <>
      <span className="rd-warn-count">{warn.count}</span> · {warn.what}
    </>
  );
}

/** What failed in a run, as one line that opens to each failed call and what
 *  it printed. */
function FailedLine({ warn, steps }: { warn: Warning; steps: TStep[] }) {
  const src = useContext(StepSource);
  return (
    <details className="rd-steps-warn">
      <summary>
        <WarnWords warn={warn} />
      </summary>
      <ul>
        {steps.map((s, i) => (
          <li key={i}>
            <span className="rd-tool">{toolName(s.tool)}</span>
            {s.target && <span className="rd-warn-target">{s.target}</span>}
            {stepExit(s) && <span className="rd-step-meta is-bad">{stepExit(s)}</span>}
            {(s.detail || (src && hasOutput(s))) && <StepOutput step={s} />}
          </li>
        ))}
      </ul>
    </details>
  );
}

/** What Claude thought before a reply or a run of steps: "Thought for 12s",
 *  open from the start in Thinking and Verbose. */
export const Thought = memo(function Thought({ thought, open = false }: { thought: NonNullable<Entry["thought"]>; open?: boolean }) {
  return (
    <Fold line={thoughtLine(thought.secs)} startOpen={open}>
      <Md text={thought.text} />
    </Fold>
  );
});

/** A run of tool calls, said in one sentence that opens to each call: a
 *  settled one where every call worked gets a check, and what Stop cut short is counted beside it. What failed reads as
 *  one warning line under it ("⚠ Failed · npm test", stepFold.ts) that
 *  opens to what it printed; a run where every call failed is only that
 *  line. A command says how long it took, and its exit code when it failed;
 *  each call's output shows when asked. In Verbose (readDetail.ts) the run
 *  starts open (`open`) and so does each output and diff (`outputs`).
 *  Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
 *  src/renderer/src/components/native-chat/tools/runs/NativeChatToolRun.tsx,
 *  src/renderer/src/components/native-chat/tools/tasks/NativeChatBackgroundTaskRun.tsx */
export const Steps = memo(function Steps({
  entry,
  root,
  fresh,
  live,
  plan: planned,
  subsRunning,
  thisTurn,
  open = false,
  outputs = false,
  said = false,
  onOpenAgent,
}: {
  entry: Entry;
  root: string;
  fresh: boolean;
  live: boolean;
  /** The working line under the thread names its step under way. */
  said?: boolean;
  /** What it shows of the plan (entryPlan). */
  plan: EntryPlan | null;
  /** Where the thread is, for how its subagents are going: whether its
   *  subagents can still be running, and whether this is in its turn under way. */
  subsRunning: boolean;
  thisTurn: boolean;
  open?: boolean;
  outputs?: boolean;
  onOpenAgent?: (sub: Subagent) => void;
}) {
  const rel = (t: string) => (root && t.startsWith(`${root}/`) ? t.slice(root.length + 1) : t);
  // Subagents get rows of their own under the run, in view without opening it.
  const others = entry.steps.filter((s) => !isSubagentStep(s));
  const subs = entry.steps.flatMap((s) => {
    const sub = subagentOf(s, { running: subsRunning, thisTurn });
    return sub ? [sub] : [];
  });
  const cut = countsLine({ ...stepCounts(others), failed: 0 });
  const running = live && others.some((s) => s.ok === null);
  const done = runSucceeded(others, running);
  const { say, warn } = runLines(others, running);
  const src = useContext(StepSource);
  // Which files the run's steps name are there, asked once for all of them.
  const files = entry.steps.map((s) => (FILE_TOOLS.has(s.tool) && s.target.startsWith("/") ? s.target : ""));
  const found = useExisting(files.filter(Boolean));
  const absOf = new Map(files.filter(Boolean).map((f, i) => [f, found[i]]));
  // The plan as this run left it, under its last step that set or read it.
  const plan = planned?.run ?? null;
  const rows = subs.length > 0 && (
    <div className={`rd-subs${fresh ? " is-new" : ""}`} data-n={others.length ? undefined : entry.n}>
      {subs.map((sub, i) => (
        <SubagentRow key={sub.call ?? i} sub={sub} onOpen={sub.call ? onOpenAgent : undefined} />
      ))}
    </div>
  );
  // Its one call, still under way, is what the working line is saying, all
  // of it: the run gets its row when there's more to it than that.
  const only = entry.steps.length === 1 ? entry.steps[0] : null;
  if (!others.length || (said && only?.ok === null && saidWhole(only))) return rows || null;
  return (
    <>
      <details
        data-n={entry.n}
        open={open}
        className={`rd-steps${say ? "" : " has-failed"}${fresh ? " is-new" : ""}`}
      >
        <summary aria-live="polite">
          <span className={`rd-steps-say${running ? " is-live" : ""}`}>{say ?? (warn && <WarnWords warn={warn} />)}</span>
          {cut && <span className="rd-steps-failed"> · {cut}</span>}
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
            const diff = !!s.detail && EDITS.has(s.tool) && s.ok !== false;
            const change = diff ? parseStepDiff(s.detail!) : null;
            const isPlan = isPlanStep(s);
            // A Task step names its task; a TodoWrite's list says it all.
            const named = s.tool === "TaskCreate" ? s.target : planned?.named[i];
            return (
              <li key={i}>
                <span
                  className={`ts-mark ${s.interrupted ? "is-cut" : s.ok === null ? "is-pending" : s.ok ? "is-ok" : "is-bad"}`}
                  title={s.interrupted ? "Interrupted" : undefined}
                  aria-hidden
                >
                  {s.interrupted ? "–" : s.ok === null ? "…" : s.ok ? "✓" : "✕"}
                </span>
                <span className="rd-tool">{isPlan ? planStepSaid(s) : toolName(s.tool)}</span>
                {change && <ChangeIcon kind={change.kind} />}
                {change?.from && <MovedFrom from={change.from} shown={rel(change.from)} />}
                {isPlan
                  ? named && <span className="rd-task-name">{named}</span>
                  : s.target && (
                      // A deleted file has nothing left to open.
                      <StepFile target={s.target} shown={rel(s.target)} abs={change?.kind === "deleted" ? null : (absOf.get(s.target) ?? null)} />
                    )}
                {plan?.at === i && plan.list.length > 0 && <TodoList todos={plan.list} />}
                {(exit || took || change) && (
                  <span className="rd-step-meta">
                    {change && <Counts added={change.added} removed={change.removed} />}
                    {change?.truncated && <span>Diff truncated</span>}
                    {exit && <span className="is-bad">{exit}</span>}
                    {took && <span>{took}</span>}
                  </span>
                )}
                {diff ? (
                  // A move alone or an empty new file has no lines to show.
                  change!.rows.length > 0 && <StepDetail detail={s.detail!} path={s.target} shown={outputs} />
                ) : (
                  (s.detail || (src && hasOutput(s))) && <StepOutput step={s} shown={outputs} />
                )}
              </li>
            );
          })}
        </ul>
      </details>
      {say && warn && <FailedLine warn={warn} steps={others.filter(failedStep)} />}
      {rows}
    </>
  );
});

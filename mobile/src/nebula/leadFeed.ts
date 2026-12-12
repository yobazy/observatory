// What a lead's chat shows under its replies (S77), worked out from its
// transcript: the desktop keeps a lead's started tasks, its asks and your
// answers in the webview's storage (leadActions.ts), which the phone can't
// read, but each of them also reaches the lead as an `[observatory]` line
// (reportLine(), eventLine()) and so sits in its transcript. From those:
// a task per `started`/`queued` line, under the reply whose START it was,
// on the desktop's four steps (its PR from the `PR opened`/`CI …`/`PR
// merged` lines, its thread from the world); an ask per ASK line the app
// didn't refuse; and an ask answered once a `the user merged …` line (or
// this phone's own Yes or No) says so. Handed to the shared chatItems().
// Pure, so its tests run under Node.
import type { Agent } from "@shared/nebula/types";
import type { Entry } from "@shared/nebula/transcript";
import { LINE_PREFIX } from "@shared/nebula/lead";
import { actionName, parseActions, startedState, type AskAction, type Outcome } from "@shared/nebula/leadActions";
import { eventText, eventThread, type ChatInput, type ChatTask } from "@shared/nebula/projectChat";

type FeedEntry = Pick<Entry, "n" | "kind" | "text" | "at">;

export interface FeedInput {
  leadId: string;
  entries: readonly FeedEntry[];
  agents: Record<string, Pick<Agent, "status" | "archived">>;
  /** The lead's ASK lines are carried out (a level above Watch). */
  acts: boolean;
  /** Asks answered from this phone, by askKey(), before the lead has the line. */
  answeredHere?: ReadonlySet<string>;
  /** Now (ms), for a just-started thread not in the world yet. */
  now?: number;
}

type Pr = { number: number; state: "open" | "merged"; checks: { state: string; failing: string[] } | null };

interface Task {
  branch: string;
  at: number;
  n?: number;
  replyAt?: number;
  agentId?: string;
  state: "queued" | "launched" | "failed";
}

/** The chat's tasks, asks and answers, for chatItems(). */
export function leadFeed(o: FeedInput): Required<Pick<ChatInput, "tasks" | "outcomes" | "answered" | "settled">> {
  const entries = [...o.entries].sort((a, b) => a.n - b.n);
  const tasks: Task[] = [];
  const outcomes: Outcome[] = [];
  const prs = new Map<string, Pr>();
  const merged = new Set<number>();
  /** When each ask was answered (by its action name), in Unix seconds. */
  const answeredAt = new Map<string, number>();
  // Each reply's START and RELEASE branches, so a task finds its reply.
  const starts = new Map<number, Set<string>>();

  for (const e of entries) {
    if (e.kind === "claude") {
      const actions = parseActions(e.text);
      starts.set(e.n, new Set(actions.flatMap((a) => (a.kind === "start" || a.kind === "release" ? [a.branch] : []))));
      const asks = o.acts ? actions.filter((a): a is AskAction => a.kind === "ask") : [];
      if (asks.length) outcomes.push({ n: e.n, at: e.at, lines: [], asks });
      continue;
    }
    if (e.kind !== "you" || !e.text.trimStart().startsWith(LINE_PREFIX)) continue;
    for (const line of e.text.split("\n")) {
      if (!line.startsWith(LINE_PREFIX)) continue;
      const body = line.slice(LINE_PREFIX.length).trim();
      let m: RegExpMatchArray | null;
      if ((m = body.match(/^(started|queued) (\S+?)(?: \(agent ([\w-]+)\)|:)/))) {
        const [, how, branch, agentId] = m;
        const had = [...tasks].reverse().find((t) => t.branch === branch && t.state === "queued");
        if (had) {
          if (how === "started") Object.assign(had, { state: "launched", agentId });
          continue;
        }
        // Its reply: the latest one whose START named this branch.
        const from = [...entries].reverse().find((r) => r.kind === "claude" && r.n < e.n && starts.get(r.n)?.has(branch));
        tasks.push({
          branch,
          at: e.at * 1000,
          ...(from ? { n: from.n, replyAt: from.at } : {}),
          ...(agentId ? { agentId } : {}),
          state: how === "started" ? "launched" : "queued",
        });
      } else if ((m = body.match(/^refused (START|RELEASE) (\S+): /))) {
        const had = [...tasks].reverse().find((t) => t.branch === m![2] && t.state === "queued");
        if (had) had.state = "failed";
      } else if ((m = body.match(/^refused (ASK merge #\d+|ASK archive [\w-]+): /))) {
        // The app didn't take it: no row, as on the desktop.
        const name = m[1];
        const o = [...outcomes].reverse().find((x) => x.asks.some((a) => actionName(a) === name));
        if (o) o.asks = o.asks.filter((a) => actionName(a) !== name);
      } else if ((m = body.match(/^(?:the user (?:merged|said no to merging) #(\d+)|couldn't merge #(\d+):)/))) {
        answeredAt.set(`ASK merge #${m[1] ?? m[2]}`, e.at);
      } else if ((m = body.match(/^(?:the user archived ([\w-]+) \(your ASK\)|the user said no to archiving ([\w-]+)|couldn't archive ([\w-]+):)/))) {
        answeredAt.set(`ASK archive ${m[1] ?? m[2] ?? m[3]}`, e.at);
      } else if ((m = body.match(/^(PR opened|PR merged|CI failed|CI passed) #(\d+):/))) {
        const thread = eventThread(line);
        const number = Number(m[2]);
        if (m[1] === "PR merged") merged.add(number);
        if (!thread) continue;
        const was = prs.get(thread);
        const pr: Pr = was?.number === number ? { ...was } : { number, state: "open", checks: null };
        if (m[1] === "PR merged") pr.state = "merged";
        else if (m[1] === "CI passed") pr.checks = { state: "passing", failing: [] };
        else if (m[1] === "CI failed") {
          const names = eventText(line).split(": ").slice(1).join(": ");
          pr.checks = { state: "failing", failing: names ? names.split(/,\s*/) : [] };
        }
        prs.set(thread, pr);
      }
    }
  }

  const now = o.now ?? Date.now();
  const chatTasks: ChatTask[] = tasks.map((t, i) => {
    const agent = t.agentId ? o.agents[t.agentId] : undefined;
    const pr = t.agentId ? prs.get(t.agentId) : undefined;
    const { label } = startedState({ state: t.state, agentId: t.agentId, launchedAt: t.at }, agent, pr ?? null, { loaded: true, now });
    return {
      taskId: `${t.branch}#${i}`,
      branch: t.branch,
      at: t.at,
      ...(t.n !== undefined ? { n: t.n, replyAt: t.replyAt } : {}),
      label,
      checks: pr?.state === "open" ? pr.checks : null,
      ...(agent && !agent.archived ? { agentId: t.agentId } : {}),
    };
  });

  return {
    tasks: chatTasks,
    outcomes,
    // askKey(): `<lead>|<n>@<at>|<action name>`.
    answered: (key) => {
      if (o.answeredHere?.has(key)) return true;
      const [, reply = "", ...rest] = key.split("|");
      const at = Number(reply.split("@")[1]);
      const when = answeredAt.get(rest.join("|"));
      return when !== undefined && (!Number.isFinite(at) || when >= at);
    },
    settled: (a) => {
      if (a.what === "merge") return merged.has(a.pr) ? `#${a.pr} is merged` : null;
      const t = o.agents[a.agentId];
      return !t ? "That thread is gone" : t.archived ? "Archived" : null;
    },
  };
}

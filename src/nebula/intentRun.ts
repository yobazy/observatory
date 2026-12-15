// Running what you said (S139): each action intent.ts reads goes through
// the app's own functions, handed in as deps (doActions.ts in the app), so
// the order of things and the words said after are tested under Node.
import { answerText } from "./replycard.ts";
import { checkAnswer, type Action, type AskNow, type PageGo } from "./intent.ts";

/** What a thread asks now, read fresh: its open decisions, and whatever the
 *  app needs to record the answer (its card). */
export interface Asking<C = unknown> {
  asks: AskNow[];
  card: C;
}

export interface DoDeps<C = unknown> {
  openProject: (id: string) => void;
  openThread: (id: string) => void;
  openPage: (go: PageGo) => void;
  openSettings: (to: { tab?: string; row?: string }) => void;
  /** Quick entry's start (quickEntryBridge.ts): the new thread's id, or
   *  null when it waits in Dispatch, and the line saying which. */
  startTask: (projectId: string, brief: string) => Promise<{ agentId: string | null; note: string }>;
  /** A thread as it is now, null when it's gone. */
  thread: (id: string) => { name: string } | null;
  /** queue.ts's enqueue: sent now, or queued for when its turn ends. */
  send: (threadId: string, text: string) => Promise<"sent" | "queued">;
  /** markDone.ts with the dot's deps; it says what happened itself. */
  markDone: (threadId: string) => Promise<boolean>;
  /** ArchiveAgent, then the thread below when it was the open one. */
  archive: (threadId: string) => Promise<void>;
  /** What it asks now; null for nothing, undefined when it can't be read. */
  asking: (threadId: string) => Promise<Asking<C> | null | undefined>;
  /** An answer sent, for Decisions' Resolved. */
  answered: (threadId: string, got: Asking<C>, picks: Record<number, string>) => void;
}

/** How it went: `note` is the notice to show, null when the screen says it. */
export type DoResult = { ok: boolean; note: string | null };

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Do `action`. Navigating says nothing (the place shows); the rest say
 *  what they did, or why they couldn't. */
export async function runAction<C>(action: Action, deps: DoDeps<C>): Promise<DoResult> {
  if (action.kind === "navigate") {
    const to = action.to;
    if (to.kind === "project") deps.openProject(to.id);
    else if (to.kind === "thread") {
      if (!deps.thread(to.id)) return { ok: false, note: `${to.name} is gone` };
      deps.openThread(to.id);
    } else if (to.kind === "page") deps.openPage(to.page.go);
    else deps.openSettings({ tab: to.tab, row: to.row });
    return { ok: true, note: null };
  }
  if (action.kind === "startTask") {
    try {
      const got = await deps.startTask(action.project, action.brief);
      if (got.agentId) deps.openThread(got.agentId);
      return { ok: true, note: got.note };
    } catch (e) {
      return { ok: false, note: `Couldn't start it: ${errText(e)}` };
    }
  }
  const name = action.threadName;
  if (!deps.thread(action.thread)) return { ok: false, note: `${name} is gone` };
  try {
    switch (action.kind) {
      case "sendToThread": {
        const how = await deps.send(action.thread, action.text);
        return { ok: true, note: how === "queued" ? `Queued for ${name}: ${action.text}` : `Told ${name}: ${action.text}` };
      }
      case "markDone":
        return { ok: await deps.markDone(action.thread), note: null };
      case "archive":
        await deps.archive(action.thread);
        return { ok: true, note: `Archived ${name}` };
      case "answerDecision": {
        // Read again just before it goes: a reply can land since the row showed.
        const got = await deps.asking(action.thread);
        if (got === undefined) return { ok: false, note: `Couldn't read what ${name} asks, so nothing was sent` };
        const checked = checkAnswer(action, got?.asks ?? null);
        if (!checked.ok) return { ok: false, note: checked.line };
        const text = answerText(checked.picks, "");
        const how = await deps.send(action.thread, text);
        if (got) deps.answered(action.thread, got, checked.picks);
        return { ok: true, note: how === "queued" ? `Queued for ${name}: ${text}` : `Answered ${name}: ${text}` };
      }
    }
  } catch (e) {
    return { ok: false, note: `Couldn't do it: ${errText(e)}` };
  }
}

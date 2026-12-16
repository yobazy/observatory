// What a "Do:" row (S142) runs: the app's own functions, as intentRun.ts
// takes them. The same as ⌘K's rows run, Quick entry's start, the queue,
// Done on a thread's dot and Archive.
import { request } from "../nebula/client";
import { askingNow } from "../nebula/decisions";
import type { PageGo } from "../nebula/intent";
import type { DoDeps } from "../nebula/intentRun";
import { markDone } from "../nebula/markDone";
import { enqueue } from "../nebula/queue";
import { openWhenThere, startIn } from "../nebula/quickEntryBridge";
import { afterClosing } from "../nebula/recentThreads";
import type { Card } from "../nebula/replycard";
import { recordResolved } from "../nebula/resolvedStore";
import { openOnPick, setSidebarPrefs } from "../nebula/sidebarLayout";
import { flash, getState, openSettings, setState } from "../nebula/store";
import { openThreads } from "../nebula/threadsNav";
import { NO_ANSWER } from "../nebula/inboxAnswers";
import { doneDeps } from "./doneDeps";
import { selectAgent } from "./selectAgent";

const agentOf = (id: string) => {
  const a = getState().agents[id];
  return a && !a.archived ? a : null;
};

function need(id: string) {
  const a = agentOf(id);
  if (!a) throw new Error("That thread is gone.");
  return a;
}

/** The deps, with how the map opens (App's column mode), and where Done's
 *  notice goes (Quick entry hears it too, S144). */
export function doDeps(showMap: () => void, say: typeof flash = flash): DoDeps<Card> {
  return {
    openProject: (id) => {
      setSidebarPrefs((sp) => openOnPick(sp, id));
      setState({ selectedProject: id, view: "sessions" });
    },
    openThread: (id) => {
      const a = agentOf(id);
      if (a) selectAgent(a);
      // Just started: opened once nebula says it exists.
      else openWhenThere(id);
    },
    openPage: (go: PageGo) => {
      if ("view" in go) setState({ view: go.view });
      else if ("threads" in go) openThreads({ tab: go.threads });
      else showMap();
    },
    openSettings: (to) => openSettings(to),
    startTask: startIn,
    thread: agentOf,
    send: (id, text) => enqueue(need(id), text, { stay: true }),
    markDone: (id) => markDone(id, say === flash ? doneDeps : { ...doneDeps, flash: say }),
    archive: async (id) => {
      const wasOpen = doneDeps.openId() === id;
      await request("ArchiveAgent", { id });
      if (wasOpen) setState(afterClosing);
    },
    asking: async (id) => {
      const got = await askingNow(need(id));
      return got && { asks: got.card.asks, card: got.card };
    },
    answered: (id, got, picks) => {
      const a = agentOf(id) ?? getState().agents[id];
      recordResolved({ id, name: a?.name ?? "", card: got.card, earlier: [], prompt: null }, { ...NO_ANSWER, picks });
    },
  };
}

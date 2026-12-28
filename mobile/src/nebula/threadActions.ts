// A thread's actions, for its ⋯ in the top bar and a long press on its row:
// what the web phone's ThreadSheet.tsx offers where the hub supports it from
// a phone (its terminal, its changes and files, its pull request, a link,
// Restart, Archive, Stop), and its settings (S95).
import { threadKey } from "@shared/nebula/projectThreads";
import { waitsOnYou } from "./decisions";
import { Alert, Linking, Platform } from "react-native";
import * as Clipboard from "expo-clipboard";
import { router } from "expo-router";
import type { Agent } from "@shared/nebula/types";
import type { SheetAction } from "@/components/Sheet";
import { conn, errText } from "./client";
import { changesHref, filesHref, terminalHref, threadHref } from "./routes";
import { stopTurn } from "./screen";
import { haptic } from "@/lib/haptics";
import { toast } from "./toast";
import { archiveThread, openThreadSettings, unarchiveThread } from "./threadSettings";

/** `observatory://thread/<id>?machine=<name>`: opens the thread in this
 *  app, on the machine named (its own `--name`, as notifications say it). */
export const threadLink = (agent: Pick<Agent, "id">, machine?: string | null) =>
  `observatory://thread/${encodeURIComponent(agent.id)}${machine ? `?machine=${encodeURIComponent(machine)}` : ""}`;

async function act(what: string, run: () => Promise<unknown>) {
  try {
    await run();
    haptic.ok();
    toast(what);
  } catch (e) {
    haptic.warn();
    toast(errText(e));
  }
}

/** By when the menu a pick came from is out of the way of a sheet: one of our
 *  own (Sheet.tsx) once it's slid down, iOS's at once. */
export const menuGone = (native = false) => (native && Platform.OS === "ios" ? 60 : 350);

/** Restart it, asked first while it's at work: that would cut its turn short. */
function sureRestart(hostId: string, agent: Agent) {
  const go = () => void act(`Restarted ${agent.name}`, () => conn(hostId).request("RestartAgent", { id: agent.id }));
  if (agent.status !== "running" || Platform.OS === "web") return go();
  Alert.alert(`Restart ${agent.name}?`, "It's working. Restarting stops this turn; the conversation stays.", [
    { text: "Cancel", style: "cancel" },
    { text: "Restart", style: "destructive", onPress: go },
  ]);
}

/** What archiving a whole row (S161) would cut short besides `agent`: a review
 *  at work, or one that wants something of you. */
function busyReview(hostId: string, agent: Agent, whole: Agent[] = []): string | null {
  const rest = whole.filter((t) => t.id !== agent.id && !t.archived);
  if (rest.some((t) => t.status === "needs_feedback" || (t.status === "terminated" && t.unseen) || waitsOnYou(threadKey(hostId, t.id)))) return "its review wants something of you";
  return rest.some((t) => t.status === "running" || t.status === "fresh") ? "its review is still at work" : null;
}

/** Archive a thread, with the rest of its row when it stands for `whole`; one
 *  whose review is busy stays, and says why, with Archive anyway. `going` runs
 *  as it's archived. False when it stays. */
export function archiveRow(hostId: string, agent: Agent, whole?: Agent[], going?: () => void): boolean {
  const go = () => {
    going?.();
    void archiveThread(hostId, agent, whole).then((ok) => ok && haptic.ok());
  };
  const busy = busyReview(hostId, agent, whole);
  if (busy) toast(`${agent.name} stays: ${busy}`, 8_000, undefined, { label: "Archive anyway", run: go });
  else go();
  return !busy;
}

export function threadActions(
  hostId: string,
  agent: Agent,
  opts: { here: "list" | "thread" | "terminal"; /** iOS draws the menu they're in. */ native?: boolean; pr?: { number: number; url: string } | null; onQuick?: () => void; /** Every open thread of its piece of work (S161), when it stands for all of them: Archive takes them all. */ whole?: Agent[]; machine?: string | null },
): SheetAction[][] {
  const live = !agent.archived;
  const view: SheetAction[] = [];
  if (live && opts.onQuick) view.push({ label: "Quick commands", symbol: "bolt", more: true, onPress: opts.onQuick });
  if (opts.here !== "thread") view.push({ label: "Conversation", symbol: "bubble.left", onPress: () => router.push(threadHref(hostId, agent.id)) });
  if (opts.here !== "terminal") view.push({ label: "Terminal", symbol: "terminal", onPress: () => router.push(terminalHref(hostId, agent.id)) });
  view.push({ label: "Changes", symbol: "plusminus", onPress: () => router.push(changesHref(hostId, agent.id)) });
  view.push({ label: "Files", symbol: "folder", onPress: () => router.push(filesHref(hostId, agent.id)) });
  if (opts.pr) view.push({ label: "Pull request", symbol: "arrow.triangle.pull", detail: `#${opts.pr.number}`, onPress: () => void Linking.openURL(opts.pr!.url) });
  view.push({
    label: "Copy link", symbol: "link",
    onPress: () => void Clipboard.setStringAsync(threadLink(agent, opts.machine)).then(() => toast("Link copied")),
  });
  const manage: SheetAction[] = live
    ? [
        { label: "Restart", symbol: "arrow.clockwise", onPress: () => sureRestart(hostId, agent) },
        {
          label: "Archive", symbol: "archivebox",
          // S95: with Undo, and back if the machine refuses.
          // Back at the tap: on a slow link you may have gone elsewhere by
          // the time it's done. A refusal says so in a toast.
          onPress: () => {
            archiveRow(hostId, agent, opts.whole, () => opts.here !== "list" && router.canGoBack() && router.back());
          },
        },
      ]
    : [{ label: "Unarchive", symbol: "tray.and.arrow.up", onPress: () => void unarchiveThread(hostId, agent) }];
  // S95: rename it, its care, don't compact, don't auto-continue.
  manage.unshift({ label: "Settings", symbol: "slider.horizontal.3", more: true, onPress: () => setTimeout(() => openThreadSettings(hostId, agent.id), menuGone(opts.here === "thread" || opts.native)) });
  // Each of its threads at work, stopped by name: never the idle one for the other.
  const stop: SheetAction[] = (opts.whole ?? [agent])
    .filter((t) => !t.archived && t.status === "running")
    .map((t, _, running) => ({ label: t.id === agent.id ? "Stop" : running.filter((x) => x.id !== agent.id).length > 1 ? `Stop review ${(opts.whole ?? []).filter((x) => x.id !== agent.id).indexOf(t) + 1}` : "Stop its review", symbol: "stop.circle", destructive: true, onPress: () => void act(`Stopped ${t.name}`, () => stopTurn(hostId, t)) }));
  return [view, manage, stop];
}

// A thread's actions, for its ⋯ in the top bar and a long press on its row:
// what the web phone's ThreadSheet.tsx offers where the hub supports it from
// a phone (its terminal, its changes and files, its pull request, a link,
// Restart, Archive, Stop).
import { Linking } from "react-native";
import * as Clipboard from "expo-clipboard";
import { router } from "expo-router";
import type { Agent } from "@shared/nebula/types";
import type { SheetAction } from "@/components/Sheet";
import { errText, request } from "./client";
import { stopTurn } from "./screen";
import { haptic } from "@/lib/haptics";
import { toast } from "./toast";

/** `observatory://thread/<id>`: opens the thread in this app. */
export const threadLink = (agent: Pick<Agent, "id">) => `observatory://thread/${encodeURIComponent(agent.id)}`;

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

export function threadActions(
  agent: Agent,
  opts: { here: "list" | "thread" | "terminal"; pr?: { number: number; url: string } | null; onQuick?: () => void },
): SheetAction[][] {
  const live = !agent.archived;
  const view: SheetAction[] = [];
  if (live && opts.onQuick) view.push({ label: "Quick commands", detail: "›", onPress: opts.onQuick });
  if (opts.here !== "thread") view.push({ label: "Conversation", onPress: () => router.push(`/thread/${agent.id}`) });
  if (opts.here !== "terminal") view.push({ label: "Terminal", onPress: () => router.push(`/terminal/${agent.id}`) });
  view.push({ label: "Changes", onPress: () => router.push(`/changes/${agent.id}`) });
  view.push({ label: "Files", onPress: () => router.push(`/files/${agent.id}`) });
  if (opts.pr) view.push({ label: "Pull request", detail: `#${opts.pr.number}`, onPress: () => void Linking.openURL(opts.pr!.url) });
  view.push({
    label: "Copy link",
    onPress: () => void Clipboard.setStringAsync(threadLink(agent)).then(() => toast("Link copied")),
  });
  const manage: SheetAction[] = live
    ? [
        { label: "Restart", onPress: () => void act(`Restarted ${agent.name}`, () => request("RestartAgent", { id: agent.id })) },
        {
          label: "Archive",
          onPress: () =>
            void act(`Archived ${agent.name}`, async () => {
              await request("ArchiveAgent", { id: agent.id });
              if (opts.here !== "list" && router.canGoBack()) router.back();
            }),
        },
      ]
    : [{ label: "Unarchive", onPress: () => void act(`Unarchived ${agent.name}`, () => request("UnarchiveAgent", { id: agent.id })) }];
  const stop: SheetAction[] =
    live && agent.status === "running" ? [{ label: "Stop", destructive: true, onPress: () => void act(`Stopped ${agent.name}`, () => stopTurn(agent)) }] : [];
  return [view, manage, stop];
}

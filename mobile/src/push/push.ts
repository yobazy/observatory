// Apple notifications for the paired machines (S64): asked for once, after
// the first pairing, never at launch. The device token goes to each machine
// (`POST /push/apns`); a THREAD_NEEDS_YOU note offers Open and Reply (typed
// in the notification); a tap opens its thread on the machine that sent it.
// The number on the app's icon is the Decisions tab's (icon.ts).
import { AppState, Platform } from "react-native";
import * as Notifications from "expo-notifications";
import * as Application from "expo-application";
import { router } from "expo-router";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { registerApns, tellIcon, unregisterApns } from "@/api/api";
import { updateHost, type Host } from "@/api/hosts";
import { getApp, liveOf, setApp, subscribe } from "@/nebula/store";
import { threadHref } from "@/nebula/routes";
import { draftKey, putBack } from "@/nebula/drafts";
import { enqueue } from "@/nebula/outbox";
import { toast } from "@/nebula/toast";
import { onWaitingNow, waitingNow } from "@/nebula/decisions";
import { IconNumber } from "./icon";
import { NEEDS_YOU_CATEGORY, OPEN_ACTION, REPLY_ACTION, hostFor, intentOf, screenOf, targetOf, type Intent } from "./route";

const ASKED = "observatory.pushAsked";
let started = false;

/** The categories, the foreground behavior and the listeners; once, at boot.
 *  Asks for nothing. */
export function startPush() {
  if (started || Platform.OS !== "ios") return;
  started = true;
  Notifications.setNotificationHandler({
    // In front: a banner for another thread, nothing for the one on screen,
    // and the icon is this app's to set.
    handleNotification: async (n) => {
      const t = targetOf(n.request.content.data, payloadOf(n));
      const from = t && hostFor(getApp().hosts, t.machine);
      const open = !!t && !!from && currentThread() === `${from.id}/${t.thread}`;
      return { shouldShowBanner: !open, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false };
    },
  });
  void Notifications.setNotificationCategoryAsync(NEEDS_YOU_CATEGORY, [
    { identifier: OPEN_ACTION, buttonTitle: "Open", options: { opensAppToForeground: true } },
    {
      identifier: REPLY_ACTION,
      buttonTitle: "Reply",
      textInput: { submitButtonTitle: "Send", placeholder: "Reply…" },
      // Foreground, so the reply goes out over a live connection even when
      // the app had been closed.
      options: { opensAppToForeground: true },
    },
  ]);
  Notifications.addNotificationResponseReceivedListener((r) => void respond(r));
  void Notifications.getLastNotificationResponseAsync().then((r) => r && respond(r));
  // Tokens can change: hand the current one to every machine that has one.
  void Notifications.getPermissionsAsync().then((p) => {
    if (p.granted) void refreshTokens();
  });
  keepBadge();
}

const payloadOf = (n: Notifications.Notification) => {
  const trigger = n.request.trigger as { payload?: Record<string, unknown> } | null;
  return trigger?.payload ?? null;
};

/** The thread on screen (`hostId/agentId`), if any. */
let shownThread: string | null = null;
export function setShownThread(key: string | null) {
  shownThread = key;
}
/** It left the screen: unless another thread has taken its place since. */
export function clearShownThread(key: string) {
  if (shownThread === key) shownThread = null;
}
export const currentThread = () => shownThread;

async function respond(r: Notifications.NotificationResponse) {
  const data = r.notification.request.content.data;
  const intent = intentOf(r.actionIdentifier, r.userText, targetOf(data, payloadOf(r.notification)));
  if (intent) return act(intent);
  // A check-in opens Tasks; the morning brief, Chat, where its card is (S98).
  const screen = screenOf(data, payloadOf(r.notification));
  if (screen) router.navigate(screen === "tasks" ? "/tasks" : "/chat");
}

/** Open the thread on the machine the note came from (and send the typed
 *  reply once that machine's world is in). A note this phone can't place
 *  goes through the thread link, which finds the machine with that thread. */
async function act(intent: Intent) {
  const { thread, machine } = intent.target;
  const from = hostFor(getApp().hosts, machine);
  if (!from) return void router.push({ pathname: "/thread/[id]", params: machine ? { id: thread, machine } : { id: thread } });
  // Already on it: a second copy would leave Back doing nothing.
  if (currentThread() !== `${from.id}/${thread}`) router.push(threadHref(from.id, thread));
  if (intent.kind !== "reply") return;
  const agent = await waitForThread(from.id, thread);
  // The words are never lost, and never typed into a prompt, where their
  // Enter would pick whatever is marked: they wait in its reply box.
  if (!agent || agent.status === "needs_feedback") {
    putBack(draftKey(from.id, thread), intent.text);
    return toast(agent ? `${agent.name} is asking you something: answer it first. Your reply is in its box.` : `Couldn't reach that thread on ${from.name}. Your reply is in its box.`, 6_000);
  }
  // The outbox says how it goes, and keeps it if it doesn't.
  enqueue(from.id, agent, intent.text, { policy: "now", via: "push", findPlace: true });
}

function waitForThread(hostId: string, id: string, ms = 15_000) {
  return new Promise<import("@shared/nebula/types").Agent | null>((resolve) => {
    const check = () => {
      const l = liveOf(getApp(), hostId);
      if (l.world.loaded && l.socket === "up") {
        off();
        clearTimeout(t);
        resolve(l.world.agents[id] ?? null);
      }
    };
    const off = subscribe(check);
    const t = setTimeout(() => (off(), resolve(null)), ms);
    check();
  });
}

/** The icon says what the Decisions tab's badge does. */
function keepBadge() {
  const icon = new IconNumber({
    waiting: waitingNow,
    hosts: () => getApp().hosts.filter((h) => h.push && h.token).map((h) => h.id),
    show: (n) => Notifications.setBadgeCountAsync(n),
    tell: async (id, says) => {
      const host = getApp().hosts.find((h) => h.id === id);
      if (host) await tellIcon(host, says);
    },
  });
  onWaitingNow(() => icon.look());
  icon.look();
  // "inactive", the app switcher passing over it, is still in front.
  AppState.addEventListener("change", (st) => (st === "active" || st === "background") && icon.setFront(st === "active"));
}

/** Whether to offer notifications now: on iOS, never asked before, and a
 *  machine to ask for. */
export async function shouldOffer(): Promise<boolean> {
  if (Platform.OS !== "ios") return false;
  if (await AsyncStorage.getItem(ASKED)) return false;
  const p = await Notifications.getPermissionsAsync();
  return p.canAskAgain && !p.granted;
}

export async function declineOffer() {
  await AsyncStorage.setItem(ASKED, "1");
}

async function deviceToken(): Promise<{ token: string; sandbox: boolean } | null> {
  const p = await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowBadge: true, allowSound: true } });
  if (!p.granted) return null;
  const t = await Notifications.getDevicePushTokenAsync();
  // A build signed for development gets its notes through APNs' sandbox.
  const env = await Application.getIosPushNotificationServiceEnvironmentAsync().catch(() => null);
  return { token: String(t.data), sandbox: env !== "production" };
}

/** Ask (once), then register this phone with `host`. Says what happened. */
export async function enablePush(host: Host): Promise<string> {
  await AsyncStorage.setItem(ASKED, "1");
  const got = await deviceToken();
  if (!got) return "Notifications are off for Observatory in Settings.";
  const sending = await registerApns(host, got.token, got.sandbox);
  await mark(host.id, true);
  return sending ? `${host.name} will buzz this phone when a thread needs you.` : `Registered. ${host.name} needs an APNs key (--apns-key) before it can send.`;
}

/** Give the current token to every machine already registered. */
async function refreshTokens() {
  const got = await deviceToken().catch(() => null);
  if (!got) return;
  for (const h of getApp().hosts.filter((h) => h.push && h.token)) await registerApns(h, got.token, got.sandbox).catch(() => {});
}

/** Removing a machine: stop its notifications first, while the token works. */
export async function disablePush(host: Host) {
  if (host.push && host.token) await unregisterApns(host).catch(() => {});
}

/** Settings › Notifications › off: this machine stops buzzing the phone. */
export async function turnOffPush(host: Host): Promise<string> {
  if (host.token) await unregisterApns(host);
  await mark(host.id, false);
  return `${host.name} won't buzz this phone any more.`;
}

async function mark(id: string, push: boolean) {
  const hosts = await updateHost(id, { push });
  const { hostsChanged } = await import("@/nebula/boot");
  hostsChanged(hosts);
  setApp({});
}

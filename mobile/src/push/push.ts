// Apple notifications for the paired machines (S64): asked for once, after
// the first pairing, never at launch. The device token goes to each machine
// (`POST /push/apns`); a THREAD_NEEDS_YOU note offers Open and Reply (typed
// in the notification); a tap opens its thread on the machine that sent it.
// The app's badge is what needs you on the current machine.
import { AppState, Platform } from "react-native";
import * as Notifications from "expo-notifications";
import * as Application from "expo-application";
import { router } from "expo-router";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { registerApns, unregisterApns } from "@/api/api";
import { updateHost, type Host } from "@/api/hosts";
import { getApp, setApp, subscribe } from "@/nebula/store";
import { errText } from "@/nebula/client";
import { toast } from "@/nebula/toast";
import { NEEDS_YOU_CATEGORY, OPEN_ACTION, REPLY_ACTION, hostFor, intentOf, targetOf, type Intent } from "./route";

const ASKED = "observatory.pushAsked";
let started = false;

/** The categories, the foreground behavior and the listeners; once, at boot.
 *  Asks for nothing. */
export function startPush() {
  if (started || Platform.OS !== "ios") return;
  started = true;
  Notifications.setNotificationHandler({
    // In front: a banner for another thread, nothing for the one on screen.
    handleNotification: async (n) => {
      const t = targetOf(n.request.content.data, payloadOf(n));
      const open = t && currentThread() === t.thread;
      return { shouldShowBanner: !open, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: true };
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

/** The thread on screen, from the route, if any. */
let shownThread: string | null = null;
export function setShownThread(id: string | null) {
  shownThread = id;
}
const currentThread = () => shownThread;

async function respond(r: Notifications.NotificationResponse) {
  const intent = intentOf(r.actionIdentifier, r.userText, targetOf(r.notification.request.content.data, payloadOf(r.notification)));
  if (intent) await act(intent);
}

/** Switch to the machine the note came from, then open the thread (and send
 *  the typed reply once its world is in). */
async function act(intent: Intent) {
  const { hosts, host } = getApp();
  const from = hostFor(hosts, intent.target.machine, host);
  if (from && from.id !== host?.id) {
    const { switchHost } = await import("@/nebula/boot");
    await switchHost(from);
  }
  router.push(`/thread/${intent.target.thread}`);
  if (intent.kind !== "reply") return;
  const agent = await waitForThread(intent.target.thread);
  if (!agent) return toast("That thread isn't on this machine");
  try {
    const { reply } = await import("@/nebula/screen");
    await reply(agent, intent.text);
    toast(`Replied to ${agent.name}`);
  } catch (e) {
    toast(errText(e));
  }
}

function waitForThread(id: string, ms = 15_000) {
  return new Promise<import("@shared/nebula/types").Agent | null>((resolve) => {
    const check = () => {
      const s = getApp();
      if (s.world.loaded && s.socket === "up") {
        off();
        clearTimeout(t);
        resolve(s.world.agents[id] ?? null);
      }
    };
    const off = subscribe(check);
    const t = setTimeout(() => (off(), resolve(null)), ms);
    check();
  });
}

/** The badge says how many threads need you on the current machine. */
function keepBadge() {
  let last = -1;
  subscribe(() => {
    const s = getApp();
    if (!s.world.loaded || s.socket !== "up") return;
    const n = Object.values(s.world.agents).filter((a) => !a.archived && a.status === "needs_feedback").length;
    if (n === last) return;
    last = n;
    void Notifications.setBadgeCountAsync(n).catch(() => {});
  });
  AppState.addEventListener("change", (st) => st === "active" && (last = -1));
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

async function mark(id: string, push: boolean) {
  const hosts = await updateHost(id, { push });
  const { hostsChanged } = await import("@/nebula/boot");
  hostsChanged(hosts);
  setApp({});
}

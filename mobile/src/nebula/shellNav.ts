// Open a shell (shell.ts) and go to it: wait for its machine to be reached,
// then the terminal screen. A failure is said in a toast.
import { router } from "expo-router";
import { conn, errText, whenReady } from "./client";
import { openShell, type ShellAt } from "./shell";
import { getApp, liveOf } from "./store";
import { terminalHref } from "./routes";
import { toast } from "./toast";
import { haptic } from "@/lib/haptics";

let opening = false;

export async function openShellAt(at: ShellAt): Promise<void> {
  // One at a time: a second tap while the machine is reached makes no second tab.
  if (opening) return;
  opening = true;
  try {
    const shell = await openShell(at, {
      whenReady: (id) => whenReady(id),
      world: () => liveOf(getApp(), at.hostId).world,
      request: (v, b) => conn(at.hostId).request(v, b),
    });
    haptic.tap();
    router.push(terminalHref(at.hostId, shell.terminal, "terminal"));
  } catch (e) {
    haptic.warn();
    toast(errText(e));
  } finally {
    opening = false;
  }
}

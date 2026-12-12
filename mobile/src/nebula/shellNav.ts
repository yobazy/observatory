// Open a shell (shell.ts) and go to it: switch to its machine if the app is
// elsewhere, then the terminal screen. A failure is said in a toast.
import { router } from "expo-router";
import { ensureOn } from "./boot";
import { errText, request } from "./client";
import { openShell, type ShellAt } from "./shell";
import { getApp } from "./store";
import { toast } from "./toast";
import { haptic } from "@/lib/haptics";

let opening = false;

export async function openShellAt(at: ShellAt): Promise<void> {
  // One at a time: a second tap while the machine switches makes no second tab.
  if (opening) return;
  opening = true;
  try {
    const shell = await openShell(at, { ensureOn: (id) => ensureOn(id), world: () => getApp().world, request });
    haptic.tap();
    router.push({ pathname: "/terminal/[id]", params: { id: shell.terminal, kind: "terminal" } });
  } catch (e) {
    haptic.warn();
    toast(errText(e));
  } finally {
    opening = false;
  }
}

// Settings › Notifications on the web (S45): this phone's pushes from the
// hub. The Mac app shows what it gave as `or` (its menu bar row) instead.
import { useEffect, useState, type ReactNode } from "react";
import { Group, Setting, Switch } from "../components/SettingsKit";
import { flash } from "../nebula/store";
import { IS_WEB } from "./platform";
import { pushState, sendTest, turnOff, turnOn, type PushState } from "./push";

const NOTE: Record<PushState, string> = {
  unsupported: "This browser can't show notifications from a web app.",
  "needs-home-screen":
    "On iPhone and iPad, add Observatory to your Home Screen first (Share › Add to Home Screen), then open it from there: iOS only lets home-screen apps notify.",
  denied: "Notifications are blocked for this page. Allow them in the browser's or the phone's settings, then come back.",
  off: "A banner when a thread is waiting on you, finishes, or stops with an error. The quiet hours set on the Mac hold here too.",
  on: "A banner when a thread is waiting on you, finishes, or stops with an error. The quiet hours set on the Mac hold here too.",
};

const said = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function PhoneNotifications({ or }: { or: ReactNode }) {
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState<"toggle" | "test" | null>(null);

  useEffect(() => {
    if (IS_WEB) void pushState().then(setState, () => setState("unsupported"));
  }, []);

  if (!IS_WEB) return <>{or}</>;
  const can = state === "on" || state === "off";

  const toggle = async (on: boolean) => {
    setBusy("toggle");
    try {
      await (on ? turnOn() : turnOff());
      if (on) flash("This phone will get notifications");
    } catch (e) {
      flash(`Couldn't turn notifications ${on ? "on" : "off"}: ${said(e)}`, 6000);
    } finally {
      setState(await pushState().catch(() => "unsupported" as const));
      setBusy(null);
    }
  };

  const test = async () => {
    setBusy("test");
    try {
      await sendTest();
      flash("Sent. It should show in a moment.");
    } catch (e) {
      flash(`Couldn't send a test: ${said(e)}`, 6000);
      setState(await pushState().catch(() => "unsupported" as const));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Group title="This phone">
      <Setting id="phone-notify">
        <div className="setting-text">
          <label className="setting-label" htmlFor="set-phone-notify">
            Notify this phone
          </label>
          <span className="setting-hint">{state ? NOTE[state] : "Checking…"}</span>
        </div>
        {can && <Switch id="set-phone-notify" on={state === "on"} onChange={(on) => void (busy ? undefined : toggle(on))} />}
      </Setting>
      {state === "on" && (
        <Setting id="phone-notify-test">
          <div className="setting-text">
            <span className="setting-label">Send a test</span>
            <span className="setting-hint">A banner from the hub, to check they reach this phone.</span>
          </div>
          <button type="button" className="btn btn-sm" disabled={!!busy} onClick={() => void test()}>
            {busy === "test" ? "Sending…" : "Send a test"}
          </button>
        </Setting>
      )}
    </Group>
  );
}

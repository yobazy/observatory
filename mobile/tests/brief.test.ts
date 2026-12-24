import { beforeEach, describe, expect, it, vi } from "vitest";

// Outside a component a hook reads its store's snapshot (the toast's, here).
vi.mock("react", () => ({ createContext: () => null, useContext: () => null, useCallback: (f: unknown) => f, useRef: (v: unknown) => ({ current: v }), useSyncExternalStore: (_sub: unknown, get: () => unknown) => get() }));

import { readPushPrefs } from "@shared/nebula/pushPrefs";
import { changePush, loadMachines, machineOf, resetMachineSettings } from "@/nebula/machineSettings";
import { homeWrite } from "@/nebula/assistantStatus";
import { briefHeadline, briefShows, hostOfItem, readBrief } from "@/nebula/briefView";
import { dismissToast, useToast } from "@/nebula/toast";
import { machines } from "./hostSim";

// S98: Settings › Notifications on a machine, the morning brief's card, and
// where the assistant lives as each machine's prefs say it.
const shown = () => useToast()?.text ?? null;
const action = () => useToast()?.action ?? null;

async function answerReads(m: ReturnType<typeof machines>, id: string, prefs: Record<string, unknown>) {
  await m.respond(id, "read_desktop_prefs", () => prefs);
  await m.respond(id, "read_settings", () => ({}));
  await m.respond(id, "session_health_settings", () => ({ idleCompaction: true, autoContinue: true, runner: "serve" }));
  await m.respond(id, "sync_status", () => ({ on: false, repos: [] }));
}

describe("Settings › Notifications", () => {
  beforeEach(() => {
    resetMachineSettings();
    dismissToast();
  });

  it("turning the brief on writes that machine's prefs at once, and Undo puts the default back by removing it", async () => {
    const m = machines("pc", "mac");
    await m.up("pc", []);
    await m.up("mac", []);
    const read = loadMachines(["pc"]);
    await answerReads(m, "pc", { quietFrom: "23:00" });
    await read;
    expect(readPushPrefs(machineOf("pc")!.prefs).briefOn).toBe(false);

    const done = changePush("pc", "briefOn", true, "Morning brief", "at 08:30");
    expect(readPushPrefs(machineOf("pc")!.prefs).briefOn).toBe(true);
    await m.respond("pc", "write_desktop_prefs", () => null);
    await done;
    expect(m.asked("pc", "write_desktop_prefs").map((x) => x.args)).toEqual([{ prefs: { briefOn: true }, removed: [] }]);
    expect(m.asked("mac", "write_desktop_prefs")).toEqual([]);
    expect(shown()).toBe("Morning brief: at 08:30 on pc.");

    action()!.run();
    await m.respond("pc", "write_desktop_prefs", () => null);
    expect(m.asked("pc", "write_desktop_prefs").map((x) => x.args).at(-1)).toEqual({ prefs: {}, removed: ["briefOn"] });
    expect(readPushPrefs(machineOf("pc")!.prefs).briefOn).toBe(false);
    // What it didn't touch stays.
    expect(machineOf("pc")!.prefs.quietFrom).toBe("23:00");
  });

  it("a machine that refuses keeps its quiet hours, and says why", async () => {
    const m = machines("pc");
    await m.up("pc", []);
    const read = loadMachines(["pc"]);
    await answerReads(m, "pc", {});
    await read;
    const done = changePush("pc", "quietHours", false, "Quiet hours", "Off");
    expect(readPushPrefs(machineOf("pc")!.prefs).quietOn).toBe(false);
    await m.respond("pc", "write_desktop_prefs", () => new Error("desktop.json is read-only"));
    await done;
    expect(readPushPrefs(machineOf("pc")!.prefs).quietOn).toBe(true);
    expect(shown()).toContain("pc didn't change Quiet hours");
  });
});

describe("the morning brief's card", () => {
  const sent = {
    brief: {
      day: "2026-12-14",
      at: 1765700000000,
      finished: [
        { project: "blog", thread: "Draft post", agent: "a7", said: "Drafted the post." },
        { project: "garden", thread: "Sync config", machine: "mac" },
      ],
      waiting: [{ project: "tools", thread: "Cron sync", agent: "a9" }],
      top: { text: "Cache the plant images", project: "garden", score: 16 },
    },
    home: true,
  };

  it("shows the home's brief on its day until put away, headlined as the push was", () => {
    const b = readBrief(sent)!;
    expect(b.finished.map((i) => [i.thread, i.agent, i.machine])).toEqual([
      ["Draft post", "a7", null],
      ["Sync config", null, "mac"],
    ]);
    expect(briefHeadline(b)).toBe("2 finished overnight · 1 waits on you");
    expect(briefShows(b, "2026-12-14", null)).toBe(true);
    expect(briefShows(b, "2026-12-15", null)).toBe(false);
    expect(briefShows(b, "2026-12-14", "2026-12-14")).toBe(false);
    // Put away yesterday: today's shows.
    expect(briefShows(b, "2026-12-14", "2026-12-13")).toBe(true);
    expect(readBrief({ brief: null, home: true })).toBeNull();
    expect(readBrief(null)).toBeNull();
    expect(briefHeadline({ ...b, finished: [], waiting: [] })).toBe("Nothing finished, nothing waits on you");
  });

  it("says which pipelines failed overnight, and never that nothing waits when one did", () => {
    const failed = [{ project: "Ingest", thread: "Ingest failed at Store", agent: null, machine: null, said: "Connection refused" }];
    const b = readBrief({ brief: { ...sent.brief, failed } })!;
    expect(b.failed).toEqual([{ project: "", thread: "Ingest failed at Store", agent: null, machine: null, said: "Connection refused" }]);
    expect(briefHeadline(b)).toBe("2 finished overnight · 1 waits on you · 1 pipeline failed");
    expect(briefHeadline({ ...b, finished: [], waiting: [], failed: [...b.failed, ...b.failed] })).toBe("2 pipelines failed");
    // An older serve sends none.
    expect(readBrief(sent)!.failed).toEqual([]);
  });

  it("a row opens on the machine it names, else on the home", () => {
    const hosts = [
      { id: "1", name: "pc" },
      { id: "2", name: "My Mac", machine: "mac" },
    ];
    expect(hostOfItem(hosts, "1", { machine: null })?.id).toBe("1");
    expect(hostOfItem(hosts, "1", { machine: "mac" })?.id).toBe("2");
    expect(hostOfItem(hosts, "1", { machine: "laptop" })).toBeNull();
  });
});

describe("where the assistant lives", () => {
  it("each machine is told the home's name, and Off names none", () => {
    expect(homeWrite(true, "pc")).toEqual({ prefs: { assistantOn: true, assistantHome: "pc" }, removed: [] });
    expect(homeWrite(false, "pc")).toEqual({ prefs: { assistantOn: false, assistantHome: "pc" }, removed: [] });
    expect(homeWrite(false, null)).toEqual({ prefs: { assistantOn: false }, removed: ["assistantHome"] });
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";

// Outside a component a hook reads its store's snapshot (the toast's, here).
vi.mock("react", () => ({ createContext: () => null, useContext: () => null, useCallback: (f: unknown) => f, useRef: (v: unknown) => ({ current: v }), useSyncExternalStore: (_sub: unknown, get: () => unknown) => get() }));

import { across, projectValue } from "@shared/nebula/settingsPages";
import { changeEvery, changeProject, loadMachines, machineOf, resetMachineSettings } from "@/nebula/machineSettings";
import { archiveThread, renameThread, setThreadFlag } from "@/nebula/threadSettings";
import { threadHealthOf } from "@/nebula/health";
import { getApp } from "@/nebula/store";
import { dismissToast, useToast } from "@/nebula/toast";
import { agent } from "./fixtures";
import { machines } from "./hostSim";

// S95: Settings › Every thread, a project's page and a thread's sheet,
// through the real connections to fake machines.
const shown = () => useToast()?.text ?? null;
const action = () => useToast()?.action ?? null;
const REPO = "/r/garden";

type Sim = ReturnType<typeof machines>;

/** What each machine's serve answers when a settings page opens. */
async function answerReads(m: Sim, id: string, prefs: Record<string, unknown>, settings: Record<string, unknown> = {}) {
  await m.respond(id, "read_desktop_prefs", () => prefs);
  await m.respond(id, "read_settings", () => settings);
  await m.respond(id, "session_health_settings", () => ({ idleCompaction: true, autoContinue: true, runner: "serve" }));
  await m.respond(id, "sync_status", () => ({ on: false, repos: [] }));
}

const names = () => getApp().hosts.map((h) => ({ name: h.name, m: machineOf(h.id) }));

describe("Settings on the phone", () => {
  beforeEach(() => {
    resetMachineSettings();
    dismissToast();
  });

  it('with pc and the Mac on different care defaults it reads "pc: Careful · mac: Standard", and Standard writes both', async () => {
    const m = machines("pc", "mac");
    await m.up("pc", []);
    await m.up("mac", []);
    const read = loadMachines(["pc", "mac"]);
    await answerReads(m, "pc", { careDefault: "careful", mode: "dark" });
    await answerReads(m, "mac", {});
    await read;
    expect(across("care-default", names()).text).toBe("pc: Careful · mac: Standard");

    const done = changeEvery("care-default", "standard");
    // At once, before either machine answers.
    expect(across("care-default", names()).text).toBe("Standard");
    await m.respond("pc", "write_desktop_prefs", () => null);
    await m.respond("mac", "write_desktop_prefs", () => null);
    await done;
    expect(m.asked("pc", "write_desktop_prefs").map((x) => x.args)).toEqual([{ prefs: {}, removed: ["careDefault"] }]);
    expect(m.asked("mac", "write_desktop_prefs").map((x) => x.args)).toEqual([{ prefs: {}, removed: ["careDefault"] }]);
    expect(shown()).toBe("Care: Standard on pc and mac.");
    expect(action()?.label).toBe("Undo");

    // Undo puts each machine back to what it had.
    action()!.run();
    await m.respond("pc", "write_desktop_prefs", () => null);
    await m.respond("mac", "write_desktop_prefs", () => null);
    expect(m.asked("pc", "write_desktop_prefs").map((x) => x.args).at(-1)).toEqual({ prefs: { careDefault: "careful" }, removed: [] });
    expect(m.asked("mac", "write_desktop_prefs").map((x) => x.args).at(-1)).toEqual({ prefs: {}, removed: ["careDefault"] });
    expect(across("care-default", names()).text).toBe("pc: Careful · mac: Standard");
  });

  it("with the Mac unreachable it writes pc and says the Mac is out of step", async () => {
    const m = machines("pc", "mac");
    await m.up("pc", []);
    const read = loadMachines(["pc", "mac"]);
    await answerReads(m, "pc", {});
    await read;
    expect(across("care-default", names())).toEqual({ value: "standard", text: "Standard", missing: ["mac"] });

    const done = changeEvery("care-default", "careful");
    await m.respond("pc", "write_desktop_prefs", () => null);
    await done;
    expect(m.asked("pc", "write_desktop_prefs").map((x) => x.args)).toEqual([{ prefs: { careDefault: "careful" }, removed: [] }]);
    expect(shown()).toBe("Care: Careful on pc. mac wasn't reached, so it's out of step until you change it there.");
  });

  it("a refused write puts the value back, and a toast says why", async () => {
    const m = machines("pc");
    await m.up("pc", []);
    const read = loadMachines(["pc"]);
    await answerReads(m, "pc", {}, { projects: { [REPO]: { run_command: "npm run dev" } } });
    await read;
    expect(projectValue("project-permissions", machineOf("pc")!, REPO)).toEqual({ value: "default", shown: "Ask me", from: "default" });

    const done = changeProject("pc", REPO, "project-permissions", "free");
    expect(projectValue("project-permissions", machineOf("pc")!, REPO)).toEqual({ value: "free", shown: "Run free", from: "project" });
    expect(m.asked("pc", "write_project_setting").map((x) => x.args)).toEqual([{ repo: REPO, field: "permissions", value: "free" }]);
    await m.respond("pc", "write_project_setting", () => new Error("config.json is read-only"));
    await done;
    expect(projectValue("project-permissions", machineOf("pc")!, REPO)).toEqual({ value: "default", shown: "Ask me", from: "default" });
    expect(projectValue("project-run", machineOf("pc")!, REPO).value).toBe("npm run dev");
    expect(shown()).toBe("pc didn't change Permissions: config.json is read-only");
    expect(action()).toBeNull();
  });

  it("a thread's sheet renames it, its header showing the new name at once, and a refused rename goes back", async () => {
    const m = machines("pc");
    const a1 = agent("agent-1", "w1", { name: "agent-1" });
    await m.up("pc", [a1]);
    const done = renameThread("pc", a1, "  Fix the login redirect ");
    expect(getApp().live.pc.world.agents["agent-1"].name).toBe("Fix the login redirect");
    await m.ack("pc", "RenameAgent");
    await done;
    expect(m.asked("pc", "send").map((x) => x.args.request)).toEqual([{ RenameAgent: { id: "agent-1", name: "Fix the login redirect", req_id: 1 } }]);
    expect(shown()).toBe("Renamed to Fix the login redirect");

    const again = renameThread("pc", { ...a1, name: "Fix the login redirect" }, "Login");
    await m.ack("pc", "RenameAgent", "No such agent");
    await again;
    expect(getApp().live.pc.world.agents["agent-1"].name).toBe("Fix the login redirect");
    expect(shown()).toBe("Couldn't rename Fix the login redirect: No such agent");
  });

  it("a thread's sheet turns off its idle compaction through set_thread_health, shown at once", async () => {
    const m = machines("pc");
    const a1 = agent("agent-1", "w1");
    await m.up("pc", [a1]);
    const done = setThreadFlag("pc", a1, "noCompact", true);
    expect(threadHealthOf("pc", "agent-1")?.noCompact).toBe(true);
    expect(m.asked("pc", "set_thread_health").map((x) => x.args)).toEqual([{ agent: "agent-1", noCompact: true, noContinue: null }]);
    await m.respond("pc", "set_thread_health", () => ({ agent: "agent-1", context: null, compactions: [], continue: null, noCompact: true, noContinue: false }));
    await done;
    expect(threadHealthOf("pc", "agent-1")?.noCompact).toBe(true);

    // Refused: back as it was, and said.
    const off = setThreadFlag("pc", a1, "noCompact", false);
    expect(threadHealthOf("pc", "agent-1")?.noCompact).toBe(false);
    await m.respond("pc", "set_thread_health", () => new Error("set_thread_health is not available on the web yet."));
    await off;
    expect(threadHealthOf("pc", "agent-1")?.noCompact).toBe(true);
    expect(shown()).toBe("agent-1 didn't change: set_thread_health is not available on the web yet.");
  });

  it("a thread's sheet archives it with Undo, which unarchives it", async () => {
    const m = machines("pc");
    const a1 = agent("agent-1", "w1");
    await m.up("pc", [a1]);
    const done = archiveThread("pc", a1);
    expect(getApp().live.pc.world.agents["agent-1"].archived).toBe(true);
    await m.ack("pc", "ArchiveAgent");
    expect(await done).toBe(true);
    expect(shown()).toBe("Archived agent-1");
    action()!.run();
    expect(getApp().live.pc.world.agents["agent-1"].archived).toBe(false);
    await m.ack("pc", "UnarchiveAgent");
    expect(m.asked("pc", "send").map((x) => Object.keys(x.args.request as object)[0])).toEqual(["ArchiveAgent", "UnarchiveAgent"]);
    expect(shown()).toBe("Unarchived agent-1");
  });
});

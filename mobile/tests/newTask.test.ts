import { describe, expect, it } from "vitest";
import { agentName, baseFor, checkouts, createAgentBody, createTerminalBody, createWorktreeBody, defaultKind, freeBranch, kindsOffered, wantedBranch } from "@/nebula/newTask";
import { CLOSE_LINE } from "@shared/nebula/closeLine";
import { worktree } from "./fixtures";

describe("starting a task from the phone", () => {
  it("builds the CreateAgent request the desktop sends, with Settings' model and effort", () => {
    const settings = { quick_prompt_kind: "codex", codex_model: "gpt-5", codex_effort: "high", claude_model: "opus" };
    const kind = defaultKind(settings);
    expect(kind).toBe("codex");
    expect(createAgentBody({ worktree: "w1", kind, settings, prompt: "  fix the build \n", taken: ["agent-1", "agent-3"] })).toEqual({
      worktree: "w1",
      name: "agent-2",
      kind: "codex",
      custom_harness: null,
      model: "gpt-5",
      effort: "high",
      auto_title: true,
      cloud_prompt: null,
      starting_prompt: `fix the build\n\n${CLOSE_LINE}`,
      issue_url: null,
    });
  });

  it("a model and effort picked for the task go over Settings', each on its own", () => {
    const settings = { claude_model: "opus", claude_effort: "high" };
    const body = (picked: { model?: string; effort?: string }) => createAgentBody({ worktree: "w", kind: "claude", settings, prompt: "x", taken: [], picked });
    expect(body({ model: "sonnet", effort: "low" })).toMatchObject({ model: "sonnet", effort: "low" });
    expect(body({ effort: "max" })).toMatchObject({ model: "opus", effort: "max" });
    expect(body({})).toMatchObject({ model: "opus", effort: "high" });
  });

  it("a model set to default sends none, and an unknown harness falls back to Claude Code", () => {
    const body = createAgentBody({ worktree: "w", kind: defaultKind({ quick_prompt_kind: "nope", claude_model: "default" }), settings: { claude_model: "default" }, prompt: "", taken: [] });
    expect(body).toMatchObject({ kind: "claude", model: null, starting_prompt: null, name: "agent-1" });
  });

  it("OpenCode is read under its TUI name", () => {
    expect(defaultKind({ quick_prompt_kind: "opencode" })).toBe("open_code");
  });

  it("offers the project's checkouts, main first", () => {
    const list = checkouts([worktree("b", "p1", "feature"), worktree("a", "p1"), worktree("c", "p2")], "p1");
    expect(list.map((w) => w.id)).toEqual(["a", "b"]);
    expect(agentName([])).toBe("agent-1");
  });

  it("names a new worktree's branch from the task, as the desktop's LaunchDialog does, and falls back when it's empty", () => {
    expect(wantedBranch("Add a health check", "")).toBe("add-a-health-check");
    expect(wantedBranch("Fix the login redirect on Safari, again!", "")).toBe("fix-the-login-redirect-on");
    expect(wantedBranch("  ", "")).toBe("task");
    expect(wantedBranch("?!", "  ")).toBe("task");
    expect(wantedBranch("add a health check", " my-branch ")).toBe("my-branch");
  });

  it("steers clear of the project's worktree branches and local branches, not other projects'", () => {
    const trees = [worktree("a", "p1"), worktree("b", "p1", "add-a-health-check"), worktree("c", "p2", "task")];
    expect(freeBranch("add-a-health-check", trees, "p1", ["add-a-health-check-2"])).toBe("add-a-health-check-3");
    expect(freeBranch("task", trees, "p1", [])).toBe("task");
    expect(freeBranch("main", trees, "p1", [])).toBe("main-2");
  });

  it("builds the desktop's CreateWorktree and CreateTerminal requests", () => {
    expect(createWorktreeBody({ project: "p1", branch: "add-a-health-check", base: null })).toEqual({ project: "p1", branch: "add-a-health-check", base: null });
    expect(createTerminalBody("w9")).toEqual({ worktree: "w9", name: null });
  });

  it("starts from the base picked, else Settings' base branch, else the daemon's default", () => {
    expect(baseFor({ worktree_base_branch: "develop" }, "release")).toBe("release");
    expect(baseFor({ worktree_base_branch: "develop" }, null)).toBe("develop");
    expect(baseFor({ worktree_base_branch: "" }, null)).toBeNull();
    expect(baseFor({}, null)).toBeNull();
  });

  it("offers the default harness first, then the others Settings has on", () => {
    expect(kindsOffered({})).toEqual(["claude"]);
    expect(kindsOffered({ quick_prompt_kind: "codex", codex_enabled: true, opencode_enabled: true })).toEqual(["codex", "claude", "open_code"]);
    expect(kindsOffered({ claude_enabled: false, pi_enabled: true })).toEqual(["claude", "pi"]);
  });
});

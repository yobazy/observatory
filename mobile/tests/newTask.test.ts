import { describe, expect, it } from "vitest";
import { agentName, checkouts, createAgentBody, defaultKind } from "@/nebula/newTask";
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
      starting_prompt: "fix the build",
      issue_url: null,
    });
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
});

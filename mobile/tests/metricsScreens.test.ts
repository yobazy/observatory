import { describe, expect, it } from "vitest";
import { screenOf, threadOn } from "@/metrics/screens";

describe("the screen a route is", () => {
  it("is the route's pattern, never its ids", () => {
    expect(screenOf(["(tabs)"])).toBe("home");
    expect(screenOf(["(tabs)", "index"])).toBe("home");
    expect(screenOf(["(tabs)", "chat"])).toBe("chat");
    expect(screenOf(["(tabs)", "decisions"])).toBe("decisions");
    expect(screenOf(["(tabs)", "projects"])).toBe("projects");
    expect(screenOf(["(tabs)", "settings"])).toBe("settings");
    expect(screenOf(["h", "[host]", "thread", "[id]"])).toBe("thread");
    expect(screenOf(["h", "[host]", "thread", "[id]"], { lead: true })).toBe("chat");
    expect(screenOf(["h", "[host]", "terminal", "[id]"])).toBe("terminal");
    expect(screenOf(["h", "[host]", "terminal", "[id]"], { kind: "terminal" })).toBe("shell");
    expect(screenOf(["h", "[host]", "changes", "[id]"])).toBe("changes");
    expect(screenOf(["h", "[host]", "file"])).toBe("file");
    expect(screenOf(["thread", "[id]"])).toBe("link");
    expect(screenOf(["new"])).toBe("new_task");
    expect(screenOf(["add"])).toBe("add_project");
    expect(screenOf(["pair"])).toBe("pair");
    // Usage opens from Settings since S83, no longer a tab.
    expect(screenOf(["usage"])).toBe("usage");
    expect(screenOf([])).toBe("home");
  });

  it("knows the thread a reader or terminal shows, by machine", () => {
    expect(threadOn("thread", { host: "h1", id: "agent-1" })).toEqual({ key: "h1/agent-1", hostId: "h1", id: "agent-1", on: "reader" });
    expect(threadOn("terminal", { host: "h1", id: "agent-1" })).toEqual({ key: "h1/agent-1", hostId: "h1", id: "agent-1", on: "terminal" });
    expect(threadOn("changes", { host: "h1", id: "agent-1" })).toBeNull();
    expect(threadOn("thread", { id: "agent-1" })).toBeNull();
  });
});

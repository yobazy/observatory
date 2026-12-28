import { describe, expect, it } from "vitest";
import { CHAT_LINE, withChatLine } from "@shared/nebula/chatLine";
import type { Agent, Project, Worktree } from "@shared/nebula/types";
import { chatHost, chatPlace, chatsAcross, keptChat, type ChatDeps } from "@/nebula/chatPlace";
import { createAgentBody } from "@/nebula/newTask";
import type { World } from "@/nebula/reducer";

const FOLDER = "/home/me/.local/share/observatory/chats";
const AT = { hostId: "pc", hostName: "pc" };

function machine(o: { made?: boolean; settings?: Record<string, unknown>; home?: string | null; trust?: string } = {}) {
  const asked: string[] = [];
  const projects: Record<string, Project> = { shop: { id: "shop", repo_path: "/r/chats" } as Project };
  if (o.made) projects.c = { id: "c", repo_path: FOLDER } as Project;
  const deps: ChatDeps = {
    whenReady: async () => {},
    invoke: async <T,>(cmd: string, args: Record<string, unknown>) => {
      asked.push(cmd === "trust_folder" ? `trust ${args.step} ${args.folder}` : cmd);
      if (cmd === "trust_folder" && o.trust) throw new Error(o.trust);
      return (cmd === "home_dir" ? (o.home === undefined ? "/home/me" : o.home) : cmd === "read_settings" ? (o.settings ?? {}) : true) as T;
    },
    request: async (variant, body) => {
      asked.push(`${variant} ${body.path} ${body.create_missing}`);
      projects.c = { id: "c", repo_path: String(body.path) } as Project;
      return { Project: "c" };
    },
    world: () => ({ projects, worktrees: {} }),
    checkout: async (project) => ({ id: `w-${project}`, path: FOLDER }) as Worktree,
  };
  return { asked, deps };
}

describe("where a chat from the phone goes", () => {
  it("makes the folder with the first, trusts it for the agent, and not a repo called chats", async () => {
    const { asked, deps } = machine();
    expect(await chatPlace(AT, deps)).toMatchObject({ project: "c", worktree: "w-c", kind: "claude", path: FOLDER });
    expect(asked).toEqual(["read_settings", "home_dir", `AddProject ${FOLDER} true`, `trust claude-json ${FOLDER}`]);
  });

  it("uses the one that's there", async () => {
    const { asked, deps } = machine({ made: true, settings: { quick_prompt_kind: "codex", codex_enabled: true } });
    expect((await chatPlace(AT, deps)).kind).toBe("codex");
    expect(asked).toEqual(["read_settings", `trust codex-toml ${FOLDER}`]);
  });

  it("runs on the agent picked for it, when it's on there", async () => {
    const both = { quick_prompt_kind: "claude", codex_enabled: true };
    expect((await chatPlace(AT, machine({ made: true, settings: both }).deps, "codex")).kind).toBe("codex");
    expect((await chatPlace(AT, machine({ made: true, settings: {} }).deps, "codex")).kind).toBe("claude");
  });

  it("makes it once for two sent together", async () => {
    const { asked, deps } = machine();
    await Promise.all([chatPlace(AT, deps), chatPlace(AT, deps)]);
    expect(asked.filter((a) => a.startsWith("AddProject"))).toHaveLength(1);
  });

  it("starts all the same when trusting is refused, and says why when it can't", async () => {
    expect((await chatPlace(AT, machine({ trust: "no" }).deps)).worktree).toBe("w-c");
    await expect(chatPlace(AT, machine({ home: null }).deps)).rejects.toThrow("Couldn't find the home folder on pc.");
    await expect(chatPlace(AT, { ...machine().deps, whenReady: () => Promise.reject(new Error("asleep")) })).rejects.toThrow("Couldn't reach pc: asleep");
  });

  it("runs on the assistant's machine, else the usual one, else any that's reached", () => {
    const m = (hostId: string, online = true) => ({ hostId, online });
    expect(chatHost([m("mac"), m("pc")], "pc", "mac")?.hostId).toBe("pc");
    expect(chatHost([m("mac"), m("old"), m("pc", false)], "pc", "old")?.hostId).toBe("old");
    expect(chatHost([m("mac"), m("pc", false)], "pc", "pc")?.hostId).toBe("mac");
    expect(chatHost([m("mac", false)], undefined, "mac")).toBe(null);
  });
});

it("lists every machine's chats, the last one spoken in first", () => {
  const m = (hostId: string, at: number) => ({
    hostId,
    name: hostId,
    world: {
      projects: { c: { id: "c", repo_path: FOLDER } },
      worktrees: { w: { id: "w", project_id: "c" } },
      agents: { a: { id: "a", worktree_id: "w", archived: false, recent_prompts: [{ text: "hi", submitted_at: at }] } as unknown as Agent },
    } as unknown as World,
  });
  expect(chatsAcross([m("mac", 1), m("pc", 2)]).map((c) => c.hostId)).toEqual(["pc", "mac"]);
});

it("keeps a brain dump a chat over a restart", () => {
  expect(keptChat(JSON.stringify({ draft: "x", waiting: [], chatting: true }))).toBe(true);
  expect(keptChat(JSON.stringify({ draft: "x" }))).toBe(false);
  expect(keptChat("nonsense")).toBe(false);
  expect(keptChat(null)).toBe(false);
});

it("asks no close verdict of a Codex chat", () => {
  const body = createAgentBody({ worktree: "w", kind: "codex", settings: {}, prompt: withChatLine("why the sea"), taken: [] });
  expect(body.starting_prompt?.endsWith(CHAT_LINE)).toBe(true);
});

import { describe, expect, it } from "vitest";
import { homeRoute } from "@shared/nebula/homeRoute";
import type { Agent, Project, Worktree } from "@shared/nebula/types";
import { homeLeads, homeProjects, homeTargets, listAsk } from "@/nebula/homeGuess";
import type { ProjectGroup } from "@/nebula/projectGroups";

const NOW = 1_800_000_000_000;
const machine = (hostId: string, projects: Record<string, [string, string][]>) => ({
  hostId,
  name: hostId,
  online: true,
  world: {
    loaded: true,
    projects: Object.fromEntries(Object.keys(projects).map((id) => [id, { id, name: id, repo_path: `/r/${id}` } as Project])),
    worktrees: Object.fromEntries(Object.keys(projects).map((id) => [`w-${id}`, { id: `w-${id}`, project_id: id, is_main: true } as Worktree])),
    agents: Object.fromEntries(
      Object.entries(projects).flatMap(([id, threads]) =>
        threads.map(([name, text], i) => [`${id}-${i}`, { id: `${id}-${i}`, name, worktree_id: `w-${id}`, archived: false, recent_prompts: [{ text, submitted_at: NOW - 1000 }] } as unknown as Agent]),
      ),
    ),
  },
});
const group = (key: string, at: [string, string][]): ProjectGroup => ({
  key,
  name: key,
  detail: "",
  source: null,
  locations: at.map(([hostId, projectId]) => ({ hostId, hostName: hostId, projectId, name: projectId, path: `/r/${projectId}`, online: true })),
});

describe("the phone's Home", () => {
  const machines = [
    machine("pc", { shop: [["Cart badge", "fix the stripe checkout badge"]], docs: [["Guides", "search on the guides page"]] }),
    machine("mac", { shop2: [["Refunds", "stripe refunds fail at checkout"]] }),
  ] as unknown as Parameters<typeof homeProjects>[1];
  const groups = [group("storefront", [["pc", "shop"], ["mac", "shop2"]]), group("docs", [["pc", "docs"]])];
  const projects = homeProjects(groups, machines);

  it("knows a project on two machines once, by both machines' threads", () => {
    expect(projects.map((p) => [p.id, p.threads.length])).toEqual([["storefront", 2], ["docs", 1]]);
    expect(projects[0].at).toBeGreaterThan(0);
  });

  it("sends a question to the assistant only while its machine is reached", () => {
    const to = (o: Parameters<typeof homeTargets>[1]) => homeRoute("what is waiting on me?", homeTargets(projects, o), projects).to;
    expect(to({ assistant: true, away: null, connecting: false })).toBe("assistant");
    expect(to({ assistant: true, away: "pc", connecting: false })).toBe("away");
    expect(to({ assistant: false, away: null, connecting: false })).toBe("nobody");
  });

  it("asks where a task goes when it isn't clear", () => {
    const targets = homeTargets(projects, { assistant: true, away: null, connecting: false });
    expect(homeRoute("fix the tests", targets, projects, null, [], NOW).to).toBe("pick");
    expect(homeRoute("fix the storefront tests", targets, projects, null, [], NOW)).toMatchObject({ to: "project", id: "storefront" });
  });

  it("asks the lead on a machine that's reached, and says where the only one is when it isn't", () => {
    const g = group("storefront", [
      ["ma", "p1"],
      ["mb", "p2"],
    ]);
    const leads = { ma: [{ agentId: "L1", projectId: "p1" }], mb: [{ agentId: "L2", projectId: "p2" }] };
    expect(homeLeads([g], leads)[0].agentId).toBe("ma/L1");
    g.locations[0].online = false;
    expect(homeLeads([g], leads)).toEqual([{ id: "storefront", name: "storefront", agentId: "mb/L2" }]);
    expect(homeLeads([g], { ma: leads.ma })).toEqual([{ id: "storefront", name: "storefront", agentId: "ma/L1", away: "ma" }]);
    expect(homeLeads([g], {})).toEqual([]);
  });

  it("hands a list over whole", () => {
    expect(listAsk("- one\n- two\n")).toMatch(/\n\n- one\n- two$/);
  });
});

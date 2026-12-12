import { describe, expect, it } from "vitest";
import { findLeads, leadIdsOf, readRoster, readTopLead } from "@/nebula/leads";
import { buildHome } from "@/nebula/home";
import { EMPTY } from "@/nebula/reducer";
import { agent, project, worktree } from "./fixtures";

const projects = { p1: project("p1", "shop"), p2: project("p2", "blog", 1) };
const worktrees = { w1: worktree("w1", "p1"), w1b: worktree("w1b", "p1", "fix-login"), w2: worktree("w2", "p2"), home: worktree("home", "p2") };

describe("which threads are leads", () => {
  it("a lead on the roster is its project's chat, whatever it's called, with the roster's level", () => {
    const agents = { a1: agent("a1", "w1", { name: "Shop helper", model: "sonnet" }), a2: agent("a2", "w1b", { name: "Fix login" }) };
    const leads = findLeads({ agents, worktrees, projects }, { roster: [{ id: "a1", kind: "lead", project: "p1", level: 3 }] });
    expect(leads.map((l) => [l.agentId, l.projectId, l.name, l.model, l.level])).toEqual([["a1", "p1", "shop", "sonnet", 3]]);
  });

  it("without a roster, a thread named Lead <project> in the main checkout is the lead, and one on a branch isn't", () => {
    const agents = {
      a1: agent("a1", "w1", { name: "Lead shop" }),
      a2: agent("a2", "w1b", { name: "Lead shop" }),
      a3: agent("a3", "w2", { name: "Lead Chat Avatars" }),
    };
    expect(findLeads({ agents, worktrees, projects }).map((l) => l.agentId)).toEqual(["a1"]);
  });

  it("a thread that was sent [observatory] lines, or started with a lead's prompt, is a lead too", () => {
    const agents = {
      a1: agent("a1", "w1", { name: "agent-1", recent_prompts: [{ text: "[observatory] finished: Fix login on fix-login (agent a2): done", submitted_at: 1 }] }),
      a2: agent("a2", "w2", { name: "agent-2", recent_prompts: [{ text: "You are the lead for the project blog…", submitted_at: 1 }] }),
    };
    expect(findLeads({ agents, worktrees, projects }).map((l) => [l.agentId, l.projectId])).toEqual([
      ["a2", "p2"],
      ["a1", "p1"],
    ]);
  });

  it("the top lead comes first as All projects, from the desktop's prefs with its pet, else by its name", () => {
    const agents = { t: agent("t", "home", { name: "agent-9", model: "opus" }), l: agent("l", "w1", { name: "Lead shop" }) };
    const fromPrefs = findLeads({ agents, worktrees, projects }, { top: { agentId: "t", model: "opus", pet: { kind: "frog", coat: "green" } } });
    expect(fromPrefs.map((l) => [l.agentId, l.projectId, l.name, l.title, l.pet.kind])).toEqual([
      ["t", null, "All projects", "Top lead", "frog"],
      ["l", "p1", "shop", "shop lead", expect.any(String)],
    ]);
    const byName = findLeads({ agents: { ...agents, t: { ...agents.t, name: "Lead" } }, worktrees, projects });
    expect(byName.map((l) => [l.agentId, l.projectId, l.pet.kind])).toEqual([
      ["t", null, "jaguar"],
      ["l", "p1", byName[1].pet.kind],
    ]);
  });

  it("an archived lead isn't a chat, and two in one project leave the roster's", () => {
    const agents = {
      a1: agent("a1", "w1", { name: "Lead shop", status_changed_at: 50 }),
      a2: agent("a2", "w1", { name: "Lead shop", status_changed_at: 10 }),
      a3: agent("a3", "w2", { name: "Lead blog", archived: true }),
    };
    expect(findLeads({ agents, worktrees, projects }, { roster: [{ id: "a2", kind: "lead", project: "p1", level: null }] }).map((l) => l.agentId)).toEqual(["a2"]);
  });

  it("a project's default face is the desktop's, picked from its name", () => {
    const agents = { a1: agent("a1", "w1", { name: "Lead shop" }) };
    const [l] = findLeads({ agents, worktrees, projects });
    const again = findLeads({ agents: { a9: agent("a9", "w1", { name: "Lead shop" }) }, worktrees, projects })[0];
    expect(l.pet).toEqual(again.pet);
  });

  it("the home leaves the leads' threads out of Needs you and their projects' lists", () => {
    const agents = {
      lead: agent("lead", "w1", { name: "Lead shop", status: "needs_feedback" }),
      t1: agent("t1", "w1b", { status: "needs_feedback" }),
    };
    const w = { ...EMPTY, agents, worktrees, projects, loaded: true };
    const home = buildHome(w, {}, "", leadIdsOf(findLeads(w)));
    expect(home.needsYou.map((r) => r.agent.id)).toEqual(["t1"]);
    expect(home.projects.find((p) => p.project.id === "p1")?.threads.map((r) => r.agent.id)).toEqual(["t1"]);
  });

  it("the roster and the prefs are read leniently: an older server's answer is no roster", () => {
    expect(readRoster({ leads: [{ id: "a", kind: "lead", project: "p", level: 2 }, { id: "b", kind: "task" }, { kind: "top" }] })).toEqual([{ id: "a", kind: "lead", project: "p", level: 2 }]);
    expect(readRoster(null)).toEqual([]);
    expect(readRoster("lead_roster is not available on the web yet.")).toEqual([]);
    expect(readTopLead({ agentId: "t", model: "opus", notes: "x" })).toEqual({ agentId: "t", model: "opus", pet: undefined });
    expect(readTopLead({ model: "opus" })).toBeNull();
  });
});

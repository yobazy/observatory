import { describe, expect, it } from "vitest";
import { defaultParent, nameProblem, planAdd, projectAt } from "@/nebula/addProject";
import { EMPTY, type World } from "@/nebula/reducer";
import { project, worktree } from "./fixtures";

const world: World = {
  ...EMPTY,
  loaded: true,
  projects: { p1: project("p1", "shop") },
  // A checkout kept outside the project's folder, as nebula's worktrees are.
  worktrees: { w1: { ...worktree("w1", "p1", "feature"), path: "/wt/shop/feature" } },
};

describe("adding a project from the phone", () => {
  it("a folder that is a project, one of its checkouts, or inside either opens that project", () => {
    for (const path of ["/r/shop", "/r/shop/", "/r/shop/src/lib", "/wt/shop/feature/docs"]) {
      expect(planAdd(world, { exists: true, path, inGitRepo: true })).toEqual({ kind: "known", project: world.projects.p1 });
    }
  });

  it("the browser marks only the folder that is a project or a checkout, not the folders inside it", () => {
    expect(projectAt(world, "/r/shop/", true)?.id).toBe("p1");
    expect(projectAt(world, "/wt/shop/feature", true)?.id).toBe("p1");
    expect(projectAt(world, "/r/shop/src", true)).toBeUndefined();
    expect(projectAt(world, "/r/shop/src")?.id).toBe("p1");
  });

  it("a folder beside a project is not that project", () => {
    expect(planAdd(world, { exists: true, path: "/r/shopfront", inGitRepo: true })).toEqual({ kind: "add" });
  });

  it("a folder outside git asks to git init first, and a missing one asks to create it", () => {
    expect(planAdd(world, { exists: true, path: "/home/me/notes", inGitRepo: false })).toEqual({ kind: "init" });
    expect(planAdd(world, { exists: false, path: "/home/me/new", inGitRepo: false })).toEqual({ kind: "create" });
  });

  it("a new project's name is one folder name", () => {
    expect(nameProblem("  ")).toBe("Give it a name.");
    expect(nameProblem("a/b")).toBe("A name, not a path: no slashes.");
    expect(nameProblem("..")).toBe("A name that doesn't start with a dot.");
    expect(nameProblem(".env")).toBe("A name that doesn't start with a dot.");
    expect(nameProblem(" garden-planner ")).toBeNull();
  });

  it("clones and new projects go in ~/Programming when there is one, else home", () => {
    const home = { path: "/home/me", parent: "/home", folders: ["Documents", "Programming"], repo: false };
    expect(defaultParent(home)).toBe("/home/me/Programming");
    expect(defaultParent({ ...home, folders: ["Documents"] })).toBe("/home/me");
  });

  it("the desktop's Where new projects go comes first when it's set", () => {
    const home = { path: "/home/me", parent: "/home", folders: ["Programming"], repo: false };
    expect(defaultParent(home, "/data/code")).toBe("/data/code");
    expect(defaultParent(home, undefined)).toBe("/home/me/Programming");
  });
});

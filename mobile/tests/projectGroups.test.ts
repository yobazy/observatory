import { describe, expect, it } from "vitest";
import { canonicalRemote, githubSlug, groupProjects, originKey, type Machine, type Origin } from "@/nebula/projectGroups";
import { EMPTY, type World } from "@/nebula/reducer";
import type { Project } from "@shared/nebula/types";

const proj = (id: string, name: string, repo_path: string, sort_order = 0): Project => ({ id, name, repo_path, sort_order });
const world = (...projects: Project[]): World => ({ ...EMPTY, loaded: true, projects: Object.fromEntries(projects.map((p) => [p.id, p])) });
const machine = (hostId: string, name: string, w: World, over: Partial<Machine> = {}): Machine => ({ hostId, name, world: w, online: true, current: false, ...over });

describe("one project in each place it lives", () => {
  it("the same repo by https, ssh and owner/repo on two machines is one project; folders with no remote stay one per machine", () => {
    const pc = machine("pc", "pc", world(proj("a1", "garden", "/home/me/Programming/garden"), proj("a2", "notes", "/home/me/notes", 1)), { current: true });
    const mac = machine("mac", "mac", world(proj("b1", "garden", "/Users/me/garden"), proj("b2", "notes", "/Users/me/notes")));
    const fork = machine("air", "air", world(proj("c1", "Garden", "/Users/me/src/garden")));
    const origins: Record<string, Origin> = {
      [originKey("pc", "a1")]: { url: "https://github.com/Acme/garden.git", slug: null },
      [originKey("pc", "a2")]: { url: null, slug: null },
      [originKey("mac", "b1")]: { url: "git@github.com:acme/garden.git", slug: null },
      [originKey("mac", "b2")]: { url: null, slug: null },
      // No URL this phone can read, but gh knows it as owner/repo.
      [originKey("air", "c1")]: { url: "git@gh-work:acme/garden", slug: "acme/garden" },
    };
    const groups = groupProjects([pc, mac, fork], origins);
    expect(groups.map((g) => ({ key: g.key, name: g.name, detail: g.detail, at: g.locations.map((l) => `${l.hostName}:${l.projectId}:${l.path}`) }))).toEqual([
      {
        key: "github:acme/garden",
        name: "garden",
        detail: "Acme/garden",
        at: ["pc:a1:/home/me/Programming/garden", "mac:b1:/Users/me/garden", "air:c1:/Users/me/src/garden"],
      },
      { key: "local:pc:a2", name: "notes", detail: "/home/me/notes", at: ["pc:a2:/home/me/notes"] },
      { key: "local:mac:b2", name: "notes", detail: "/Users/me/notes", at: ["mac:b2:/Users/me/notes"] },
    ]);
    expect(groups.map((g) => g.source)).toEqual(["https://github.com/Acme/garden.git", null, null]);
  });

  it("a remote that isn't GitHub groups by its URL made canonical, ssh and https the same", () => {
    expect(canonicalRemote("ssh://git@git.example.com:2222/me/tools.git")).toBe("git.example.com/me/tools");
    expect(canonicalRemote("git@git.example.com:me/tools.git")).toBe("git.example.com/me/tools");
    expect(canonicalRemote("https://git.example.com/Me/Tools/")).toBe("git.example.com/me/tools");
    // A path on one machine names nothing on another.
    expect(canonicalRemote("/srv/git/tools.git")).toBeNull();
    expect(canonicalRemote("file:///srv/git/tools.git")).toBeNull();
    expect(githubSlug("https://github.com/acme/garden")).toBe("acme/garden");
    expect(githubSlug("ssh://git@github.com/acme/garden.git")).toBe("acme/garden");
    expect(githubSlug("https://git.example.com/acme/garden")).toBeNull();
    expect(githubSlug("https://github.com/acme/garden/tree/main")).toBeNull();

    const pc = machine("pc", "pc", world(proj("a", "tools", "/p/tools")), { current: true });
    const mac = machine("mac", "mac", world(proj("b", "tools", "/m/tools")), { online: false });
    const groups = groupProjects([pc, mac], {
      [originKey("pc", "a")]: { url: "https://git.example.com/me/tools.git", slug: null },
      [originKey("mac", "b")]: { url: "git@git.example.com:me/tools", slug: null },
    });
    expect(groups).toHaveLength(1);
    expect(groups[0].key).toBe("git:git.example.com/me/tools");
    expect(groups[0].detail).toBe("git.example.com/me/tools");
    expect(groups[0].locations.map((l) => [l.hostId, l.online, l.current])).toEqual([
      ["pc", true, true],
      ["mac", false, false],
    ]);
  });

  it("the current machine's projects come first, in its order and with its location first, then the rest by name", () => {
    const mac = machine("mac", "mac", world(proj("b1", "zebra", "/m/zebra"), proj("b2", "apple", "/m/apple"), proj("b3", "shop", "/m/shop")));
    const pc = machine("pc", "pc", world(proj("a1", "shop", "/p/shop", 2), proj("a2", "web", "/p/web", 1)), { current: true });
    const origins: Record<string, Origin> = {
      [originKey("pc", "a1")]: { url: "git@github.com:me/shop.git", slug: null },
      [originKey("mac", "b3")]: { url: "https://github.com/me/shop", slug: null },
    };
    const groups = groupProjects([mac, pc], origins);
    expect(groups.map((g) => [g.name, g.locations.map((l) => l.hostId).join(" · ")])).toEqual([
      ["web", "pc"],
      ["shop", "pc · mac"],
      ["apple", "mac"],
      ["zebra", "mac"],
    ]);
  });

  it("a project whose origin isn't known yet stands alone until it is", () => {
    const pc = machine("pc", "pc", world(proj("a", "garden", "/p/garden")), { current: true });
    const mac = machine("mac", "mac", world(proj("b", "garden", "/m/garden")));
    const known = { [originKey("pc", "a")]: { url: "https://github.com/acme/garden", slug: null } };
    expect(groupProjects([pc, mac], known).map((g) => g.key)).toEqual(["github:acme/garden", "local:mac:b"]);
    expect(groupProjects([pc, mac], { ...known, [originKey("mac", "b")]: { url: "git@github.com:acme/garden.git", slug: null } }).map((g) => g.key)).toEqual([
      "github:acme/garden",
    ]);
  });
});

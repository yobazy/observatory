import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { canonicalRemote, githubSlug, groupProjects, originKey } from "../src/nebula/projectGroups.ts";
import { EMPTY } from "../src/hub/world.ts";

const proj = (id, name, repo_path, sort_order = 0) => ({ id, name, repo_path, sort_order });

const world = (...projects) => ({ ...EMPTY, loaded: true, projects: Object.fromEntries(projects.map((p) => [p.id, p])) });

const machine = (hostId, name, w, over = {}) => ({ hostId, name, world: w, online: true, ...over });

describe("one project in each place it lives", () => {
  it("the same repo by https, ssh and owner/repo on two machines is one project; folders with no remote stay one per machine", () => {
    const pc = machine("pc", "pc", world(proj("a1", "garden", "/home/me/Programming/garden"), proj("a2", "notes", "/home/me/notes", 1)));
    const mac = machine("mac", "mac", world(proj("b1", "garden", "/Users/me/garden"), proj("b2", "notes", "/Users/me/notes")));
    const fork = machine("air", "air", world(proj("c1", "Garden", "/Users/me/src/garden")));
    const origins = {
      [originKey("pc", "a1")]: { url: "https://github.com/Acme/garden.git", slug: null },
      [originKey("pc", "a2")]: { url: null, slug: null },
      [originKey("mac", "b1")]: { url: "git@github.com:acme/garden.git", slug: null },
      [originKey("mac", "b2")]: { url: null, slug: null },
      // No URL this phone can read, but gh knows it as owner/repo.
      [originKey("air", "c1")]: { url: "git@gh-work:acme/garden", slug: "acme/garden" },
    };
    const groups = groupProjects([pc, mac, fork], origins);
    assert.deepEqual(groups.map((g) => ({ key: g.key, name: g.name, detail: g.detail, at: g.locations.map((l) => `${l.hostName}:${l.projectId}:${l.path}`) })), [
      {
        key: "github:acme/garden",
        name: "garden",
        detail: "Acme/garden",
        at: ["pc:a1:/home/me/Programming/garden", "mac:b1:/Users/me/garden", "air:c1:/Users/me/src/garden"],
      },
      { key: "local:pc:a2", name: "notes", detail: "/home/me/notes", at: ["pc:a2:/home/me/notes"] },
      { key: "local:mac:b2", name: "notes", detail: "/Users/me/notes", at: ["mac:b2:/Users/me/notes"] },
    ]);
    assert.deepEqual(groups.map((g) => g.source), ["https://github.com/Acme/garden.git", null, null]);
  });

  it("a remote that isn't GitHub groups by its URL made canonical, ssh and https the same", () => {
    assert.equal(canonicalRemote("ssh://git@git.example.com:2222/me/tools.git"), "git.example.com/me/tools");
    assert.equal(canonicalRemote("git@git.example.com:me/tools.git"), "git.example.com/me/tools");
    assert.equal(canonicalRemote("https://git.example.com/Me/Tools/"), "git.example.com/me/tools");
    // A path on one machine names nothing on another.
    assert.equal(canonicalRemote("/srv/git/tools.git"), null);
    assert.equal(canonicalRemote("file:///srv/git/tools.git"), null);
    assert.equal(githubSlug("https://github.com/acme/garden"), "acme/garden");
    assert.equal(githubSlug("ssh://git@github.com/acme/garden.git"), "acme/garden");
    assert.equal(githubSlug("https://git.example.com/acme/garden"), null);
    assert.equal(githubSlug("https://github.com/acme/garden/tree/main"), null);
    const pc = machine("pc", "pc", world(proj("a", "tools", "/p/tools")));
    const mac = machine("mac", "mac", world(proj("b", "tools", "/m/tools")), { online: false });
    const groups = groupProjects([pc, mac], {
      [originKey("pc", "a")]: { url: "https://git.example.com/me/tools.git", slug: null },
      [originKey("mac", "b")]: { url: "git@git.example.com:me/tools", slug: null },
    });
    assert.equal(groups.length, 1);
    assert.equal(groups[0].key, "git:git.example.com/me/tools");
    assert.equal(groups[0].detail, "git.example.com/me/tools");
    assert.deepEqual(groups[0].locations.map((l) => [l.hostId, l.online]), [
      ["pc", true],
      ["mac", false],
    ]);
  });

  it("by priority, then the first machine's order, then the next machine's, with the locations in the machines' order", () => {
    const pc = machine("pc", "pc", world(proj("a1", "shop", "/p/shop", 2), proj("a2", "web", "/p/web", 1)));
    const mac = machine("mac", "mac", world(proj("b1", "zebra", "/m/zebra", 0), proj("b2", "apple", "/m/apple", 0), proj("b3", "shop", "/m/shop", 5)));
    const origins = {
      [originKey("pc", "a1")]: { url: "git@github.com:me/shop.git", slug: null },
      [originKey("mac", "b3")]: { url: "https://github.com/me/shop", slug: null },
    };
    const groups = groupProjects([pc, mac], origins);
    assert.deepEqual(groups.map((g) => [g.name, g.locations.map((l) => l.hostId).join(" · ")]), [
      ["web", "pc"],
      ["shop", "pc · mac"],
      ["apple", "mac"],
      ["zebra", "mac"],
    ]);
    // The other way round, the mac's order leads; a priority on either machine lifts it.
    const urgent = machine("mac", "mac", mac.world, { projectPriorities: { "/m/zebra": "low", "/m/shop": "urgent" } });
    assert.deepEqual(groupProjects([urgent, pc], origins).map((g) => [g.name, g.locations.map((l) => l.hostId).join(" · ")]), [
      ["shop", "mac · pc"],
      ["apple", "mac"],
      ["web", "pc"],
      ["zebra", "mac"],
    ]);
  });

  it("a project whose origin isn't known yet stands alone until it is", () => {
    const pc = machine("pc", "pc", world(proj("a", "garden", "/p/garden")));
    const mac = machine("mac", "mac", world(proj("b", "garden", "/m/garden")));
    const known = { [originKey("pc", "a")]: { url: "https://github.com/acme/garden", slug: null } };
    assert.deepEqual(groupProjects([pc, mac], known).map((g) => g.key), ["github:acme/garden", "local:mac:b"]);
    assert.deepEqual(groupProjects([pc, mac], { ...known, [originKey("mac", "b")]: { url: "git@github.com:acme/garden.git", slug: null } }).map((g) => g.key), [
      "github:acme/garden",
    ]);
  });
});

import { describe, expect, it, vi } from "vitest";
import { EMPTY } from "@shared/hub/world";
import { findPlace, plainGo, type Place } from "@shared/nebula/appDrive";
import { groupProjects, originKey } from "@shared/nebula/projectGroups";
import type { Agent } from "@shared/nebula/types";
import { placeHref, placesWorld } from "@/nebula/appPlaces";
import { agent, project, worktree } from "./fixtures";

vi.mock("expo-router", () => ({ useLocalSearchParams: () => ({}) }));

const machine = (hostId: string, projects: [string, string][], agents: Agent[]) => ({
  hostId,
  name: hostId,
  online: true,
  world: {
    ...EMPTY,
    loaded: true,
    projects: Object.fromEntries(projects.map(([id, name]) => [id, project(id, name)])),
    worktrees: Object.fromEntries(projects.map(([id]) => [`w${id}`, worktree(`w${id}`, id)])),
    agents: Object.fromEntries(agents.map((a) => [a.id, a])),
  },
});
const pc = machine("pc", [["g", "garden"], ["s", "storefront"]], [agent("fix", "ws", { name: "Login fix" }), agent("gone", "ws", { name: "Wedding draft", archived: true })]);
const mac = machine("mac", [["g", "garden"]], [agent("wed", "wg", { name: "Wedding RSVP form" })]);
const machines = [pc, mac];
const origins = { [originKey("pc", "g")]: { url: null, slug: "me/garden" }, [originKey("mac", "g")]: { url: null, slug: "me/garden" } };
const world = placesWorld(machines, groupProjects(machines, origins), new Set(["mac/wed"]), null);
const href = (p: Place | null) => p && placeHref(p, machines);

describe("the places the iPhone app can go to", () => {
  it("opens a thread on its own machine, an archived one left out", () => {
    expect(href(plainGo("open the wedding thread", world))).toEqual({ href: { pathname: "/h/[host]/thread/[id]", params: { host: "mac", id: "wed" } }, tab: false });
    expect(world.threads.find((t) => t.id === "wed")?.needsYou).toBe(true);
  });
  it("has a project on two machines once, as its channel", () => {
    const { fits } = findPlace("project", "garden", world);
    expect(fits).toHaveLength(1);
    expect(href(fits[0])?.href).toMatchObject({ pathname: "/channel" });
  });
  it("shows what's waiting on Decisions", () => {
    expect(href(plainGo("show me what's waiting", world))).toEqual({ href: "/decisions", tab: true });
  });
  it("opens the nearest page for a setting, and none for one only the Mac has", () => {
    expect(href(findPlace("setting", "notifications", world).fits[0])).toEqual({ href: "/notifications", tab: false });
    expect(href(findPlace("setting", "", world).fits[0])).toEqual({ href: "/settings", tab: true });
    expect(href(findPlace("setting", "leads", world).fits[0])).toBeNull();
  });
});

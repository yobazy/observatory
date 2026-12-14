// A chat's colours (S105), as the desktop's Read view has them (S101): your
// messages in a deep, dark tint of the project's colour, so each project
// feels like its own room, and the replies on a raised neutral grey. The
// project's colour is the one picked for it on any machine it's on, else its
// name's hue, as its icon has it (ProjectMark). A chat with no project (the
// assistant's, the top lead's) keeps the colour your messages had before.
import { colorOf, hueOf } from "@shared/nebula/projectIcons";
import { mix } from "./colors";
import { C } from "@/theme";

/** Your bubble's colour where there's no project to take one from. */
export const MINE_PLAIN = mix(C.running, C.raised, 0.18);

/** A hue, saturation and lightness (0 to 360, 0 to 1, 0 to 1) as #rrggbb. */
export function hslHex(h: number, s: number, l: number): string {
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
  return `#${[f(0), f(8), f(4)].map((x) => Math.round(x * 255).toString(16).padStart(2, "0")).join("")}`;
}

/** Your bubble in a project of `hue`: its colour, mid and rich, a third of
 *  the way into the night behind it. Deep enough that ivory reads on it at
 *  any hue. Null (no project) keeps the plain colour. */
export function mineTint(hue: number | null): string {
  return hue === null ? MINE_PLAIN : mix(hslHex(hue, 0.8, 0.36), C.night, 0.32);
}

/** Where a project lives, as far as its colour goes: its folder on a machine
 *  and that machine's desktop colours, by folder. */
export interface HuePlace {
  repo: string;
  colors?: Record<string, string>;
}

/** A project's hue: the colour picked for it on the first machine that has
 *  one, else its name's. */
export function projectHue(name: string, places: HuePlace[]): number {
  for (const p of places) {
    const h = colorOf({ repo_path: p.repo }, p.colors);
    if (h !== null) return h;
  }
  return hueOf(name);
}

/** A project's place on a machine, as `groupProjects` lists them. */
interface Located {
  hostId: string;
  projectId: string;
  path: string;
}

/** What a machine's live state says of its projects and their colours. */
interface Known {
  world: { projects: Record<string, { name: string; repo_path: string }> };
  prefs?: { projectColors?: Record<string, string> };
}

/** The hue of the project `projectId` on `hostId`, across every machine it's
 *  on (its group), else from that machine alone. Null when there's no
 *  project (the assistant's chat, the top lead's) or it isn't known yet. */
export function hueIn(groups: { name: string; locations: Located[] }[], live: Record<string, Known | undefined>, hostId: string, projectId: string | null | undefined): number | null {
  if (!projectId) return null;
  const group = groups.find((g) => g.locations.some((l) => l.hostId === hostId && l.projectId === projectId));
  if (group) return projectHue(group.name, group.locations.map((l) => ({ repo: l.path, colors: live[l.hostId]?.prefs?.projectColors })));
  const own = live[hostId]?.world.projects[projectId];
  return own ? projectHue(own.name, [{ repo: own.repo_path, colors: live[hostId]?.prefs?.projectColors }]) : null;
}

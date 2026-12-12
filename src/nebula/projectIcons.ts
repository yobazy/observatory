// Project icons, the pure part (moved out of icons.ts in S75 so the phone
// shares it): the icon picked for a project (the desktop's prefs, by repo
// path: an emoji, or an image as a data URL), else the repo's own logo,
// else a monogram in the project's colour. On the phone a project may live
// on two machines, each with its own desktop prefs: `groupIcon` prefers the
// machine with a pick. Pure, so its tests run under Node.
import type { Project } from "./types";

export type ProjectIconChoice = { kind: "emoji"; value: string } | { kind: "image"; value: string };

export type ShownIcon = ProjectIconChoice | { kind: "monogram"; value: string; hue: number };

/** The colors a project can be coded with, as hues: CSS turns each into a
 *  shade that reads on the dark surfaces and a deeper one on light. */
export const PROJECT_COLORS: { name: string; hue: number }[] = [
  { name: "red", hue: 2 },
  { name: "orange", hue: 26 },
  { name: "yellow", hue: 45 },
  { name: "green", hue: 142 },
  { name: "teal", hue: 176 },
  { name: "blue", hue: 214 },
  { name: "purple", hue: 266 },
  { name: "pink", hue: 326 },
];

/** A project's color as a hue, or null when it has none. */
export function colorOf(project: Pick<Project, "repo_path">, colors: Record<string, string> | undefined): number | null {
  const name = colors?.[project.repo_path];
  return PROJECT_COLORS.find((c) => c.name === name)?.hue ?? null;
}

/** A steady hue per project name, so each monogram keeps its color. */
export function hueOf(name: string): number {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % 360;
}

/** The letter a monogram shows: the name's first letter or digit. */
export const monogramOf = (name: string) => [...name.replace(/^[^\p{L}\p{N}]+/u, "")][0]?.toUpperCase() ?? "?";

export function iconFor(
  project: Pick<Project, "name" | "repo_path">,
  picked: Record<string, ProjectIconChoice> | undefined,
  logos: Record<string, string | null>,
  colors?: Record<string, string>,
): ShownIcon {
  const choice = picked?.[project.repo_path];
  if (choice) return choice;
  const logo = logos[project.repo_path];
  if (logo) return { kind: "image", value: logo };
  // A coded project's letter wears its color.
  return { kind: "monogram", value: monogramOf(project.name), hue: colorOf(project, colors) ?? hueOf(project.name) };
}

/** Where a project lives on one machine, and what that machine knows of its icon. */
export interface IconPlace {
  /** The project's folder there (the prefs are keyed by it). */
  repo: string;
  /** That machine's desktop prefs. */
  picked?: Record<string, ProjectIconChoice>;
  colors?: Record<string, string>;
  /** The repo's own logo there: a data URL, null for none, absent while unknown. */
  logo?: string | null;
}

/** A project's icon across the machines it's on, in their order: a pick on
 *  any of them (the first machine with one), else the repo's logo from any,
 *  else a monogram in a colour picked on any, else its name's. `canShow`
 *  passes over images this screen can't draw (an SVG on the phone). */
export function groupIcon(name: string, places: IconPlace[], canShow: (url: string) => boolean = () => true): ShownIcon {
  for (const p of places) {
    const choice = p.picked?.[p.repo];
    if (choice && (choice.kind === "emoji" || canShow(choice.value))) return choice;
  }
  for (const p of places) if (p.logo && canShow(p.logo)) return { kind: "image", value: p.logo };
  const hue = places.map((p) => colorOf({ repo_path: p.repo }, p.colors)).find((h) => h !== null);
  return { kind: "monogram", value: monogramOf(name), hue: hue ?? hueOf(name) };
}

// Which project or machine a list shows (calm-down round 1): a menu in the
// header with their counts, holding what the row of chips held on Tasks. Its
// symbol fills in while it's narrowed, and the list says to what.
import type { Facet, Filter } from "@/nebula/decisionView";
import type { Tool } from "./tools";

/** What it's narrowed to, in words; empty for everything. */
export const whereWords = (machines: Facet[], projects: Facet[], live: Filter): string =>
  [live.hostId ? machines.find((m) => m.key === live.hostId)?.label : null, live.project ? projects.find((p) => p.key === live.project)?.label : null].filter(Boolean).join(" · ");

export function whereTool(machines: Facet[], projects: Facet[], live: Filter, onPick: (kind: "project" | "machine", key: string | null) => void): Tool | null {
  if (!machines.length && !projects.length) return null;
  const words = whereWords(machines, projects, live);
  return {
    id: "where",
    symbol: words ? "line.3.horizontal.decrease.circle.fill" : "line.3.horizontal.decrease",
    glyph: "filter",
    label: `Showing ${words || "every project and machine"}. Change`,
    on: !!words,
    menu: [
      [{ label: "Everywhere", on: !words, onPress: () => onPick("project", null) }],
      machines.map((m) => ({ label: m.label, detail: String(m.count), symbol: "desktopcomputer", on: live.hostId === m.key, onPress: () => onPick("machine", m.key) })),
      projects.map((p) => ({ label: p.label, detail: String(p.count), symbol: "folder", on: live.project === p.key, onPress: () => onPick("project", p.key) })),
    ],
  };
}

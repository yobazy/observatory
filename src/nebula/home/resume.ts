// Home's Resume: the last thing of a project's you looked at (a mockup, a
// page, a doc, a video), and the thread it came from. What an agent opened
// by itself isn't yours, and a source file isn't much to come back to.
import { baseName, onReviewed, type PreviewFile } from "../preview";
import { projectAgents, sortedProjects, type State } from "../store";
import { lastPromptedAt } from "../threadOrder";
import type { Agent } from "../types";
import { Kept } from "./kept";

export interface Reviewed {
  path: string;
  /** The thread it's from. */
  agent: string;
  at: number;
}

const MAX = 60;
const read = (raw: string | null): Reviewed[] => {
  try {
    const got: unknown = JSON.parse(raw ?? "[]");
    return Array.isArray(got) ? got.filter((r): r is Reviewed => typeof r?.path === "string" && typeof r.agent === "string" && typeof r.at === "number") : [];
  } catch {
    return [];
  }
};
export const reviewed = new Kept<Reviewed[]>("observatory.home.reviewed", read);

const WORTH: PreviewFile["kind"][] = ["html", "markdown", "image", "video", "pdf"];
export function noteReviewed(path: string, agent: string | null | undefined) {
  if (agent) reviewed.set((s) => [{ path, agent, at: Date.now() }, ...s.filter((r) => r.path !== path || r.agent !== agent)].slice(0, MAX));
}
onReviewed((f) => WORTH.includes(f.kind) && noteReviewed(f.path, f.from));

export interface ResumeProject {
  id: string;
  name: string;
  at: number;
  /** The thread to go back to, and what you last looked at of it. */
  agent: Agent;
  artifact: Reviewed | null;
}

/** Each project with something to pick up, the one you were on last first. */
export function resumable(s: State, seen: readonly Reviewed[]): ResumeProject[] {
  return sortedProjects(s)
    .flatMap((p) => {
      const agents = projectAgents(s, p.id);
      if (!agents.length) return [];
      const last = [...agents].sort((a, b) => lastPromptedAt(b) - lastPromptedAt(a))[0];
      const artifact = seen.find((r) => agents.some((a) => a.id === r.agent)) ?? null;
      const agent = agents.find((a) => a.id === artifact?.agent) ?? last;
      return [{ id: p.id, name: p.name, agent, artifact, at: Math.max(artifact?.at ?? 0, lastPromptedAt(last)) }];
    })
    .sort((a, b) => b.at - a.at);
}

/** "switcher-preview.html" is "switcher preview". */
export const artifactName = (path: string) => baseName(path).replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").trim() || baseName(path);
export const openLabel = (path: string) => (/\bpreview\b/.test(artifactName(path)) ? `Open ${artifactName(path)}` : `Open ${artifactName(path)} preview`);

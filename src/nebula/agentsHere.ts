// Whether the agent a task is about to start on is installed on this
// machine (agents_installed.rs), and what to do when it isn't: use one that
// is, put it on the PATH, or install it. Pure, so its tests run under plain
// Node; the asking is agentsHereNow.ts.
import { HARNESSES, KIND_LABEL, settingsStem } from "./harnesses.ts";
import type { AgentKind } from "./types";

export interface AgentsInstalled {
  /** By nebula's ids, as in its settings: "claude", "opencode". */
  found: string[];
  /** In `~/.local/bin`, which isn't on the PATH. */
  offPath: string[];
  /** The file to add that folder to the PATH in; null when it's on it. */
  profile: string | null;
}

/** An agent with a one-line installer that needs nothing else on the Mac. */
export type Installable = "claude" | "codex";

/** The lines are the ones their own setup pages give. */
const INSTALL: Record<Installable, { command: string; help: string }> = {
  claude: { command: "curl -fsSL https://claude.ai/install.sh | bash", help: "https://code.claude.com/docs/en/setup" },
  codex: { command: "curl -fsSL https://chatgpt.com/codex/install.sh | sh", help: "https://github.com/openai/codex" },
};

export type Missing =
  /** Others are installed: any of them will do. */
  | { is: "other"; others: AgentKind[] }
  /** It's installed where nothing finds it: the line that puts that right. */
  | { is: "path"; command: string | null; others: AgentKind[] }
  /** Nothing is installed: the agent to offer first. */
  | { is: "none"; first: Installable };

/** The agent's name in a sentence: the CLI's, for Claude. */
export const agentName = (kind: AgentKind) => (kind === "claude" ? "Claude Code" : KIND_LABEL[kind]);

const pathLine = (profile: string) => `echo 'export PATH="$HOME/.local/bin:$PATH"' >> ${profile}`;

/** Why a task can't start on `kind` here; null when it can, or when that
 *  isn't known (the start is then tried, as ever). */
export function missingAgent(here: AgentsInstalled | null, kind: AgentKind): Missing | null {
  if (!here || !HARNESSES.includes(kind) || here.found.includes(settingsStem(kind))) return null;
  const others = HARNESSES.filter((k) => here.found.includes(settingsStem(k)));
  if (here.offPath.includes(settingsStem(kind))) return { is: "path", command: here.profile && pathLine(here.profile), others };
  if (others.length) return { is: "other", others };
  return { is: "none", first: kind === "codex" ? "codex" : "claude" };
}

/** What to paste into Terminal to install it. Claude Code's installer leaves
 *  the PATH to you, so that's part of the line where it's needed. */
export function installStep(which: Installable, here: AgentsInstalled): { command: string; help: string } {
  const { command, help } = INSTALL[which];
  return { command: which === "claude" && here.profile ? `${command} && ${pathLine(here.profile)}` : command, help };
}

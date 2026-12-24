// A project's lead by name, wherever you type: "ask the storefront lead for a
// status" is for that lead, not a task to start. Pure, for its tests.

/** A lead that runs, by the project it's listed under. */
export interface NamedLead {
  /** Its project, as the box's projects have it. */
  id: string;
  name: string;
  /** Its thread (the phone's is `hostId/agentId`). */
  agentId: string;
}

/** "The storefront lead designer", "lead times": not who minds the project. */
const LEAD = "lead(?!\\s+(?:gen|generation|magnets?|forms?|capture|lists?|times?|pages?|emails?|designer|developer|engineer)\\b)(?![\\w-])";
const ASKS = "^(?:(?:please|hey|ok|okay|and|also|(?:can|could|will|would)\\s+you)[\\s,]+)*(?:ask|tell|text|message|check\\s+with)\\s+(?:the\\s+|my\\s+)?";

/** A project's name as it may be typed or dictated: "link-app", "link app". */
export const spoken = (name: string) =>
  name
    .split(/[\s_-]+/)
    .filter(Boolean)
    .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("[\\s_-]*");

const OPENS = "^(?:please\\s+)?(?:open|show(?:\\s+me)?|go\\s+to|switch\\s+to)\\s+(?:the\\s+|my\\s+)?";

/** The project whose lead `text` is for, and whether it's only to open its
 *  chat; null when it's for nobody by that name. */
export function leadNamed<T extends { name: string }>(text: string, projects: readonly T[]): { project: T; open: boolean } | null {
  const t = text.trim();
  for (const project of [...projects].filter((p) => spoken(p.name)).sort((a, b) => b.name.length - a.name.length)) {
    const its = `${spoken(project.name)}(?:['’]s)?\\s+(?:project\\s+)?${LEAD}`;
    if (new RegExp(`${ASKS}${its}`, "i").test(t)) return { project, open: false };
    if (new RegExp(`${OPENS}${its}(?:['’]s)?(?:\\s+(?:chat|thread|page))?\\s*[.!]?$`, "i").test(t)) return { project, open: true };
  }
  return null;
}

export const noLead = (name: string) => `${name} has no lead running. Pick the project to start this as a task`;

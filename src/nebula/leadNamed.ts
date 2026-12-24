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

/** The project whose lead `text` is for; null when it's for nobody by that name. */
export function leadNamed<T extends { name: string }>(text: string, projects: readonly T[]): T | null {
  const t = text.trim();
  return (
    [...projects]
      .filter((p) => spoken(p.name))
      .sort((a, b) => b.name.length - a.name.length)
      .find((p) => new RegExp(`${ASKS}${spoken(p.name)}(?:['’]s)?\\s+(?:project\\s+)?${LEAD}`, "i").test(t)) ?? null
  );
}

export const noLead = (name: string) => `${name} has no lead running. Pick the project to start this as a task`;

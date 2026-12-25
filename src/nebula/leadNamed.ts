// A project's lead by name, wherever you type: "ask the storefront lead for a
// status" is for that lead, not a task to start. Pure, for its tests.

/** A lead that runs, by the project it's listed under. */
export interface NamedLead {
  /** Its project, as the box's projects have it. */
  id: string;
  name: string;
  /** Its thread (the phone's is `hostId/agentId`). */
  agentId: string;
  /** The machine it runs on, when that can't be reached now. */
  away?: string;
}

const START = "^(?:(?:please|hey|hi|ok|okay|so|and|also|now|(?:can|could|will|would)\\s+you)[\\s,]+)*";
const ASKS = `${START}(?:ask|tell|text|message|check\\s+with)\\s+(?:the\\s+|my\\s+)?`;
const LETS = `${START}let\\s+(?:the\\s+|my\\s+)?`;
/** What can come after it when it's who minds the project. Anything else may
 *  be a thing of the project's: "the storefront lead table", "lead times". */
const THEN =
  "(?=\\s*(?:$|[,:;.!?])|\\s+(?:for|to|about|on|with|that|this|it|what|how|when|where|who|why|which|if|whether|i|we|you|your|my|our|the|there|please|not|no|yes|don['’]?t|again)(?:['’]\\w+)?(?![\\w-]))";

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
    const its = `${spoken(project.name)}(?:['’]s)?\\s+(?:project\\s+)?lead`;
    if (new RegExp(`${ASKS}${its}${THEN}`, "i").test(t) || new RegExp(`${LETS}${its}\\s+know\\b`, "i").test(t)) return { project, open: false };
    if (new RegExp(`${OPENS}${its}(?:['’]s)?(?:\\s+(?:chat|thread|page))?\\s*[.!]?$`, "i").test(t)) return { project, open: true };
  }
  return null;
}

export const noLead = (name: string) => `${name} has no lead running. Pick the project to start this as a task`;
export const leadAway = (l: NamedLead) => `${l.name}'s lead is on ${l.away}, which can't be reached`;

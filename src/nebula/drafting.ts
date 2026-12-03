// Drafting a commit message, or a PR's title and body, from the diff, with
// your own agent CLI run headless and read-only (drafting.rs). This is the
// pure part: the prompts, the caps that keep a large diff within reach (each
// file gets a fair share, cut at a line, and a long file list is summed up),
// and reading the CLI's reply back. The draft lands in an editable field;
// nothing is committed or opened without you. Kept free of the app so its
// tests run under plain Node.
//
// Adapted from Orca (MIT, Copyright (c) 2026 Lovecast Inc.):
// src/main/text-generation/, src/shared/source-control/ai/generation/

export interface DraftContext {
  branch: string;
  base?: string | null;
  staged: boolean;
  files: string;
  patch: string;
  patch_too_large: boolean;
  commits: string;
  template?: string | null;
}

/** Characters of patch sent at most, shared fairly across files. */
export const PATCH_BUDGET = 60_000;
/** Characters of file list and commit list sent at most. */
export const FILES_BUDGET = 6_000;
export const COMMITS_BUDGET = 8_000;

const truncMark = (n: number) => `\n...(diff truncated, ${n} characters omitted)\n`;

/** `text` cut to at most `max` characters at a line end. */
function cutAtLine(text: string, max: number): string {
  if (text.length <= max) return text;
  const at = text.lastIndexOf("\n", max);
  return text.slice(0, at > 0 ? at : max);
}

/** The patch within `budget` characters: whole when it fits; otherwise
 *  every file keeps a fair share (a small file whole, its unused share
 *  going to the rest), each cut at a line with a note of what was left out. */
export function capPatch(patch: string, budget = PATCH_BUDGET): string {
  if (patch.length <= budget) return patch;
  const files = patch.split(/(?=^diff --git )/m);
  const share = new Map<number, number>();
  let left = budget;
  let open = files.map((f, i) => ({ i, len: f.length })).sort((a, b) => a.len - b.len);
  while (open.length) {
    const fair = Math.floor(left / open.length);
    const fits = open.filter((f) => f.len <= fair);
    if (!fits.length) {
      for (const f of open) share.set(f.i, fair);
      break;
    }
    for (const f of fits) {
      share.set(f.i, f.len);
      left -= f.len;
    }
    open = open.filter((f) => f.len > fair);
  }
  const out = files
    .map((f, i) => {
      const room = share.get(i) ?? 0;
      if (f.length <= room) return f;
      const kept = cutAtLine(f, Math.max(0, room - 60));
      return kept + truncMark(f.length - kept.length);
    })
    .join("");
  // So many files that their notes alone pass the budget: cut the lot.
  if (out.length <= budget) return out;
  const kept = cutAtLine(out, Math.max(0, budget - 60));
  return kept + truncMark(patch.length - kept.length);
}

/** A list (files, commits) within `budget`: its first lines, then how many
 *  more there are. */
export function capList(text: string, budget: number, what = "files"): string {
  const t = text.trim();
  if (t.length <= budget) return t;
  const kept = cutAtLine(t, budget);
  const more = t.split("\n").length - kept.split("\n").length;
  return `${kept}\n…and ${more} more ${what}`;
}

const PLAIN =
  "Write in plain words, the way a person would. Don't use em dashes. Don't add a preamble, quotes, code fences or git trailers.";

function patchSection(c: DraftContext, label: string): string {
  if (c.patch_too_large || !c.patch.trim())
    return `${label}:\n(too large to include: work from the file list above, and read files from the checkout if you need to)`;
  return `${label}:\n${capPatch(c.patch)}`;
}

/** The prompt for a commit message. */
export function buildCommitPrompt(c: DraftContext): string {
  const which = c.staged ? "the staged changes" : "all the uncommitted changes";
  return [
    `Write a git commit message for ${which} below. Reply with the message only.`,
    "Rules:",
    "- First line: what the change does, in plain words, at most 72 characters, no trailing period.",
    "- Then, if it helps, a blank line and a few short lines on why.",
    `- Use only these changes. ${PLAIN}`,
    "",
    `Branch: ${c.branch || "(detached)"}`,
    "",
    `Files:\n${capList(c.files, FILES_BUDGET)}`,
    "",
    patchSection(c, "Patch"),
  ].join("\n");
}

/** The prompt for a PR's title and body. */
export function buildPrPrompt(c: DraftContext): string {
  const template = c.template?.trim();
  return [
    "Write the title and description of a pull request for the branch below. Reply with JSON only, in this shape:",
    '{"title": "short title", "body": "markdown description"}',
    "Rules:",
    "- The title says what the change does, in plain words, with no trailing period.",
    "- The body says what changed and why, then how to check it, in short paragraphs or lists.",
    template
      ? "- Fill in the repository's pull request template below: keep every heading and checklist, and leave an item you can't answer as TODO."
      : "- Keep it short; no sections for things the change doesn't touch.",
    `- Use the commits and the diff as the source of truth. ${PLAIN}`,
    "",
    `Branch: ${c.branch} into ${c.base ?? "main"}`,
    ...(template ? ["", `Template:\n${template}`] : []),
    "",
    `Commits:\n${capList(c.commits, COMMITS_BUDGET, "commits") || "(none)"}`,
    "",
    `Files:\n${capList(c.files, FILES_BUDGET)}`,
    "",
    patchSection(c, "Diff"),
  ].join("\n");
}

/** No em dashes in what we put in front of you. */
export function noDashes(s: string): string {
  return s.replace(/\s*—\s*/g, ", ").replace(/ – /g, ", ");
}

/** A reply without what CLIs wrap around it: thinking blocks, one code
 *  fence around the whole, a leading "Here's…:" line. */
function unwrap(text: string): string {
  let t = text.replace(/\r\n?/g, "\n").trim();
  t = t.replace(/^<think>[\s\S]*?<\/think>\s*/i, "");
  const fence = t.match(/^```[\w-]*\n([\s\S]*?)\n```$/);
  if (fence) t = fence[1].trim();
  const lines = t.split("\n");
  if (lines.length > 1 && /^(here('|’)s|here is|sure\b|commit message:?$)/i.test(lines[0]) && /:\s*$/.test(lines[0]))
    t = lines.slice(1).join("\n").trim();
  return t;
}

/** The CLI's reply as a commit message: a subject line without a trailing
 *  period or list marker, a blank line, then any body. Null when empty. */
export function parseCommit(text: string): string | null {
  const t = unwrap(text);
  if (!t) return null;
  const [first, ...rest] = t.split("\n");
  const subject = noDashes(first.replace(/^\s*(?:[-*•]\s+|#+\s+)/, "").replace(/^["'`]|["'`]$/g, "").replace(/\.+$/, "").trim());
  if (!subject) return null;
  const body = noDashes(rest.join("\n").trim());
  return body ? `${subject}\n\n${body}` : subject;
}

/** The CLI's reply as a PR's title and body: the JSON it was asked for, or
 *  failing that its first line as the title and the rest as the body. */
export function parsePr(text: string): { title: string; body: string } | null {
  const t = unwrap(text);
  const from = t.indexOf("{");
  const to = t.lastIndexOf("}");
  if (from >= 0 && to > from) {
    try {
      const v = JSON.parse(t.slice(from, to + 1)) as { title?: unknown; body?: unknown };
      const title = typeof v.title === "string" ? v.title.trim().replace(/\.+$/, "") : "";
      if (title) return { title: noDashes(title), body: noDashes(typeof v.body === "string" ? v.body.trim() : "") };
    } catch {
      // Not JSON after all: read it as text below.
    }
  }
  const [first, ...rest] = t.split("\n");
  const title = first?.replace(/^#+\s*/, "").replace(/^title:\s*/i, "").replace(/\.+$/, "").trim();
  if (!title || title.startsWith("{")) return null;
  return { title: noDashes(title), body: noDashes(rest.join("\n").trim()) };
}

/** What Commit & push sends when you've drafted the message. */
export function commitWith(prompt: string, message: string): string {
  return `${prompt}\n\nUse this commit message, as written:\n\n${message.trim()}`;
}

// The next steps a reply offers as buttons, and what may stand behind each.
// The reply is untrusted text: it names one of these actions and what it's
// about, and that's looked up in what the app knows. A file has to be in the
// thread's own checkout, a pull request has to be its branch's own, a task
// only fills in New task, and a project only Add a project. Pure, so each
// refusal has a test.
import { cloneSource, nameProblem } from "./addSource.ts";
import { oneLine, seen } from "./blockText.ts";
import type { PullRequest } from "./prFold.ts";
import type { PrState } from "./prs.ts";
import { mergeStep } from "./prReview.ts";

export type Act = { act: "preview"; path: string } | { act: "task"; text: string } | { act: "merge"; number: number } | { act: "project"; name: string; url: string | null };
export interface Do {
  kind: "do";
  acts: Act[];
}

const MOST = 4;
/** A paragraph: it's all shown beside its button, and again in New task. */
const LONGEST_TASK = 800;

/** A repository on a git host, in plain characters: never a file, a folder,
 *  a port or a name to sign in with. */
const REPO = /^(?:https:\/\/[a-z0-9][a-z0-9.-]*\/|git@[a-z0-9][a-z0-9.-]*:)?\w[\w.-]*(?:\/\w[\w.-]*)+$/i;
/** A folder's name that reads as one: it starts with a letter or a digit. */
const FOLDER = /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,59}$/u;

/** A new project: a name to make it under, or a repository to clone. */
function readProject(said: string): Act | null {
  if (REPO.test(said)) {
    const from = cloneSource(said);
    return "url" in from ? { act: "project", name: from.name, url: from.url } : null;
  }
  return FOLDER.test(said) && !nameProblem(said) ? { act: "project", name: said, url: null } : null;
}

function readAct(line: string): Act | null {
  const m = /^(?:[-*] )?(Preview|Task|Merge|Project): (\S.*)$/.exec(line.trim());
  if (!m) return null;
  const said = m[1] === "Task" || m[1] === "Project" ? oneLine(m[2]) : m[2];
  if (m[1] === "Project") return readProject(said);
  if (m[1] === "Merge") return /^#[1-9]\d{0,8}$/.test(said) ? { act: "merge", number: Number(said.slice(1)) } : null;
  if (m[1] === "Preview") {
    const path = said.replace(/^`([^`]+)`$/, "$1");
    // A file on disk: never an address, a folder, or a way up out of one.
    return /^[a-z][a-z0-9+.-]*:|^\/\/|[\\?#`]|\/$/i.test(path) || path.split("/").some((s) => s === ".." || s === ".") ? null : { act: "preview", path };
  }
  // An agent takes "/x" for a command, "!x" for a shell's and "#x" as a note to keep.
  return said.length > LONGEST_TASK || /^[^\p{L}\p{N}"“'(]/u.test(said) ? null : { act: "task", text: said };
}

/** The block, or null (it stays text) when any line isn't an action it knows. */
export function readDo(lines: string[]): Do | null {
  const acts = lines.map(readAct);
  if (!acts.length || acts.length > MOST || acts.some((a) => !a)) return null;
  return new Set(acts.map((a) => JSON.stringify(a))).size < acts.length ? null : { kind: "do", acts: acts as Act[] };
}

/** Where a named file would be: in the checkout, unless it says a whole path. */
export const wanted = (path: string, root: string): string => (/^[/~]/.test(path) ? path : `${root}/${path}`);

/** Whether `real`, a file's path with its links followed, is in `root`. */
export const inside = (real: string | null, root: string): real is string => !!real && root.length > 1 && root.startsWith("/") && real.startsWith(`${root.replace(/\/+$/, "")}/`);

/** What pressing Merge would do, all of it from GitHub by way of the app. */
export interface Merging {
  number: number;
  /** The commit it merges, and no other. */
  commit: string;
  repo: string;
  head: string;
  base: string;
  checked: boolean;
  title: string;
}
/** A pull request's own page. */
const PULL = /^https:\/\/[^/\s]+\/([^/\s]+\/[^/\s]+)\/pull\/(\d+)$/;
export type MayMerge = { ok: true; pr: Merging } | { ok: false; why: string };

const no = (why: string): MayMerge => ({ ok: false, why });

/** A branch or repository name that reads as one in a sentence. Git takes
 *  spaces that aren't plain ones, and marks that turn the text after them
 *  round: "x into staging" could be a branch's name. */
const NAME = /^[\w./+#@=,-]{1,120}$/;

/** Whether pull request `number` is the thread's own (`known`, its branch's)
 *  and could merge now; if so, what you'd be saying yes to. */
export function mayMerge(number: number, wt: { branch: string; is_main: boolean } | undefined, known: PrState | undefined): MayMerge {
  const n = `#${number}`;
  const notOwn = no(`${n} isn't this thread's own pull request`);
  if (!wt || wt.is_main) return notOwn;
  if (!known || known.kind === "unavailable") return no(`GitHub hasn't said what ${n} is`);
  if (known.kind !== "found" || known.branch !== wt.branch || known.pr.number !== number) return notOwn;
  const p = known.pr;
  // gh goes by what the checkout's branch is set to follow, which an agent
  // can point at someone else's.
  if (p.head !== wt.branch || p.fork) return notOwn;
  if (p.state === "merged") return no(`${n} is merged`);
  if (p.state !== "open") return no(`${n} is ${p.state === "draft" ? "a draft" : "closed"}`);
  const at = PULL.exec(p.url);
  if (!p.base || !p.headOid || p.fork !== false || !at || Number(at[2]) !== number) return no(`GitHub hasn't said where ${n} merges`);
  if (![p.head, p.base, at[1]].every((x) => NAME.test(x))) return no(`${n}'s branch has a name that can't be shown plainly; merge it on GitHub`);
  if (p.mergeQueue || mergeStep(p)?.kind !== "merge") return no(`${n} isn't ready to merge`);
  return { ok: true, pr: { number, commit: p.headOid, repo: at[1], head: p.head, base: p.base, checked: p.checks === "passing", title: titleOf(p.title) } };
}

/** Where pull request `number` is on GitHub, when it's the thread's own (`pr`,
 *  its branch's): the phone opens it there rather than merging. */
export function ownPull(number: number, wt: { branch: string; is_main: boolean } | undefined, pr: PullRequest | null | undefined): string | null {
  if (!wt || wt.is_main || !pr || pr.number !== number || pr.head !== wt.branch || pr.fork) return null;
  const at = PULL.exec(pr.url);
  return at && Number(at[2]) === number ? pr.url : null;
}

/** Its title, someone's words: nothing unseen in it, no quote marks to end the
 *  quote it's shown in, and kept from turning round what's beside it. */
const titleOf = (t: string) => `\u2068${oneLine(seen(t)).replace(/["“”„‟«»]/g, "'").replace(/(\p{M}{2})\p{M}+/gu, "$1").slice(0, 200)}\u2069`;

/** The question before a merge, piece by piece: names are set apart. */
export function mergeAsk(m: Merging): { title: string; said: (string | { name: string })[]; about: string } {
  return {
    title: `Merge #${m.number} into ${m.base}?`,
    said: [
      `Pull request #${m.number} in `,
      { name: m.repo },
      " merges its branch ",
      { name: m.head },
      " into ",
      { name: m.base },
      ` on GitHub, as a squash where the repository allows one. ${m.checked ? "Its checks passed." : "No checks have run on it."} You can't undo it from here.`,
    ],
    about: `Its title: “${m.title}”`,
  };
}

// The next steps a reply offers as buttons, and what may stand behind each.
// The reply is untrusted text: it names one of these actions and what it's
// about, and that's looked up in what the app knows. A file has to be in the
// thread's own checkout, a pull request has to be its branch's own, and a
// task only fills in New task. Pure, so each refusal has a test.
import { oneLine } from "./blockText.ts";
import type { PrState } from "./prs.ts";
import { mergeStep } from "./prReview.ts";

export type Act = { act: "preview"; path: string } | { act: "task"; text: string } | { act: "merge"; number: number };
export interface Do {
  kind: "do";
  acts: Act[];
}

const MOST = 4;
/** Short enough to be read whole beside its button. */
const LONGEST_TASK = 300;

function readAct(line: string): Act | null {
  const m = /^(?:[-*] )?(Preview|Task|Merge): (\S.*)$/.exec(oneLine(line));
  if (!m) return null;
  const said = m[2];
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
  head: string;
  title: string;
  body: string;
}
export type MayMerge = { ok: true; pr: Merging } | { ok: false; why: string };

const no = (why: string): MayMerge => ({ ok: false, why });

/** Whether pull request `number` is the thread's own (its branch's, `known`)
 *  and could merge now; if so, the question to ask before it does. */
export function mayMerge(number: number, wt: { branch: string; is_main: boolean } | undefined, known: PrState | undefined): MayMerge {
  const n = `#${number}`;
  if (!wt || wt.is_main || !known || known.kind !== "found" || known.branch !== wt.branch || known.pr.number !== number) return no(`${n} isn't this thread's own pull request`);
  const p = known.pr;
  const repo = /^https:\/\/[^/\s]+\/([^/\s]+\/[^/\s]+)\/pull\/(\d+)$/.exec(p.url);
  if (p.state === "merged") return no(`${n} is merged`);
  if (p.state !== "open") return no(`${n} is ${p.state === "draft" ? "a draft" : "closed"}`);
  if (!p.head || !p.base || !p.headOid || !repo || Number(repo[2]) !== number) return no(`GitHub hasn't said where ${n} merges`);
  if (p.mergeQueue || mergeStep(p)?.kind !== "merge") return no(`${n} isn't ready to merge`);
  const checks = p.checks === "passing" ? "Its checks passed." : "No checks have run on it.";
  return {
    ok: true,
    pr: {
      number,
      head: p.headOid,
      title: `Merge ${n} into ${p.base}?`,
      body: `Pull request ${n} in ${repo[1]} merges its branch ${p.head} into ${p.base} on GitHub, as a squash where the repository allows one. ${checks} You can't undo it from here. Its title is “${oneLine(p.title)}”.`,
    },
  };
}

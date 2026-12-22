#!/usr/bin/env node
// Which of CI's jobs a pull request needs (.github/workflows/ci.yml): Rust when
// something cargo reads changed, macOS when something changed that can behave
// differently on a Mac. A file no rule here knows needs both, so a new kind of
// file is checked too much and never too little.
//
//   node scripts/ci-scope.mjs   on the merge commit CI checks out; its first
//                               parent is the base. Prints why, and
//                               `rust=…`/`macos=…` for $GITHUB_OUTPUT.
//
// CI runs the base branch's copy of this, so a PR can't change its own rules.
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

/** Words in a Rust file that mean a Mac may compile or run it differently: a
 *  `cfg` on the system or the chip, Apple's frameworks, C types, and the
 *  commands and folders the two don't share. In a comment they count too. */
const MAC_RUST =
  /macos|darwin|\btarget_(os|vendor|family|env|arch|pointer_width)\b|\bobjc|core_?(foundation|graphics)|\blibc\b|\bextern "|\bconsts::(OS|ARCH|FAMILY)|\bos::(?!unix\b)\w+::|launchctl|launchd|plutil|osascript|screencapture|keychain|\/usr\/bin\/|\/private\/|\bLibrary\b|"(ps|date|lsof|stat|pgrep|sysctl|open|security|defaults)"/i;
/** A frontend test that starts programs, itself or through tests/support, or
 *  asks which system it's on. */
const MAC_TEST = /child_process|support\/|platform|darwin|plutil/i;

/** `[pattern, rust, macos]`; the first that matches decides. */
const RULES = [
  [/^src-tauri\/src\/.+\.(md|js|json|jsonl|raw|screen)$/, true, false],
  // Launchd plists, read with plutil.
  [/^tests\/fixtures\/automations\//, true, true],
  // The Rust tests read some of these.
  [/^tests\/fixtures\//, true, false],
  // Read by GitHub's Linux runners and pc, never by a Mac.
  [/^scripts\/(live-branch\.mjs|max-lines-baseline\.txt)$/, false, false],
  [/^(src|docs|mobile|web)\//, false, false],
  [/^([^/]+\.md|LICENSE|index\.html)$/, false, false],
];

/** What one file needs. `texts`: what's in it before and after, `gated`:
 *  whether a Mac-only `mod` line is what compiles it. */
export function needs(file, texts, gated) {
  if (/^src-tauri\/src\/.+\.rs$/.test(file)) return { rust: true, macos: gated || !texts.length || texts.some((t) => MAC_RUST.test(t)) };
  if (/^tests\/(?!fixtures\/).+\.mjs$/.test(file)) return { rust: false, macos: !texts.length || texts.some((t) => MAC_TEST.test(t)) };
  const rule = RULES.find(([re]) => re.test(file));
  return rule ? { rust: rule[1], macos: rule[2] } : { rust: true, macos: true };
}

/** The files and folders compiled only under a `cfg` on the system:
 *  `#[cfg(target_os = "macos")] mod x;`, whatever other attributes and
 *  comments are around it. Nothing in such a file need say so itself. */
export function gatedBy(file, text) {
  const out = [];
  const dir = path.posix.dirname(file);
  const stem = path.posix.basename(file, ".rs");
  const inside = ["mod", "lib", "main"].includes(stem) ? dir : path.posix.join(dir, stem);
  for (const [, above, name] of text.matchAll(/((?:(?:#\[[^\]]*\]|\/\/[^\n]*\n|\/\*(?:(?!\*\/)[^])*\*\/)\s*)+)(?:pub(?:\([^)]*\))?\s+)?mod\s+(\w+)\s*;/g)) {
    if (!/\btarget_|\bwindows\b|macos/.test(above)) continue;
    for (const [, at] of above.matchAll(/\bpath\s*=\s*"([^"]+)"/g)) out.push(path.posix.join(dir, at));
    out.push(`${inside}/${name}.rs`, `${inside}/${name}/`);
  }
  return out;
}

/** What a whole change needs, and the first file that asked for each. No
 *  files at all is a diff gone wrong, so it needs everything. */
export function scope(files, textsOf, gates = []) {
  const why = { rust: files.length ? null : "no changed files found", macos: files.length ? null : "no changed files found" };
  for (const f of files) {
    const n = needs(f, textsOf(f), gates.some((g) => (g.endsWith("/") ? f.startsWith(g) : f === g)));
    if (n.rust) why.rust ??= f;
    if (n.macos) why.macos ??= f;
  }
  return why;
}

const git = (...a) => execFileSync("git", a, { encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] });

function main() {
  // Without renames, a moved file counts where it was and where it is.
  const files = git("diff", "--no-renames", "--name-only", "-z", "HEAD^1", "HEAD").split("\0").filter(Boolean);
  const at = (rev, dir) => new Set(git("ls-tree", "-r", "-z", "--name-only", rev, ...(dir ? [dir] : [])).split("\0"));
  const trees = [["HEAD^1", at("HEAD^1")], ["HEAD", at("HEAD")]];
  const textsOf = (f) => trees.filter(([, has]) => has.has(f)).map(([rev]) => git("show", `${rev}:${f}`));
  const rust = files.some((f) => f.endsWith(".rs"));
  const gates = rust
    ? trees.flatMap(([rev, has]) => [...has].filter((f) => /^src-tauri\/src\/.+\.rs$/.test(f)).flatMap((f) => gatedBy(f, git("show", `${rev}:${f}`))))
    : [];
  const why = scope(files, textsOf, gates);
  for (const job of ["rust", "macos"]) {
    console.log(`${job}: ${why[job] ? `needed, for ${why[job]}` : "not needed"}`);
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${job}=${why[job] !== null}\n`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();

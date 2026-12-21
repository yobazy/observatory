// The pictures a reply names: which text counts as one, where a decision's
// option shows its own, and which two are a before and after. Kept free of
// the app so its tests run under plain Node.

const EXT = "(?:png|jpe?g|gif|webp|svg|avif)";
/** In order: a code span that's only a path (spaces and all, as a vault's or
 *  a render's file name often has), a Markdown image's address, and an
 *  absolute path on its own in the text. */
const IMAGE = new RegExp(
  `\`((?:sandbox:/|~/|/|\\.{1,2}/|[\\w.@-]+/)[^\`\\n]*\\.${EXT})\`` +
    `|!\\[[^\\]\\n]*\\]\\((?:<([^>\\n]+\\.${EXT})>|([^)\\s]+\\.${EXT}))(?:\\s+"[^"\\n]*")?\\)` +
    `|(?:^|[\\s\`("'[])((?:sandbox:)?/(?!/)[^\\s\`)"'\\]]+\\.${EXT})`,
  "gi",
);

const decoded = (path: string) => {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
};

/** Every picture `text` names, once each, in order: absolute, `~/`, or
 *  relative to the thread's checkout when it's in backticks or a Markdown
 *  image. One on the web isn't a file, so it isn't here. */
export function imagesIn(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(IMAGE)) {
    // "`/a/one.png /a/two.png`" is two paths, "/Personal Projects/x.png" one.
    if (m[1] !== undefined) out.push(...m[1].split(/\s+(?=~?\/)/));
    else out.push(decoded(m[4] ?? m[2] ?? m[3]).replace(/^file:\/\/(?=\/)/i, ""));
  }
  const local = out.map((p) => p.replace(/^sandbox:(?=\/(?![\/\\]))/i, ""));
  return [...new Set(local.filter((p) => !/^[a-z][a-z0-9+.-]*:/i.test(p)))];
}

/** `text` without the pictures it names, for where they're drawn beside it:
 *  "Tight rows `/tmp/a.png`" is "Tight rows". Unchanged when that would
 *  leave nothing to read. */
export function withoutImages(text: string): string {
  const left = text
    .replace(IMAGE, (m, span?: string, angled?: string, dest?: string) => (span || angled || dest ? "" : /^\//.test(m) ? "" : m[0]))
    .replace(/[([]\s*[)\]]/g, "")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([,.;])/g, "$1")
    .replace(/[\s:–—-]+$/, "")
    .trim();
  return /[\p{L}\p{N}]/u.test(left) ? left : text;
}

/** A reply's two pictures as before and after, when it says which is which:
 *  by their names ("reader-before.png") or on the lines naming them. */
export function beforeAfter(images: string[], text: string): [string, string] | null {
  if (images.length !== 2) return null;
  const said = (p: string) => {
    const name = p.split("/").pop() ?? p;
    const line = text.split("\n").find((l) => l.includes(p)) ?? "";
    for (const where of [name, line]) {
      const before = /\bbefore\b/i.test(where.replace(/[-_.]/g, " "));
      const after = /\bafter\b/i.test(where.replace(/[-_.]/g, " "));
      if (before !== after) return before ? "before" : "after";
    }
    return null;
  };
  const [a, b] = images.map(said);
  if (a === "before" && b === "after") return [images[0], images[1]];
  if (a === "after" && b === "before") return [images[1], images[0]];
  return null;
}

// A message you sent, as the Read view shows it: your words, with what it
// carried taken out of them and shown as attachments. A long paste goes in
// as `@<path>` to a file under pastes/ (pastes.ts, pastes.rs), a picture or
// video as its path (drafts.ts); the thread keeps those in your text, and
// they read as noise there. So do the lines the app added (addedLines.ts).
// Copy still gives the whole text. Pure, so its
// tests run under Node.
import { withoutAdded } from "./addedLines.ts";
import { VIDEO, picturesIn, withoutToken } from "./drafts.ts";

export interface SentParts {
  /** Your words, without the paths below or what the app added. */
  text: string;
  /** Files your long pastes were saved as. */
  pastes: string[];
  pictures: string[];
  videos: string[];
}

/** A file pastes.rs saved: `<dir>/pastes/<thread>/paste-<stamp>[-n].txt`. */
const PASTE_FILE = /pastes\/[^/]+\/paste-\d+(?:-\d+)?\.txt$/;

/** `@path`, `@"path"` or `@'path'` standing on its own, as fileRef writes it. */
const AT_REF = /(?:^|(?<=\s))@(?:"((?:[^"\\]|\\.)*)"|'([^']*)'|([^\s"'][^\s]*))(?=\s|$)/g;

function pasteRefs(text: string): { path: string; token: string }[] {
  const out: { path: string; token: string }[] = [];
  for (const m of text.matchAll(AT_REF)) {
    const path = m[1] !== undefined ? m[1].replace(/\\"/g, '"') : (m[2] ?? m[3]);
    if (PASTE_FILE.test(path) && !out.some((p) => p.path === path)) out.push({ path, token: m[0] });
  }
  return out;
}

const cache = new Map<string, SentParts>();

/** `text` split into your words and what it carried. */
export function sentParts(text: string): SentParts {
  const hit = cache.get(text);
  if (hit) return hit;
  const pastes = pasteRefs(text);
  const pictures = picturesIn(text);
  const videos = picturesIn(text, VIDEO);
  let words = withoutAdded(text);
  // Every copy of a token goes, as each is shown once.
  for (const { token } of [...pastes, ...pictures, ...videos]) {
    for (let before = ""; before !== words; ) {
      before = words;
      words = withoutToken(words, token);
    }
  }
  const parts: SentParts = {
    text: words === text ? text : tidy(words),
    pastes: pastes.map((p) => p.path),
    pictures: pictures.map((p) => p.path),
    videos: videos.map((p) => p.path),
  };
  if (cache.size > 500) cache.clear();
  cache.set(text, parts);
  return parts;
}

/** No space left at a line's end, at most one blank line in a row, none at
 *  either end. */
function tidy(text: string): string {
  return text
    .split("\n")
    .map((l) => l.trimEnd())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// The palette's match (Palette.tsx): the typed characters in order, scored
// up for runs and word starts, with where each one landed so the row can
// show what matched. Kept free of the app so its tests run under plain Node.

export interface FuzzyMatch {
  score: number;
  /** The matched characters, by index into the text (code points). */
  hits: number[];
}

/** How well `q` matches `text`, and where; null when it doesn't at all.
 *  Spaces in `q` are skipped. */
export function fuzzy(q: string, text: string): FuzzyMatch | null {
  const t = [...text.toLowerCase()];
  const hits: number[] = [];
  let score = 0;
  let at = 0;
  let run = 0;
  for (const ch of q.toLowerCase()) {
    if (ch === " ") continue;
    const i = t.indexOf(ch, at);
    if (i < 0) return null;
    run = i === at ? run + 1 : 0;
    const wordStart = i === 0 || /[\s\-_/.·]/.test(t[i - 1]);
    score += 1 + run * 2 + (wordStart ? 3 : 0) - Math.min(i - at, 5) * 0.2;
    hits.push(i);
    at = i + 1;
  }
  return { score: score + (text.toLowerCase().startsWith(q.toLowerCase()) ? 5 : 0), hits };
}

/** A row's match: on its label alone, or (a little lower) on its label and
 *  detail read together, whichever scores better, with the hits split back
 *  into each part. Null when neither matches. */
export function rowMatch(q: string, label: string, detail = ""): { score: number; label: number[]; detail: number[] } | null {
  const own = fuzzy(q, label);
  const both = fuzzy(q, `${label} ${detail}`);
  if (!own && !both) return null;
  if (own && (!both || own.score >= both.score - 2)) return { score: own.score, label: own.hits, detail: [] };
  const n = [...label].length + 1;
  return {
    score: both!.score - 2,
    label: both!.hits.filter((i) => i < n),
    detail: both!.hits.filter((i) => i >= n).map((i) => i - n),
  };
}

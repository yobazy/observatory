// A group of rows with a heading, its count and a fold (components/Group.tsx):
// how many rows it shows before "Show N more", and which groups you folded,
// remembered per list id. The pure part, kept apart so tests can load it.

/** How many of a group's rows show, and how many wait behind "Show N more". */
export interface Cut {
  shown: number;
  more: number;
}

/** Of `total` rows, the first `limit` until you ask for all of them, and at
 *  least up to `reveal`, a row you stepped to (j/k, "1 of 9 ›"), so a row
 *  that has the keys never hides behind "Show N more". No limit shows all. */
export function cut(total: number, limit: number | undefined, all: boolean, reveal = -1): Cut {
  const shown = all || limit === undefined ? total : Math.min(total, Math.max(limit, reveal + 1));
  return { shown, more: total - shown };
}

export const moreLabel = (more: number) => `Show ${more} more`;

/** Groups you folded or opened yourself, by list id; the rest keep their default. */
export type Folds = Record<string, boolean>;

export function readFolds(raw: string | null): Folds {
  try {
    const got = JSON.parse(raw ?? "{}");
    if (!got || typeof got !== "object" || Array.isArray(got)) return {};
    return Object.fromEntries(Object.entries(got).filter((e): e is [string, boolean] => typeof e[1] === "boolean"));
  } catch {
    return {};
  }
}

export const withFold = (folds: Folds, id: string, folded: boolean): Folds => ({ ...folds, [id]: folded });

/** Whether `id` is folded: as you left it, else its default (Resolved starts folded). */
export const isFolded = (folds: Folds, id: string, byDefault: boolean): boolean => folds[id] ?? byDefault;

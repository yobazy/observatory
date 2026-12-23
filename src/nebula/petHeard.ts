// What you asked from elsewhere (Quick entry), for the pet to bring the
// answer back as it does its own: nothing listens while the pet is off.
import type { Asked } from "./petAsks.ts";

type Hears = (asked: Asked) => void;
let hears: Hears | null = null;

export const petListens = () => !!hears;
export const tellPet = (asked: Asked) => hears?.(asked);

/** The pet, while it's here. Answers what stops it. */
export function petHears(fn: Hears): () => void {
  hears = fn;
  return () => {
    if (hears === fn) hears = null;
  };
}

// The Read view cat's sizes, apart from its drawing (Pet.tsx) and what it
// does (workCat.ts). Its frames come from pixel-pets (petFrames.ts).
import { FRAME_H, FRAME_W } from "../vendor/pixel-pets/frames.ts";
import { EYE_COL, TELESCOPE_W, type Frame } from "./petFrames.ts";

export type { Frame };

export const W = FRAME_W;
export const H = FRAME_H;
/** Px per frame pixel: 27×18 frames come out 36×24, the size the first cat was. */
export const SCALE = 4 / 3;
export const CAT_W = W * SCALE;
export const TICK_MS = 140;
/** The telescope stands this far right of the cat's left edge, its
 *  eyepiece at the cat's eye, and is this wide (both px). */
export const SCOPE_AT = EYE_COL * SCALE;
export const SCOPE_W = TELESCOPE_W * SCALE;

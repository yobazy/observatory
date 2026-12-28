// Times as this phone writes them: "10 PM", or "22:00" on a 24-hour clock.
import { clock24, clockWords } from "@shared/nebula/quietStrip";

const H24 = clock24();

/** Every "22:00" in some words, as the phone writes it. */
export const asClock = (words: string, h24 = H24): string => words.replace(/\b([01]?\d|2[0-3]):([0-5]\d)\b/g, (_, h, m) => clockWords(+h * 60 + +m, h24));

/** The time of day `at` was. */
export const timeOf = (at: number): string => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

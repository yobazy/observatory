// A time of day as wheels to turn (TimeSheet.tsx), and back. Minutes go by
// fives, with the one it's set to among them when it isn't one.
export interface Wheels {
  hours: string[];
  minutes: string[];
  /** Which row each is at. */
  hour: number;
  minute: number;
  half: number;
}

const two = (n: number) => String(n).padStart(2, "0");

export function wheelsOf(clock: number, h24: boolean): Wheels {
  const h = Math.floor(clock / 60) % 24;
  const m = clock % 60;
  const each = [...new Set([...Array.from({ length: 12 }, (_, i) => i * 5), m])].sort((a, b) => a - b);
  return {
    hours: h24 ? Array.from({ length: 24 }, (_, i) => two(i)) : Array.from({ length: 12 }, (_, i) => String(i || 12)),
    minutes: each.map(two),
    hour: h24 ? h : h % 12,
    minute: each.indexOf(m),
    half: h < 12 ? 0 : 1,
  };
}

export const clockOf = (w: Wheels, h24: boolean): number => (h24 ? w.hour : w.hour + 12 * w.half) * 60 + Number(w.minutes[w.minute]);

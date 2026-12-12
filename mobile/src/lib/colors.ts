// Colours mixed as the desktop's CSS mixes a lead's tint into the theme
// (`color-mix(in oklab, var(--t) 14%, var(--raised))`), near enough in sRGB.

const rgb = (hex: string): [number, number, number] | null => {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim());
  return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : null;
};

/** `a` mixed into `b`, `t` (0 to 1) of the way to `a`. */
export function mix(a: string, b: string, t: number): string {
  const x = rgb(a);
  const y = rgb(b);
  if (!x || !y) return b;
  return `#${x.map((c, i) => Math.round(c * t + y[i] * (1 - t)).toString(16).padStart(2, "0")).join("")}`;
}

/** `hex` at `alpha` (0 to 1), as an rgba() colour. */
export function alpha(hex: string, a: number): string {
  const x = rgb(hex);
  return x ? `rgba(${x[0]}, ${x[1]}, ${x[2]}, ${a})` : hex;
}

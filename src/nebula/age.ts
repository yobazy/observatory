// How long ago, in the fewest characters: "now", "3m", "2h", "4d", "2mo".
// Every list in the app says ages this way (rows, the palette, the mini
// board). Kept free of the app so its tests run under plain Node.

export function relativeTime(ms: number, now = Date.now()): string {
  if (!ms) return "";
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 45) return "now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h`;
  const d = Math.round(h / 24);
  return d < 30 ? `${d}d` : `${Math.round(d / 30)}mo`;
}

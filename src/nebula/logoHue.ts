// The color a project's logo reads as, so what's tinted for the project
// matches the icon beside it (DecisionDeck.tsx). Null for a grey one.

/** The strongest hue among `px`, RGBA bytes: grey, near-black, near-white and
 *  see-through ones don't count, and there must be enough of the rest. */
export function hueIn(px: ArrayLike<number>): number | null {
  const bins = new Array<number>(24).fill(0);
  let seen = 0;
  let colored = 0;
  for (let i = 0; i + 3 < px.length; i += 4) {
    if (px[i + 3] < 128) continue;
    seen++;
    const [r, g, b] = [px[i], px[i + 1], px[i + 2]];
    const max = Math.max(r, g, b);
    const d = max - Math.min(r, g, b);
    if (max < 40 || d < 40) continue;
    const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    bins[Math.floor(h * 4) % 24] += d;
    colored++;
  }
  if (!seen || colored / seen < 0.04) return null;
  return bins.indexOf(Math.max(...bins)) * 15 + 7;
}

const known = new Map<string, number | null>();
const reading = new Set<string>();

/** The hue of the logo at `url` (a data URL), or undefined until it's been
 *  read; `then` is called once it has. */
export function logoHue(url: string, then: () => void): number | null | undefined {
  if (known.has(url)) return known.get(url);
  if (reading.has(url)) return undefined;
  reading.add(url);
  const img = new Image();
  const done = (hue: number | null) => {
    known.set(url, hue);
    reading.delete(url);
    then();
  };
  img.onerror = () => done(null);
  img.onload = () => {
    try {
      const c = document.createElement("canvas");
      c.width = c.height = 24;
      const g = c.getContext("2d", { willReadFrequently: true })!;
      g.drawImage(img, 0, 0, 24, 24);
      done(hueIn(g.getImageData(0, 0, 24, 24).data));
    } catch {
      done(null);
    }
  };
  img.src = url;
  return undefined;
}

// Copied from pixel-pets (github.com/yobazy/pixel-pets/src/wardrobe.ts). Don't edit here: change pixel-pets, then run its sync.sh.
import { FRAMES, FRAME_W, MORE_ANIMALS, spriteBox, type CritterKind } from './frames.ts';

/**
 * The in-house wardrobe (2026-11-10): more hats, glasses and things to wear
 * round the neck, all drawn here so every app dresses its pets the same way.
 * Like the hats, each is a little letter grid: "." is nothing, X its outline,
 * other letters its palette. Glasses and neckwear are built to fit each
 * animal (its eyes, its neck), so they come out as overlays: a grid plus where
 * its top-left sits on the sitting frame, in frame pixels.
 *
 * Nothing here is worn anywhere yet; each app picks what to offer.
 */

const INK = '#2A2320';

/** A grid placed on the sitting frame: x and y are its top-left, in frame pixels (y can be negative). */
export type Overlay = { rows: string[]; palette: Record<string, string>; x: number; y: number };

type Grid = { rows: string[]; palette: Record<string, string> };

// ---------------------------------------------------------------------------
// Hats: more of them, in the same shape as hats.ts (brim on the bottom row).
// ---------------------------------------------------------------------------

export const MORE_HATS = {
  chef: {
    rows: ['.XXX.XXX.', 'XWWWXWWWX', 'XWWWWWWWX', 'XWWWWWWWX', '.XWWWWWX.', '.XGGGGGX.', '.XWWWWWX.'],
    palette: { X: INK, W: '#FFFFFF', G: '#D9D4CC' },
  },
  grad: {
    rows: ['.....XXX.....', '...XXKKKXX...', '.XXKKKKKKKXX.', 'XKKKKKYKKKKKX', '.XXKKKYKKKXX.', '..XKKKXYKKX..', '..XKKKKYKKX..', '..XKKKKYKKX..'],
    palette: { X: INK, K: '#2B2B33', Y: '#F6C445' },
  },
  flowers: {
    rows: ['.X...X...X.', 'XPX.XYX.XBX', 'XYX.XPX.XYX', 'GXGGGXGGGXG', 'XGGGGGGGGGX'],
    palette: { X: INK, P: '#F49AB5', Y: '#F6C445', B: '#8FB8E8', G: '#6DAE5A' },
  },
  halo: {
    rows: ['.XXXXXXX.', 'XYYWYYYYX', '.XXXXXXX.', '.........', '.........'],
    palette: { X: '#C99A1E', Y: '#FFE27A', W: '#FFF6C8' },
  },
  santa: {
    rows: ['.........XX', '.......XXWWX', '.....XXRRXWW', '...XXRRRRRX.', '..XRRRRRRRX.', '.XRRRRRRRRX.', 'XWWWWWWWWWWX', 'XWWWWWWWWWWX'].map((r) => r.padEnd(12, '.')),
    palette: { X: INK, R: '#D8433A', W: '#FFFFFF' },
  },
  elf: {
    rows: ['XX.........', 'XYX........', '.XGX.......', '..XGGX.....', '..XGGGX....', '.XGGGGGX...', '.XGGGGGGX..', 'XRRRRRRRRX.'].map((r) => r.padEnd(11, '.')),
    palette: { X: INK, G: '#3E9A4E', R: '#D8433A', Y: '#F6C445' },
  },
  viking: {
    rows: ['X...........X', 'WX.........XW', 'XWX..XXX..XWX', '.XWXXGGGXXWX.', '..XXGGLGGXX..', '..XGGGGGGGX..', '..XYYYYYYYX..'],
    palette: { X: INK, W: '#F1E8D4', G: '#9AA3AD', L: '#D7DCE2', Y: '#C99A1E' },
  },
  propeller: {
    rows: ['XXXX.XXXX', '.RRRXBBB.', '....X....', '..XXYXX..', '.XRRYBBX.', 'XRRRYBBBX', 'XRRRYBBBX'],
    palette: { X: INK, R: '#E0614F', B: '#4A7BD0', Y: '#F6C445' },
  },
  bucket: {
    rows: ['...XXXXX...', '..XTTTTTX..', '..XTTTTTX..', '..XDDDDDX..', '.XTTTTTTTX.', 'XTTTTTTTTTX'],
    palette: { X: INK, T: '#C9B48A', D: '#8B6A44' },
  },
  cap: {
    rows: ['..XXXXX.....', '.XBBWBBX....', 'XBBBBBBBX...', 'XBBBBBBBBXXX', 'XBBBBBBBBBBX', '.XXXXXXXXXX.'],
    palette: { X: INK, B: '#4A7BD0', W: '#FFFFFF' },
  },
  headphones: {
    rows: ['...XXXXXXX...', '..XKKKKKKKX..', '.XK.......KX.', '.XK.......KX.', 'XRRX.....XRRX', 'XRRX.....XRRX', 'XRRX.....XRRX', '.XX.......XX.'],
    palette: { X: INK, K: '#3B3B44', R: '#E0614F' },
  },
  bow: {
    rows: ['XX.....XX', 'XPXX.XXPX', 'XPPPXPPPX', 'XPWPXPWPX', 'XPPPXPPPX', 'XPXX.XXPX', 'XX.....XX'],
    palette: { X: INK, P: '#F07A9A', W: '#FFC2D3' },
  },
  tiara: {
    rows: ['....X....', '...XBX...', '.X.XWX.X.', 'XWXXYXXWX', 'XYYYYYYYX'],
    palette: { X: INK, Y: '#D9DDE6', W: '#FFFFFF', B: '#8FB8E8' },
  },
  wizard: {
    rows: ['.....XX....', '....XBBX...', '....XBYX...', '...XBBBBX..', '...XBBBYX..', '..XBYBBBBX.', '..XBBBBBBX.', 'XXBBBBBBBBXX', 'XBBBBBBBBBBX'].map((r) => r.padEnd(12, '.')),
    palette: { X: INK, B: '#4B3B8F', Y: '#F6C445' },
  },
  hardhat: {
    rows: ['...XXXXX...', '..XYYWYYX..', '.XYYYWYYYX.', '.XYYYWYYYX.', 'XXXXXXXXXXX', 'XYYYYYYYYYX'],
    palette: { X: INK, Y: '#F6C445', W: '#FFE27A' },
  },
  sailor: {
    rows: ['..XXXXXXX..', '.XWWWWWWWX.', 'XWWWWWWWWWX', 'XBBBBBBBBBX', '.XWWWWWWWX.'],
    palette: { X: INK, W: '#FFFFFF', B: '#2F4F8F' },
  },
  nightcap: {
    rows: ['XX.........', 'XWX........', '.XBXX......', '..XBWBXX...', '..XWBWBWX..', '.XBWBWBWBX.', 'XWWWWWWWWWX'],
    palette: { X: INK, B: '#8FB8E8', W: '#FFFFFF' },
  },
  leaf: {
    rows: ['...XXX', '..XGGX', '.XGLGX', 'XGLGX.', 'XLGX..', '.XX...', '.X....'],
    palette: { X: INK, G: '#5E9A3A', L: '#9BD06A' },
  },
  mushroom: {
    rows: ['...XXXXX...', '..XRRWRRX..', '.XRWRRRRRX.', 'XRRRRRWRRRX', 'XRWRRRRRWRX', 'XXXXXXXXXXX'],
    palette: { X: INK, R: '#D8433A', W: '#FFFFFF' },
  },
  froghat: {
    rows: ['.XXX...XXX.', 'XWKWX.XWKWX', 'XGGGXXXGGGX', 'XGGGGGGGGGX', 'XGGPGGGPGGX', 'XGGGGGGGGGX'],
    palette: { X: INK, G: '#6DBE5A', W: '#FFFFFF', K: '#1B2233', P: '#F49AB5' },
  },
  antennae: {
    rows: ['XX.....XX', 'XYX...XYX', '.XX...XX.', '..X...X..', '..X...X..', '.XKKKKKX.', 'XKKKKKKKX'],
    palette: { X: INK, Y: '#F6C445', K: '#2B2B33' },
  },
  laurel: {
    rows: ['XX.......XX', 'XGX.....XGX', 'XGGX...XGGX', '.XGGXXXGGX.', '..XGGGGGX..'],
    palette: { X: INK, G: '#D9B13B' },
  },
  antlers: {
    rows: ['X.X.....X.X', 'XBXX...XXBX', '.XBX...XBX.', 'XXBX...XBXX', 'XBBX...XBBX', '.XBBX.XBBX.', '..XXX.XXX..'],
    palette: { X: INK, B: '#9A6B3F' },
  },
  sprout: {
    rows: ['XX...XX', 'XGX.XGX', '.XGXGX.', '..XGX..', '...X...', '...X...'],
    palette: { X: INK, G: '#6DBE5A' },
  },
  cherries: {
    rows: ['....XX', '...XGX', '..X.X.', '.X..X.', 'XRX.XRX', 'XRRXRRX', '.XX.XX.'].map((r) => r.padEnd(7, '.')),
    palette: { X: INK, R: '#D8433A', G: '#5E9A3A' },
  },
  bunnyears: {
    rows: ['.XX...XX.', 'XWWX.XWWX', 'XWPX.XWPX', 'XWPX.XWPX', 'XWPX.XWPX', '.XWX.XWX.', 'XXXXXXXXX'],
    palette: { X: INK, W: '#FFFFFF', P: '#F6A9B8' },
  },
  catears: {
    rows: ['X.......X', 'XKX...XKX', 'XKPX.XPKX', 'XKKXXXKKX', 'XXXXXXXXX'],
    palette: { X: INK, K: '#2B2B33', P: '#F49AB5' },
  },
  heartclip: {
    rows: ['.XX.XX.', 'XRRXRRX', 'XRWRRRX', '.XRRRX.', '..XRX..', '...X...'],
    palette: { X: INK, R: '#E0614F', W: '#FFB3A8' },
  },
  starclip: {
    rows: ['...X...', '..XYX..', 'XXYYYXX', '.XYYYX.', '.XYXYX.', 'X.X.X.X'],
    palette: { X: INK, Y: '#F6C445' },
  },
  headband: {
    rows: ['.........XX', '.........XRX', 'XXXXXXXXXRX.', 'XRWRRRWRRRX.', 'XXXXXXXXXX..'].map((r) => r.padEnd(12, '.')),
    palette: { X: INK, R: '#D8433A', W: '#FFFFFF' },
  },
  earmuffs: {
    rows: ['..XXXXXXX..', '.XG.....GX.', 'XPPX...XPPX', 'XPWX...XPWX', 'XPPX...XPPX', '.XX.....XX.'],
    palette: { X: INK, G: '#9AA3AD', P: '#F49AB5', W: '#FFC2D3' },
  },
  detective: {
    rows: ['....XXX....', '..XXTDTXX..', '.XTDTDTDTX.', 'XTDTDTDTDTX', 'XXXXXXXXXXX', '.XT.....TX.'],
    palette: { X: INK, T: '#A88A5C', D: '#7A6240' },
  },
  jester: {
    rows: ['X.......X', 'YX.....XY', 'XRX...XBX', '.XRX.XBX.', '.XRRXBBX.', 'XRRRXBBBX', 'XYYYYYYYX'],
    palette: { X: INK, R: '#D8433A', B: '#4B3B8F', Y: '#F6C445' },
  },
  snowflake: {
    rows: ['X.X.X', '.XWX.', 'XWWWX', '.XWX.', 'X.X.X'],
    palette: { X: '#4A7BD0', W: '#DCEBFA' },
  },
} satisfies Record<string, Grid>;

export type MoreHatId = keyof typeof MORE_HATS;

// ---------------------------------------------------------------------------
// Glasses: one lens drawn over each eye, joined by a bridge. A lens is a
// little grid centred on the eye; "." inside it lets the eye show through.
// ---------------------------------------------------------------------------

type Lens = { lens: string[]; bridge: string; palette: Record<string, string>; one?: 'left' | 'right'; across?: boolean };

export const GLASSES = {
  round: { lens: ['.XX.', 'X..X', 'X..X', '.XX.'], bridge: 'X', palette: { X: '#3B3B44' } },
  square: { lens: ['XXXX', 'X..X', 'X..X', 'XXXX'], bridge: 'X', palette: { X: '#1F1F26' } },
  sunglasses: { lens: ['XXXX', 'XKKX', 'XKHX', '.XX.'], bridge: 'X', palette: { X: INK, K: '#1F1F26', H: '#5A6B7C' } },
  hearts: { lens: ['X.X.', 'XPPX', 'XPPX', '.XX.'], bridge: 'X', palette: { X: '#B8304C', P: '#F07A9A' } },
  stars: { lens: ['..X..', '.XYX.', 'XYYYX', '.XYX.', 'X...X'], bridge: 'Y', palette: { X: '#C99A1E', Y: '#F6C445' } },
  aviators: { lens: ['YYYY', 'YKKY', 'YKKY', '.YY.'], bridge: 'Y', palette: { Y: '#C99A1E', K: '#3E5566' } },
  retro3d: { lens: ['XXXX', 'XRRX', 'XRRX', 'XXXX'], bridge: 'X', palette: { X: '#FFFFFF', R: '#D8433A' } },
  catEye: { lens: ['X..X', 'XX.X', 'X..X', '.XX.'], bridge: 'X', palette: { X: '#B8304C' } },
  monocle: { lens: ['.YY.', 'Y..Y', 'Y..Y', '.YY.'], bridge: '.', palette: { Y: '#C99A1E' }, one: 'right' },
  eyepatch: { lens: ['XXXX', 'XKKX', 'XKKX', '.XX.'], bridge: 'X', palette: { X: INK, K: '#1F1F26' }, one: 'left' },
  goggles: { lens: ['XXXX', 'XBBX', 'XBBX', 'XXXX'], bridge: 'O', palette: { X: INK, B: '#8FD3E8', O: '#E0614F' }, across: true },
  sleepmask: { lens: ['XXXX', 'XPPX', 'XPPX', 'XXXX'], bridge: 'P', palette: { X: INK, P: '#C9A4E8' }, across: true },
} satisfies Record<string, Lens>;

export type GlassesId = keyof typeof GLASSES;

/** The sitting frame's eyes: the middle of each clump of K pixels, left to right, in frame pixels. */
export function eyesOf(kind: CritterKind): { x: number; y: number }[] {
  const rows = FRAMES[kind].sit;
  const seen = new Set<string>();
  const eyes: { x: number; y: number }[] = [];
  rows.forEach((row, y) =>
    [...row].forEach((ch, x) => {
      if (ch !== 'K' || seen.has(`${x},${y}`)) return;
      // Flood the clump (K and its H shine, 4-neighbour).
      const stack = [[x, y]];
      const pts: number[][] = [];
      while (stack.length) {
        const [px, py] = stack.pop()!;
        const key = `${px},${py}`;
        if (seen.has(key) || !'KH'.includes(rows[py]?.[px] ?? '.')) continue;
        seen.add(key);
        pts.push([px, py]);
        stack.push([px + 1, py], [px - 1, py], [px, py + 1], [px, py - 1]);
      }
      const mid = (i: 0 | 1) => (Math.min(...pts.map((p) => p[i])) + Math.max(...pts.map((p) => p[i])) + 1) / 2;
      eyes.push({ x: mid(0), y: mid(1) });
    }),
  );
  return eyes.sort((a, b) => a.x - b.x);
}

/** Glasses fitted to an animal's eyes, as an overlay on its sitting frame. */
export function glassesFor(kind: CritterKind, id: GlassesId): Overlay {
  const g: Lens = GLASSES[id];
  let eyes = eyesOf(kind);
  if (g.one && eyes.length > 1) eyes = [g.one === 'left' ? eyes[0] : eyes[eyes.length - 1]];
  const lw = Math.max(...g.lens.map((r) => r.length));
  const lh = g.lens.length;
  const at = eyes.map((e) => ({ x: Math.round(e.x - lw / 2), y: Math.round(e.y - lh / 2) }));
  const x0 = Math.min(...at.map((a) => a.x));
  const y0 = Math.min(...at.map((a) => a.y));
  const x1 = Math.max(...at.map((a) => a.x)) + lw;
  const y1 = Math.max(...at.map((a) => a.y)) + lh;
  const grid = Array.from({ length: y1 - y0 }, () => Array.from({ length: x1 - x0 }, () => '.'));
  // The bridge first, on the lens's second row, so the lenses draw over its ends.
  if (at.length > 1 && g.bridge !== '.') {
    const by = Math.round((at[0].y + at[1].y) / 2) - y0 + (g.across ? 0 : 1);
    for (let x = at[0].x + lw - 1 - x0; x <= at[1].x - x0; x++) {
      grid[by][x] = g.bridge;
      if (g.across) {
        for (let dy = 1; dy < lh - 1; dy++) grid[by + dy][x] = g.bridge;
        grid[by + lh - 1][x] = 'X';
        grid[by][x] = 'X';
      }
    }
  }
  at.forEach((a) =>
    g.lens.forEach((row, dy) =>
      [...row].forEach((ch, dx) => {
        if (ch !== '.') grid[a.y - y0 + dy][a.x - x0 + dx] = ch;
      }),
    ),
  );
  return { rows: grid.map((r) => r.join('')), palette: g.palette, x: x0, y: y0 };
}

// ---------------------------------------------------------------------------
// Neckwear: a band across the neck (fitted to how wide the animal is there)
// and a charm hanging in the middle.
// ---------------------------------------------------------------------------

type Neck = { band: string[]; charm: string[]; palette: Record<string, string> };

export const NECKWEAR = {
  collar: { band: ['R'], charm: ['XYX', 'YWY', 'XYX'], palette: { X: INK, R: '#D8433A', Y: '#F6C445', W: '#FFE9A8' } },
  bell: { band: ['B'], charm: ['.XX.', 'XYYX', 'XYWX', '.XX.'], palette: { X: INK, B: '#4A7BD0', Y: '#F6C445', W: '#FFE9A8' } },
  bowtie: { band: [], charm: ['X.....X', 'XRX.XRX', 'XRRXRRX', 'XRX.XRX', 'X.....X'], palette: { X: INK, R: '#D8433A' } },
  blackTie: { band: [], charm: ['X.....X', 'XKX.XKX', 'XKKXKKX', 'XKX.XKX', 'X.....X'], palette: { X: INK, K: '#2B2B33' } },
  bandana: { band: ['R'], charm: ['XRRRRRX', '.XRWRX.', '..XRX..', '...X...'], palette: { X: INK, R: '#D8433A', W: '#FFFFFF' } },
  blueBandana: { band: ['B'], charm: ['XBBBBBX', '.XBWBX.', '..XBX..', '...X...'], palette: { X: INK, B: '#3D6FB8', W: '#FFFFFF' } },
  scarf: { band: ['RW', 'WR'], charm: ['XRX', 'XWX', 'XRX', 'XWX', 'X.X'], palette: { X: INK, R: '#D8433A', W: '#FFFFFF' } },
  greenScarf: { band: ['GY', 'YG'], charm: ['XGX', 'XYX', 'XGX', 'XYX', 'X.X'], palette: { X: INK, G: '#3E9A4E', Y: '#F6C445' } },
  lei: { band: ['PYB'], charm: ['.X.', 'XPX', '.X.'], palette: { X: INK, P: '#F07A9A', Y: '#F6C445', B: '#8FB8E8' } },
  pearls: { band: ['W.'], charm: ['.X.', 'XWX', '.X.'], palette: { X: '#B9B4AA', W: '#FFFFFF' } },
  medal: { band: ['B'], charm: ['.XBX.', 'XYYYX', 'XYWYX', 'XYYYX', '.XXX.'], palette: { X: INK, B: '#4A7BD0', Y: '#F6C445', W: '#FFE9A8' } },
  necktie: { band: [], charm: ['XRX', 'XRX', 'XRRX', 'XRRX', 'XRRX', '.XX.'].map((r) => r.padEnd(4, '.')), palette: { X: INK, R: '#D8433A' } },
  spiked: { band: ['K'], charm: ['X.X.X', 'XKKKX'], palette: { X: '#D7DCE2', K: '#2B2B33' } },
  locket: { band: ['Y.'], charm: ['.X.', 'XRX', 'XRX', '.X.'], palette: { X: '#C99A1E', Y: '#F6C445', R: '#E0614F' } },
  flower: { band: ['G'], charm: ['.X.X.', 'XPXPX', '.XYX.', 'XPXPX', '.X.X.'], palette: { X: INK, P: '#F49AB5', Y: '#F6C445', G: '#6DAE5A' } },
  ruff: { band: ['WX'], charm: ['X.X.X', 'XWWWX'], palette: { X: '#B9B4AA', W: '#FFFFFF' } },
  clover: { band: ['G'], charm: ['.XX.', 'XGGX', 'XGGX', '.XX.'], palette: { X: INK, G: '#3E9A4E' } },
  tag: { band: ['P'], charm: ['.X.', 'XYX', 'XYX', '.X.'], palette: { X: INK, P: '#F07A9A', Y: '#D7DCE2' } },
} satisfies Record<string, Neck>;

export type NeckwearId = keyof typeof NECKWEAR;

/** Where a collar sits on each animal's sitting frame (under the chin). The newer animals carry their own. */
export const NECK: Record<CritterKind, { x: number; y: number }> = {
  cat: { x: 13.5, y: 10 },
  dog: { x: 13, y: 10 },
  turtle: { x: 20, y: 13 },
  frog: { x: 13.5, y: 9 },
  leopard: { x: 13.5, y: 10 },
  bobcat: { x: 13.5, y: 10 },
  jaguar: { x: 13.5, y: 10 },
  ...(Object.fromEntries(Object.entries(MORE_ANIMALS).map(([k, a]) => [k, a.neck])) as Record<keyof typeof MORE_ANIMALS, { x: number; y: number }>),
};

/** Half the widest a band gets, in frame pixels. */
const NECK_HALF = 5;

/** Neckwear fitted to an animal: the band covers its neck row inside the outline, the charm hangs from the middle. */
export function neckwearFor(kind: CritterKind, id: NeckwearId): Overlay {
  const n: Neck = NECKWEAR[id];
  const rows = FRAMES[kind].sit;
  const at = NECK[kind];
  const y = Math.round(at.y);
  const cells: { x: number; y: number; ch: string }[] = [];
  n.band.forEach((pattern, dy) => {
    const row = rows[y + dy] ?? '';
    // The stretch of body around the neck's centre, inside its outline.
    let l = Math.floor(at.x);
    let r = Math.floor(at.x);
    // No wider than a neck (the turtle's sitting frame is mostly shell).
    while (l > 0 && row[l - 1] !== '.' && at.x - (l - 1) <= NECK_HALF) l--;
    while (r < row.length - 1 && row[r + 1] !== '.' && r + 1 - at.x <= NECK_HALF) r++;
    const inL = row[l] === 'X' || row[l - 1] === '.' ? l + 1 : l;
    const inR = row[r] === 'X' || row[r + 1] === '.' ? r - 1 : r;
    for (let x = inL; x <= inR; x++) {
      if (row[x] === 'X' && (row[x - 1] === '.' || row[x + 1] === '.')) continue;
      const ch = pattern[(x - l) % pattern.length];
      if (ch !== '.') cells.push({ x, y: y + dy, ch });
    }
  });
  const cw = Math.max(0, ...n.charm.map((r) => r.length));
  const cx = Math.round(at.x + 0.5 - cw / 2);
  const cy = y + Math.max(0, n.band.length - 1);
  n.charm.forEach((row, dy) => [...row].forEach((ch, dx) => ch !== '.' && cells.push({ x: cx + dx, y: cy + dy, ch })));
  if (!cells.length) return { rows: [], palette: n.palette, x: 0, y: 0 };
  const x0 = Math.min(...cells.map((c) => c.x));
  const y0 = Math.min(...cells.map((c) => c.y));
  const w = Math.max(...cells.map((c) => c.x)) - x0 + 1;
  const h = Math.max(...cells.map((c) => c.y)) - y0 + 1;
  const grid = Array.from({ length: h }, () => Array.from({ length: w }, () => '.'));
  cells.forEach((c) => (grid[c.y - y0][c.x - x0] = c.ch));
  return { rows: grid.map((r) => r.join('')), palette: n.palette, x: x0, y: y0 };
}

// ---------------------------------------------------------------------------
// Drawing an overlay
// ---------------------------------------------------------------------------

/** SVG path per palette letter, the same way frames and hats are drawn. */
export function overlayPaths(o: Overlay): Record<string, string> {
  const out: Record<string, string> = {};
  o.rows.forEach((row, y) =>
    [...row].forEach((ch, x) => {
      if (ch !== '.') out[ch] = `${out[ch] ?? ''}M${x} ${y}h1.03v1.03h-1.03z`;
    }),
  );
  return out;
}

/** Where an overlay goes, in points from the sprite's top-left, following the animal's size like hatPlacement. */
export function overlayPlacement(kind: CritterKind, o: Overlay, scale: number, facingLeft: boolean) {
  const w = Math.max(0, ...o.rows.map((r) => r.length));
  const { s, dx, dy } = spriteBox(kind, scale);
  return {
    left: dx + (facingLeft ? FRAME_W - o.x - w : o.x) * s,
    top: dy + o.y * s,
    width: w * s,
    height: o.rows.length * s,
    unit: s,
    flip: facingLeft,
  };
}

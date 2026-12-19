// Copied from pixel-pets (github.com/yobazy/pixel-pets/src/keepsakes.ts). Don't edit here: change pixel-pets, then run its sync.sh.
/**
 * Keepsakes (2026-11-10): little things a pet keeps, drawn in house in the
 * pets' style, for a shelf, a bed corner, a reward or a memory of a plan.
 * Each is a small letter grid like the hats ("." nothing, X outline, other
 * letters its palette), at most 12 by 12, to draw at the same pixel size as
 * the pet. What earns one, and where it shows, is up to each app.
 */

const INK = '#2A2320';

export type Keepsake = { label: string; rows: string[]; palette: Record<string, string> };

export const KEEPSAKES = {
  ticket: {
    label: 'Ticket stub',
    rows: ['XXXXXXXXXXX', 'XYYYYYYXYYX', '.XYRRRYYYX.', '.XYYYYYXYX.', 'XYYYYYYYYYX', 'XXXXXXXXXXX'],
    palette: { X: INK, Y: '#F6C445', R: '#D8433A' },
  },
  shell: {
    label: 'Seashell',
    rows: ['...XXXXX...', '..XPWPWPX..', '.XPWPWPWPX.', 'XPWPWPWPWPX', 'XPWPWPWPWPX', '.XPWPWPWPX.', '..XXXXXXX..', '...XPPPX...', '....XXX....'],
    palette: { X: '#8A4E3C', P: '#F2A48E', W: '#FCE3D6' },
  },
  feather: {
    label: 'Feather',
    rows: ['.......XX', '......XBX', '.....XBWX', '....XBWBX', '...XBWBX.', '..XBWBX..', '.XBWBX...', '.XWBX....', 'X.XX.....'],
    palette: { X: INK, B: '#4A7BD0', W: '#A9C8F0' },
  },
  acorn: {
    label: 'Acorn',
    rows: ['....X....', '...XGX...', '.XXBBBXX.', 'XBBBBBBBX', 'XXXXXXXXX', '.XNNNNNX.', '.XNWNNNX.', '..XNNNX..', '...XNX...', '....X....'],
    palette: { X: INK, B: '#7A4E2A', N: '#C8863F', W: '#E8B576', G: '#5E7A3A' },
  },
  clover: {
    label: 'Four-leaf clover',
    rows: ['.XX...XX.', 'XGGX.XGGX', 'XGLGXGLGX', '.XGGGGGX.', '..XGXGX..', '.XGGGGGX.', 'XGLGXGLGX', 'XGGX.XGGX', '.XX.X.XX.', '....X....'],
    palette: { X: '#1F4A22', G: '#3E9A4E', L: '#7CC86A' },
  },
  heartStone: {
    label: 'Heart pebble',
    rows: ['.XXX.XXX.', 'XGWGXGGGX', 'XGGGGGGGX', 'XGGGGGGSX', '.XGGGGSX.', '..XGGSX..', '...XSX...', '....X....'],
    palette: { X: '#3A3A40', G: '#A7AAB0', W: '#E2E4E8', S: '#86898F' },
  },
  star: {
    label: 'Gold star',
    rows: ['....X....', '...XYX...', '...XYX...', 'XXXYYYXXX', 'XYYYWYYYX', '.XYYYYYX.', '..XYYYX..', '.XYYXYYX.', '.XYX.XYX.', 'XXX...XXX'],
    palette: { X: '#8A6510', Y: '#F6C445', W: '#FFF0B0' },
  },
  moonRock: {
    label: 'Moon rock',
    rows: ['..XXXXX..', '.XGGGWGX.', 'XGDGGGGGX', 'XGGGGDGGX', 'XGGDGGGGX', '.XGGGGDX.', '..XXXXX..'],
    palette: { X: '#3A3A44', G: '#B9BCC8', D: '#8C90A0', W: '#E8EAF2' },
  },
  gem: {
    label: 'Gem',
    rows: ['.XXXXXXX.', 'XWBWBBWBX', 'XXXXXXXXX', '.XBWBBBX.', '..XBBBX..', '...XBX...', '....X....'],
    palette: { X: '#2A3F70', B: '#5C8FE0', W: '#BFD6FA' },
  },
  trophy: {
    label: 'Trophy',
    rows: ['XXXXXXXXXXX', 'XYXYYWYYXYX', 'XYXYYWYYXYX', '.XXYYYYYXX.', '...XYYYX...', '....XYX....', '....XYX....', '...XXXXX...', '..XBBBBBX..', '..XXXXXXX..'],
    palette: { X: '#6A4C10', Y: '#F6C445', W: '#FFF0B0', B: '#7A4E2A' },
  },
  rosette: {
    label: 'Rosette',
    rows: ['..XXXXX..', '.XBWBWBX.', 'XBWYYYWBX', 'XWYYWYYWX', 'XBYWYYYBX', 'XWBYYYBWX', '.XBWBWBX.', '..XXXXX..', '..XBXBX..', '.XBBXBBX.', '.XBX.XBX.', '.XX...XX.'],
    palette: { X: INK, B: '#3D6FB8', W: '#FFFFFF', Y: '#F6C445' },
  },
  medal: {
    label: 'Medal',
    rows: ['XRX.XBX', 'XRRXBBX', '.XRXBX.', '..XXX..', '.XYYYX.', 'XYYWYYX', 'XYWYYYX', 'XYYYYYX', '.XYYYX.', '..XXX..'],
    palette: { X: INK, R: '#D8433A', B: '#3D6FB8', Y: '#F6C445', W: '#FFF0B0' },
  },
  polaroid: {
    label: 'Polaroid',
    rows: ['XXXXXXXXX', 'XWWWWWWWX', 'XWBBBBBWX', 'XWBBBYBWX', 'XWBGGBBWX', 'XWGGGGGWX', 'XWWWWWWWX', 'XWWWWWWWX', 'XXXXXXXXX'],
    palette: { X: '#5A5A60', W: '#FFFFFF', B: '#8FC8EE', Y: '#F6C445', G: '#6DAE5A' },
  },
  frame: {
    label: 'Photo frame',
    rows: ['XXXXXXXXXX', 'XBBBBBBBBX', 'XBWWWWWWBX', 'XBWRRWRRBX', 'XBWRRRRRBX', 'XBWWRRRWBX', 'XBWWWRWWBX', 'XBBBBBBBBX', 'XXXXXXXXXX'],
    palette: { X: INK, B: '#B5814A', W: '#FFF6EC', R: '#E0614F' },
  },
  letter: {
    label: 'Love letter',
    rows: ['XXXXXXXXXXX', 'XXWWWWWWWXX', 'XWXWWWWWXWX', 'XWWXXRXXWWX', 'XWWWRRRWWWX', 'XWWWWRWWWWX', 'XXXXXXXXXXX'],
    palette: { X: '#8A7A66', W: '#FFF6EC', R: '#D8433A' },
  },
  snowGlobe: {
    label: 'Snow globe',
    rows: ['..XXXXX..', '.XBWBBBX.', 'XBBBBWBBX', 'XBWBGBBBX', 'XBBGGGBWX', 'XBBBNBBBX', '.XWWWWWX.', '.XXXXXXX.', 'XRRRRRRRX', 'XXXXXXXXX'],
    palette: { X: INK, B: '#BFE0F5', W: '#FFFFFF', G: '#3E9A4E', N: '#7A4E2A', R: '#D8433A' },
  },
  balloon: {
    label: 'Balloon',
    rows: ['..XXXX..', '.XRRRRX.', 'XRWRRRRX', 'XRWRRRRX', 'XRRRRRRX', '.XRRRRX.', '..XRRX..', '...XX...', '....X...', '...X....', '....X...', '...X....'],
    palette: { X: INK, R: '#E0614F', W: '#FFB3A8' },
  },
  teddy: {
    label: 'Teddy',
    rows: ['.XX...XX.', 'XBBXXXBBX', 'XBBBBBBBX', '.XBKBKBX.', '.XBBWBBX.', '..XBBBX..', '.XBBWBBX.', 'XBXWWWXBX', '.XBBXBBX.', '.XXX.XXX.'],
    palette: { X: '#3A2414', B: '#B5814A', W: '#E8C8A0', K: '#1B2233' },
  },
  pinecone: {
    label: 'Pinecone',
    rows: ['...XGX...', '..XBBBX..', '.XBDBDBX.', '.XDBDBDX.', 'XBDBDBDBX', 'XDBDBDBDX', '.XBDBDBX.', '.XDBDBDX.', '..XBDBX..', '...XXX...'],
    palette: { X: '#2E1C0E', B: '#9A6B3F', D: '#6A4424', G: '#5E7A3A' },
  },
  mushroom: {
    label: 'Mushroom',
    rows: ['..XXXXX..', '.XRRWRRX.', 'XRWRRRRRX', 'XRRRRRWRX', 'XXXXXXXXX', '..XWWWX..', '..XWWWX..', '..XWWWX..', '...XXX...'],
    palette: { X: INK, R: '#D8433A', W: '#FFF6EC' },
  },
  key: {
    label: 'Old key',
    rows: ['.XXX......', 'XY.YX.....', 'X...XXXXXX', 'XY.YYYYYYX', '.XXXXXYXYX', '......X.X.'],
    palette: { X: '#6A4C10', Y: '#E0B040' },
  },
  locket: {
    label: 'Locket',
    rows: ['...X.X...', '....X....', '...XYX...', '..XYYYX..', '.XYRYRYX.', 'XYYRRRYYX', '.XYYRYYX.', '..XYYYX..', '...XXX...'],
    palette: { X: '#6A4C10', Y: '#F6C445', R: '#E0614F' },
  },
  coin: {
    label: 'Lucky coin',
    rows: ['..XXXXX..', '.XYYYYYX.', 'XYWXYXYYX', 'XYYXXXYYX', 'XYYYXYYYX', 'XYYYXYYYX', '.XYYYYYX.', '..XXXXX..'],
    palette: { X: '#6A4C10', Y: '#F6C445', W: '#FFF0B0' },
  },
  compass: {
    label: 'Compass',
    rows: ['....X....', '...XYX...', '..XXXXX..', '.XWWRWWX.', 'XWWWRWWWX', 'XWWWYWWWX', 'XWWWBWWWX', '.XWWBWWX.', '..XXXXX..'],
    palette: { X: '#6A4C10', Y: '#E0B040', W: '#FFF6EC', R: '#D8433A', B: '#3D6FB8' },
  },
  map: {
    label: 'Treasure map',
    rows: ['XXXXXXXXXXX', 'XPPPPPPPPPX', 'XPDDPPPPXPX', 'XPPPDPPPPPX', 'XPPPPDDPXPX', 'XPPPPPPDRPX', 'XPPPPPPPPPX', 'XXXXXXXXXXX'],
    palette: { X: '#6A4C2A', P: '#F1DEB0', D: '#B5814A', R: '#D8433A' },
  },
  bottle: {
    label: 'Message in a bottle',
    rows: ['.........XX.', '........XNX.', '.XXXXXXXGX..', 'XGGGGGGGGX..', 'XGWWWWGGX...', 'XGGGGGGGGX..', '.XXXXXXXXX..'],
    palette: { X: '#1F4A40', G: '#8FD3C0', W: '#FFF6EC', N: '#B5814A' },
  },
  crane: {
    label: 'Paper crane',
    rows: ['.X.......', 'XRX....X.', '.XRX..XRX', '..XRXXRRX', '.XRRRRRX.', 'XRRRWRX..', '.XXXXXX..'],
    palette: { X: INK, R: '#E0614F', W: '#FFB3A8' },
  },
  candle: {
    label: 'Candle',
    rows: ['...X...', '..XYX..', '..XOX..', '...X...', '.XXXXX.', '.XWWPX.', '.XWWPX.', '.XWWPX.', 'XXXXXXX', 'XBBBBBX', '.XXXXX.'],
    palette: { X: INK, Y: '#FFE27A', O: '#F08A2B', W: '#FFF6EC', P: '#E8D8C4', B: '#B5814A' },
  },
  cassette: {
    label: 'Mixtape',
    rows: ['XXXXXXXXXXX', 'XRRRRRRRRRX', 'XRWWWWWWWRX', 'XRWXWWWXWRX', 'XRWWWWWWWRX', 'XRRXXXXXRRX', 'XXXXXXXXXXX'],
    palette: { X: INK, R: '#D8433A', W: '#FFF6EC' },
  },
  bracelet: {
    label: 'Friendship bracelet',
    rows: ['..XXXXX..', '.XRYBGPX.', 'XPX...XRX', 'XGX...XYX', 'XBX...XBX', '.XYRPGBX.', '..XXXXX..'],
    palette: { X: INK, R: '#E0614F', Y: '#F6C445', B: '#4A7BD0', G: '#6DAE5A', P: '#F49AB5' },
  },
  fortune: {
    label: 'Fortune cookie',
    rows: ['...XXXX...', '..XCCCCX..', '.XCCCCCCX.', 'XCCCXXCCCX', 'XCCX..XCCX', 'XCWWWWWWWX', '.XXXXXXXX.'],
    palette: { X: '#6A4424', C: '#E8B576', W: '#FFFFFF' },
  },
  sandDollar: {
    label: 'Sand dollar',
    rows: ['..XXXXX..', '.XSSSSSX.', 'XSSSDSSSX', 'XSDSDSDSX', 'XSSDDDSSX', 'XSDSSSDSX', '.XSSSSSX.', '..XXXXX..'],
    palette: { X: '#8A7A5A', S: '#EFE3C4', D: '#B8A47A' },
  },
  marble: {
    label: 'Marble',
    rows: ['.XXXX.', 'XWBBGX', 'XBGBBX', 'XBBGBX', 'XGBBBX', '.XXXX.'],
    palette: { X: '#1F3A60', W: '#FFFFFF', B: '#8FC8EE', G: '#4A7BD0' },
  },
  pressedFlower: {
    label: 'Pressed flower',
    rows: ['XXXXXXXXX', 'XWWWWWWWX', 'XWWPWPWWX', 'XWPPYPPWX', 'XWWPWPWWX', 'XWWWGWWWX', 'XWWGGWWWX', 'XWWWGWWWX', 'XXXXXXXXX'],
    palette: { X: '#8A7A66', W: '#FFF6EC', P: '#F49AB5', Y: '#F6C445', G: '#6DAE5A' },
  },
  seaGlass: {
    label: 'Sea glass',
    rows: ['.XXXX..', 'XGWGGX.', 'XGGGGGX', '.XGGGGX', '..XXXX.'],
    palette: { X: '#1F5A50', G: '#8FD3C0', W: '#DDF5EE' },
  },
  paperBoat: {
    label: 'Paper boat',
    rows: ['....X.....', '...XWX....', '..XWWWX...', '.XWWWWWX..', 'XXXXXXXXXX', 'XWWWWWWWWX', '.XWWWWWWX.', '..XXXXXX..'],
    palette: { X: '#5A6B7C', W: '#FFFFFF' },
  },
  kite: {
    label: 'Kite',
    rows: ['...X....', '..XRX...', '.XRRYX..', 'XRRRYYX.', '.XRRYX..', '..XRX...', '...X....', '....X...', '...X.X..', '....X...'],
    palette: { X: INK, R: '#E0614F', Y: '#F6C445' },
  },
  postcard: {
    label: 'Postcard',
    rows: ['XXXXXXXXXXX', 'XWWWWWWXRRX', 'XWDDDWWXRRX', 'XWWWWWWXXXX', 'XWDDDDWWWWX', 'XWDDDWWWWWX', 'XXXXXXXXXXX'],
    palette: { X: '#5A5A60', W: '#FFF6EC', D: '#9AA3AD', R: '#D8433A' },
  },
  cupcake: {
    label: 'Cupcake',
    rows: ['....X....', '...XRX...', '..XWWWX..', '.XWPWWPX.', 'XWWWWPWWX', 'XXXXXXXXX', '.XBDBDBX.', '.XBDBDBX.', '..XXXXX..'],
    palette: { X: INK, R: '#D8433A', W: '#FFE6EC', P: '#F49AB5', B: '#E8B576', D: '#C8863F' },
  },
  snowflake: {
    label: 'Snowflake',
    rows: ['X...X...X', '.X..X..X.', '..XWWWX..', '..WXWXW..', 'XXWWXWWXX', '..WXWXW..', '..XWWWX..', '.X..X..X.', 'X...X...X'],
    palette: { X: '#4A7BD0', W: '#DCEBFA' },
  },
  lantern: {
    label: 'Paper lantern',
    rows: ['...XYX...', '.XXXXXXX.', 'XRORORORX', 'XRORYRORX', 'XRORORORX', '.XXXXXXX.', '...XYX...', '....X....'],
    palette: { X: INK, R: '#D8433A', O: '#F08A2B', Y: '#F6C445' },
  },
  dice: {
    label: 'Lucky die',
    rows: ['XXXXXXX', 'XWWWWWX', 'XWKWWWX', 'XWWKWWX', 'XWWWKWX', 'XWWWWWX', 'XXXXXXX'],
    palette: { X: INK, W: '#FFFFFF', K: '#1B2233' },
  },
  yarn: {
    label: 'Ball of yarn',
    rows: ['..XXXXX...', '.XPDPPDX..', 'XPPDPDPPX.', 'XDPPDPPDX.', 'XPDPPDPPX.', '.XPPDPPX..', '..XXXXX.X.', '.......X.X'],
    palette: { X: INK, P: '#F49AB5', D: '#D8708C' },
  },
  bone: {
    label: 'Bone',
    rows: ['.XX.....XX.', 'XWWX...XWWX', 'XWWWXXXWWWX', '.XWWWWWWWX.', 'XWWWXXXWWWX', 'XWWX...XWWX', '.XX.....XX.'],
    palette: { X: '#6B6B67', W: '#FFF6EC' },
  },
  fish: {
    label: 'Toy fish',
    rows: ['....XXXX...', 'X..XBBBBX..', 'XXXBWBBKBX.', 'XBBBBBBBBBX', 'XXXBBBBBBX.', 'X..XBBBBX..', '....XXXX...'],
    palette: { X: '#1F3A60', B: '#8FC8EE', W: '#FFFFFF', K: '#1B2233' },
  },
  // For any chills' quick-pick chill emoji that had no keepsake yet (2026-11-11).
  mug: {
    label: 'Coffee mug',
    rows: ['..S..S....', '...S..S...', 'XXXXXXXX..', 'XCCCCCCX..', 'XMMMMMMXXX', 'XGGGGGGX.X', 'XMMMMMMX.X', 'XMMMMMMXXX', 'XMMMMMMX..', '.XXXXXX...'],
    palette: { X: INK, S: '#C9C2B8', C: '#6B4226', M: '#FFF6EC', G: '#3F5A34' },
  },
  pizza: {
    label: 'Pizza slice',
    rows: ['XXXXXXXXXXX', 'XBBBBBBBBBX', '.XYYRYYYYX.', '.XYYYYYRYX.', '..XYRYYYX..', '..XYYYYYX..', '...XYYRX...', '...XYYYX...', '....XYX....', '.....X.....'],
    palette: { X: INK, B: '#D9A05B', Y: '#F6C445', R: '#D8433A' },
  },
  pint: {
    label: 'Pint glass',
    rows: ['.XXXXXX.', 'XWWWWWWX', 'XWWWWWWX', 'XAAAAAAX', 'XAHAAAAX', 'XAHAAAAX', '.XAAAAX.', '.XAAAAX.', '.XXXXXX.'],
    palette: { X: INK, W: '#FFF6EC', A: '#E8A33A', H: '#F6D27A' },
  },
  controller: {
    label: 'Game controller',
    rows: ['..XXXXXXXX..', '.XGGGGGGGGX.', 'XGGWGGGGRGGX', 'XGWWWGGRGBGX', 'XGGWGGGGBGGX', 'XGGGXXXXGGGX', '.XXX....XXX.'],
    palette: { X: INK, G: '#5C6470', W: '#FFFFFF', R: '#D8433A', B: '#4A7BD0' },
  },
  paintbrush: {
    label: 'Paintbrush',
    rows: ['.......XX.', '......XHHX', '.....XHHX.', '....XHHX..', '...XSSX...', '..XSSX....', '.XPPX.....', 'XPPX......', 'XPX.......', 'XX........'],
    palette: { X: INK, H: '#C8863F', S: '#B9BCC8', P: '#4A7BD0' },
  },
  book: {
    label: 'Little book',
    rows: ['XXXXXXXXX', 'XRRRRRRRX', 'XRWWWWWRX', 'XRRRRRRRX', 'XRRRRRRRX', 'XRRRRRRRX', 'XPPPPPPPX', 'XXXXXXXXX'],
    palette: { X: INK, R: '#3D6FB8', W: '#F6C445', P: '#FFF6EC' },
  },
  basketball: {
    label: 'Basketball',
    rows: ['..XXXXX..', '.XOOKOOX.', 'XOOOKOOOX', 'XKOOKOOKX', 'XOKKKKKOX', 'XKOOKOOKX', 'XOOOKOOOX', '.XOOKOOX.', '..XXXXX..'],
    palette: { X: INK, O: '#E8782B', K: '#3A2418' },
  },
  shoppingBag: {
    label: 'Shopping bag',
    rows: ['...XXX...', '..X...X..', '..X...X..', 'XXXXXXXXX', 'XPPPPPPPX', 'XPPPPPPPX', 'XPPWWPPPX', 'XPPPPPPPX', 'XPPPPPPPX', 'XXXXXXXXX'],
    palette: { X: INK, P: '#F49AB5', W: '#FFFFFF' },
  },
} satisfies Record<string, Keepsake>;

export type KeepsakeId = keyof typeof KEEPSAKES;

/** SVG path per palette letter, the same way frames and hats are drawn. */
export function keepsakePaths(k: Keepsake): Record<string, string> {
  const out: Record<string, string> = {};
  k.rows.forEach((row, y) =>
    [...row].forEach((ch, x) => {
      if (ch !== '.') out[ch] = `${out[ch] ?? ''}M${x} ${y}h1.03v1.03h-1.03z`;
    }),
  );
  return out;
}

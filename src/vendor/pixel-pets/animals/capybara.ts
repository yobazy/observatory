// Copied from pixel-pets (github.com/yobazy/pixel-pets/src/animals/capybara.ts). Don't edit here: change pixel-pets, then run its sync.sh.
import type { Animal, FrameSet } from '../frames.ts';

/**
 * The capybara (2026-11-10): a barrel of a body on short legs, a long face with
 * a blunt square snout (D nose pad, X nostrils), tiny round ears and small eyes.
 * Slow, calm, no toys: it just vibes.
 */

/** Overlay rows onto a frame at (x, y); spaces leave what's there. */
function paint(rows: string[], x: number, y: number, art: string[]): string[] {
  const out = rows.map((r) => [...r]);
  art.forEach((line, dy) => [...line].forEach((ch, dx) => {
    if (ch !== ' ') out[y + dy][x + dx] = ch;
  }));
  return out.map((r) => r.join(''));
}

/** The face, 11 wide: ears, brow, eyes, cheeks, nose pad, nostrils, mouth (no chin line). */
const HEAD = [
  '.XX.....XX.',
  'XEOXXXXXOEX',
  'XOOOOOOOOOX',
  'XOKKOOOKKOX',
  'XOKHOOOKHOX',
  'XSOOOOOOOSX',
  'XODDDDDDDOX',
  'XODXDDDXDOX',
  'XSOOOXOOOSX',
];
const SHUT = ['XOOOOOOOOOX', 'XOKKOOOKKOX'];

const sit = [
  '...........................',
  ...HEAD.map((r) => `........${r}........`),
  '.......XXXXXXXXXXXXX.......',
  '......XOOSSSSSSSSSOOX......',
  '.....XOOOOOWWWWWOOOOOX.....',
  '....XOOOOOOWWWWWOOOOOOX....',
  '....XOOOOOOWWWWWOOOOOOX....',
  '....XSOOOXOOWWWOOXOOOSX....',
  '....XSOOOXDDXSXDDXOOOSX....',
  '....XXXXXXXXXXXXXXXXXXX....',
];

/** Side-on barrel body with the head facing you at the front; rows 14+ are the legs. */
const body = [
  '...........................',
  `...............${HEAD[0]}.`,
  `...............${HEAD[1]}.`,
  `...............${HEAD[2]}.`,
  `....XXXXXXXXXXX${HEAD[3]}.`,
  `..XXOOOOOOOOOOO${HEAD[4]}.`,
  `.XOOOOOOOOOOOOO${HEAD[5]}.`,
  `.XOOOOOOOOOOOOO${HEAD[6]}.`,
  `.XOOOOOOOOOOOOO${HEAD[7]}.`,
  `.XOOOOOOOOOOOOO${HEAD[8]}.`,
  '.XOOOOOOOOOOOOOOXXXXXXXXX..',
  '.XOOOOOOOOOOOOOOOOX........',
  '.XOOOOOOOOOOOOOOOOX........',
  '.XSSSSSSSSSSSSSSSSX........',
];

const stand = [
  ...body,
  '..XDDXDDXXXXXDDXDDX........',
  '..XDDXDDX...XDDXDDX........',
  '..XDDXDDX...XDDXDDX........',
  '...XX.XX.....XX.XX.........',
];

/** Legs splayed: far legs back, near legs forward. */
const walkA = [
  ...body,
  '..XDDXDDXXXXXDDXDDX........',
  '.XDDX.XDDX.XDDX.XDDX.......',
  '.XDDX.XDDX.XDDX.XDDX.......',
  '..XX...XX...XX...XX........',
];

/** Near legs lifted mid-step. */
const walkB = [
  ...body,
  '..XDDXDDXXXXXDDXDDX........',
  '..XDDXDDX...XDDXDDX........',
  '..XDDXXXX...XDDXXXX........',
  '...XX........XX............',
];

/** A front foot up and forward: a curious little prod. */
const pounce = [
  ...body,
  '..XDDXDDXXXXXDDXDDDX.......',
  '..XDDXDDX...XDDXXDDX.......',
  '..XDDXDDX...XDDX.XXX.......',
  '...XX.XX.....XX............',
];

/** A totally relaxed loaf, chin on the ground, eyes shut. */
const sleep = [
  '...........................',
  '...........................',
  '...........................',
  '...........................',
  '...........................',
  '...........................',
  '...........................',
  `...............${HEAD[0]}.`,
  `...............${HEAD[1]}.`,
  `....XXXXXXXXXXX${HEAD[2]}.`,
  `..XXOOOOOOOOOOO${SHUT[0]}.`,
  `.XOOOOOOOOOOOOO${SHUT[1]}.`,
  `.XOOOOOOOOOOOOO${HEAD[5]}.`,
  `.XOOOOOOOOOOOOO${HEAD[6]}.`,
  `.XOOOOOOOOOOOOO${HEAD[7]}.`,
  `.XSSSSSSSSSSSSO${HEAD[8]}.`,
  '.XDDDSSSSSSDDDDOXXXXXXXXX..',
  '..XXXXXXXXXXXXXXX..........',
];

/** Play-bow: rump up at the back, front legs flat along the ground under the chin. */
const stretch = [
  '...........................',
  '...........................',
  '...........................',
  '...........................',
  '..XXXX.....................',
  '.XOOOOXX...................',
  `.XOOOOOOXX.....${HEAD[0]}.`,
  `.XOOOOOOOOXX...${HEAD[1]}.`,
  `.XOOOOOOOOOOXXX${HEAD[2]}.`,
  `.XOOOOOOOOOOOOO${HEAD[3]}.`,
  `.XOOOOOOOOOOOOO${HEAD[4]}.`,
  `.XDDXDDXSOOOOOO${HEAD[5]}.`,
  `.XDDXDDXXXSOOOO${HEAD[6]}.`,
  `.XDDXDDX..XXSOO${HEAD[7]}.`,
  `.XDDXDDX...XXSS${HEAD[8]}.`,
  '.XDDXDDX..XXXXXDDDDDDDDDDDX',
  '.XDDXDDX..XDDDDDDDDDDDDDDDX',
  '..XX.XX...XXXXXXXXXXXXXXXX.',
];

const frames: FrameSet = {
  stand,
  walkA,
  walkB,
  sit,
  blink: paint(sit, 8, 4, SHUT),
  pounce,
  sleep,
  // A paw up to the cheek, eyes shut in bliss; then a wipe down over the snout, tongue out.
  groomA: paint(paint(sit, 8, 4, SHUT), 14, 5, [
    '    XXX',
    '    DDDX',
    '    DDDX',
    '    XOOX',
    '    XOOX',
    '    XOOX',
    '     OOX',
    '',
    '',
    '',
    '',
    'SSS',
  ]),
  groomB: paint(paint(sit, 8, 4, SHUT), 13, 6, [
    '    XXXX',
    '    DDDDX',
    '    DDDDX',
    'P   XXOOX',
    '      OOX',
    '      OOX',
    '',
    '',
    '',
    '',
    ' SSS',
  ]),
  stretch,
  lookUp: paint(sit, 8, 3, ['XOKKOOOKKOX', 'XOKHOOOKHOX', 'XOOOOOOOOOX']),
};

export const CAPYBARA: Animal = {
  about: 'A calm capybara (2026-11-10): a barrel body on short legs, a long face with a blunt square snout and dark nose pad, tiny round ears and small eyes; it never chases anything.',
  frames,
  coats: [
    { id: 'classic', label: 'Classic brown', O: '#A0714A', D: '#5E4130', W: '#C49A72', S: '#8A603D', X: '#3A2616' },
    { id: 'golden', label: 'Golden', O: '#C8955A', D: '#7A5232', W: '#E2BC8A', S: '#AD7F4B', X: '#4A3219' },
    { id: 'dusty', label: 'Dusty', O: '#9A8571', D: '#54463A', W: '#BFAE9A', S: '#847161', X: '#352B22' },
    { id: 'chocolate', label: 'Dark chocolate', O: '#6E4A32', D: '#3C2A1C', W: '#92694A', S: '#5D3E29', X: '#22160D' },
    { id: 'hot_spring', label: 'Hot spring', O: '#B9764A', D: '#6E3E25', W: '#DDA27A', S: '#9F6440', X: '#45261A' },
  ],
  size: 1.15,
  pace: 0.6,
  toy: null,
  head: { x: 13.5, top: 3 },
  face: { x: 13.5, y: 4.5 },
  neck: { x: 13.5, y: 10 },
};

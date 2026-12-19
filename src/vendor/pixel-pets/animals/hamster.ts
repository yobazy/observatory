// Copied from pixel-pets (github.com/yobazy/pixel-pets/src/animals/hamster.ts). Don't edit here: change pixel-pets, then run its sync.sh.
import type { Animal, FrameSet } from '../frames.ts';

/**
 * The hamster (2026-11-10): a round ball with no neck and no tail, small round
 * ears with pink insides, puffy white cheeks (W) and tiny feet. D is the stripe
 * down its back and the patch on its forehead: the dorsal stripe of a winter
 * white, the black of a panda, a deeper tone on the rest.
 */

/** Swap rows of a frame by index: `{ 5: '...' }`. */
function withRows(rows: string[], swaps: Record<number, string>): string[] {
  return rows.map((row, y) => swaps[y] ?? row);
}

const STAND = [
  '...........................',
  '...........................',
  '...........................',
  '...............XX.....XX...',
  '..............XEOXXXXXOEX..',
  '..............XOOODDDOOOX..',
  '.......XXXXXXXXOKKOOOKKOX..',
  '.....XXDDDDDDDXOKHOOOKHOX..',
  '....XOODDDDDDOXOOOWPWOOOX..',
  '...XOOOOOOOOOOXSWWWWWWWSX..',
  '..XOOOOOOOOOOOOXSWWWWWSX...',
  '..XOOOOOOOOOOOOOXXXXXXX....',
  '.XOOOOOOOOOOOOOOWWWX.......',
  '.XOOOOOOOOOOOOOWWWWX.......',
  '.XSOOOOOOOOOOOWWWWSX.......',
  '..XSSSSSSSSSSSSSSSX........',
  '...XXWWXXXXXXXXWWXX........',
  '.....XX........XX..........',
];

const SIT = [
  '...........................',
  '...........................',
  '........XX.......XX........',
  '.......XEOX.....XOEX.......',
  '.......XEOXXXXXXXOEX.......',
  '.......XOOOODDDOOOOX.......',
  '.......XOOKKOOOKKOOX.......',
  '.......XOOKHOOOKHOOX.......',
  '......XOOOOOWPWOOOOOX......',
  '......XSWWWWWWWWWWWSX......',
  '.....XOOOSXXWWWXXSOOOX.....',
  '....XOOOOXWWXWXWWXOOOOX....',
  '....XOOOOOXXWWWXXOOOOOX....',
  '...XOOOOOOWWWWWWWOOOOOOX...',
  '...XOOOOOOWWWWWWWOOOOOOX...',
  '...XSOOOOOOWWWWWOOOOOOSX...',
  '....XWWWXSSSSSSSSSXWWWX....',
  '.....XXXXXXXXXXXXXXXXX.....',
];

const frames: FrameSet = {
  stand: STAND,
  // Tiny feet scurrying under a round body.
  walkA: withRows(STAND, {
    16: '...XWWXXXXXXXXXXWWX........',
    17: '....XX..........XX.........',
  }),
  walkB: withRows(STAND, {
    16: '...XXXWWXXXXXXWWXX.........',
    17: '......XX......XX...........',
  }),
  sit: SIT,
  blink: withRows(SIT, {
    6: '.......XOOOOOOOOOOOX.......',
    7: '.......XOOKKOOOKKOOX.......',
  }),
  // Batting at something low with a front paw.
  pounce: withRows(STAND, {
    14: '.XSOOOOOOOOOOOWWWWSXXXX....',
    15: '..XSSSSSSSSSSSSSSSOOOWWX...',
    16: '...XXWWXXXXXXXXXXXXXXXX....',
    17: '.....XX....................',
  }),
  // Curled up in a ball, ears and nose just showing.
  sleep: [
    '...........................',
    '...........................',
    '...........................',
    '...........................',
    '...........................',
    '...........................',
    '...........................',
    '..............XX....XX.....',
    '........XXXXXXEOXXXXOEX....',
    '......XXDDDDDDOOOOOOOOOX...',
    '....XXODDDDDDOOOOOOOOOOX...',
    '...XOOOOOOOOOOOOKKOOOKKOX..',
    '..XOOOOOOOOOOOOOOOWPWOOOX..',
    '..XOOOOOOOOOOOOOOSWWWWWSX..',
    '..XOOOOOOOOOOOOOOOSWWWSX...',
    '..XSSSSSSSSSSSSSSSSSSXX....',
    '...XXSSSSSSSSSSSSSSXX......',
    '.....XXXXXXXXXXXXXX........',
  ],
  // Both paws up to the mouth, then up over the face.
  groomA: withRows(SIT, {
    6: '.......XOOOOOOOOOOOX.......',
    7: '.......XOOKKOOOKKOOX.......',
    9: '......XSOXWWXWXWWXOSX......',
    11: '....XOOOOOWWWWWWWOOOOOX....',
    12: '....XOOOOOWWWWWWWOOOOOX....',
  }),
  groomB: withRows(SIT, {
    6: '.......XOOOOOOOOOOOX.......',
    7: '.......XOOKKOOOKKOOX.......',
    8: '......XOXWWXWPWXWWXOX......',
    9: '......XSWXXWWWWWXXWSX......',
    10: '.....XOOOSWWWWWWWSOOOX.....',
    11: '....XOOOOOWWWWWWWOOOOOX....',
    12: '....XOOOOOWWWWWWWOOOOOX....',
  }),
  // A long yawning stretch: rump back, paws out front.
  stretch: [
    '...........................',
    '...........................',
    '...........................',
    '...........................',
    '...........................',
    '...........................',
    '...........................',
    '.................XX.....XX.',
    '..XXXXXX........XEOXXXXXOEX',
    '.XDDDDDDXXX.....XOOODDDOOOX',
    '.XODDDDDDDDXXX..XOKKOOOKKOX',
    '.XOOOOOODDDDDDXXXOKHOOOKHOX',
    '.XOOOOOOOOOOOOOOXOOOWPWOOOX',
    '.XOOXSSSSSSSSSSSXSWWWWWWWSX',
    '.XOOXXXXXXOOOOOOXXSWWWWWSX.',
    '.XOOX.....XOOOOOOOOOOOOWWX.',
    '.XWWWX....XSSSSSSSSSSSSWWX.',
    '..XXX.....XXXXXXXXXXXXXXX..',
  ],
  lookUp: withRows(SIT, {
    5: '.......XOOKKODOKKOOX.......',
    6: '.......XOOKHOOOKHOOX.......',
    7: '.......XOOOOOOOOOOOX.......',
  }),
};

export const HAMSTER: Animal = {
  about: 'A hamster (2026-11-10): a round little ball with small pink-lined ears, puffy white cheeks, tiny feet and no tail to speak of.',
  frames,
  coats: [
    { id: 'golden', label: 'Golden', O: '#E3A55B', D: '#C9853E', W: '#FFF3E2', S: '#C38A4A', X: '#5A3415' },
    { id: 'panda', label: 'Panda', O: '#F7F5F0', D: '#2B2B33', W: '#FFFFFF', S: '#D2CEC6', X: '#1A1A20' },
    { id: 'winter_white', label: 'Winter white', O: '#C9CBCF', D: '#6E737B', W: '#FFFFFF', S: '#A9ACB2', X: '#3A3D42' },
    { id: 'cinnamon', label: 'Cinnamon', O: '#D99A5E', D: '#BC7F48', W: '#F7E3CC', S: '#B88250', X: '#5C3A1E' },
    { id: 'black_bear', label: 'Black bear', O: '#2A2A31', D: '#1C1C22', W: '#D8CFC4', S: '#44444C', X: '#0B0B0E' },
    { id: 'robo', label: 'Roborovski', O: '#D8B98A', D: '#C2A070', W: '#FFF8EE', S: '#BCA079', X: '#5A4630' },
    { id: 'teddy', label: 'Teddy cream', O: '#F0DDB8', D: '#E2C795', W: '#FFF9EE', S: '#CDBC9C', X: '#6A5838' },
  ],
  size: 0.62,
  pace: 0.9,
  toy: 'ball',
  head: { x: 13.5, top: 5 },
  face: { x: 13.5, y: 6.5 },
  neck: { x: 13.5, y: 10 },
};

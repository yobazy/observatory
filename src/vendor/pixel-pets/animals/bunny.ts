// Copied from pixel-pets (github.com/yobazy/pixel-pets/src/animals/bunny.ts). Don't edit here: change pixel-pets, then run its sync.sh.
import type { Animal, FrameSet } from '../frames.ts';

/**
 * The bunny (2026-11-10): long upright ears with pink insides, a round body,
 * a white cotton tail (W) and big hind feet (W). It hops like the frog:
 * `stand` is the crouch between hops and `walkB` the stretched-out leap.
 * D is a blaze up the forehead and a band over the shoulders, which is the
 * white collar and blaze of a Dutch rabbit and quiet tone on the other coats.
 */

/** Swap rows of a frame by index: `{ 5: '...' }`. */
function withRows(rows: string[], swaps: Record<number, string>): string[] {
  return rows.map((row, y) => swaps[y] ?? row);
}

const STAND = [
  '...............XXX...XXX...',
  '..............XOOOX.XOOOX..',
  '..............XOEOX.XOEOX..',
  '..............XOEOX.XOEOX..',
  '..............XOEOXXXOEOX..',
  '..............XOOOODOOOOX..',
  '........XXXXXXXOKKODOKKOX..',
  '......XXOOODDOXOKHODOKHOX..',
  '.....XOOOOODDOXSOOWPWOOSX..',
  '..XXXOOOOOODDOOXSOWWWOSX...',
  '.XWWXOOOOOODDOOOXXXXXXX....',
  '.XWWXOOOOOODDOOOOWWX.......',
  '..XXXOOOOOODDOOOOWWX.......',
  '...XOOOOOOODDOOOOWWX.......',
  '...XSSSSSSSSSSSSSSSX.......',
  '...XOOOOOOOXXXXXXOOX.......',
  '..XWWWWWWWWX.....XWWX......',
  '...XXXXXXXX.......XX.......',
];

const SIT = [
  '.........XXX...XXX.........',
  '........XOOOX.XOOOX........',
  '........XOEOX.XOEOX........',
  '........XOEOX.XOEOX........',
  '........XOEOXXXOEOX........',
  '........XOOOODOOOOX........',
  '........XOKKODOKKOX........',
  '........XOKHODOKHOX........',
  '........XSOOWPWOOSX........',
  '.........XSOWWWOSX.........',
  '........XDDDWWWDDDX........',
  '.......XOOOOWWWOOOOX.......',
  '......XOOOOWWWWWOOOOX......',
  '......XOOOOWWWWWOOOOX......',
  '......XOOOOWWWWWOOOOX......',
  '......XSOOOOWWWOOOOSX......',
  '.....XWWWWXSSSSSXWWWWX.....',
  '......XXXXXXXXXXXXXXX......',
];

const frames: FrameSet = {
  stand: STAND,
  // A small step: the front paw reaches on.
  walkA: withRows(STAND, {
    15: '...XOOOOOOOXXXXXXXOOX......',
    16: '..XWWWWWWWWX......XWWX.....',
    17: '...XXXXXXXX........XX......',
  }),
  // Mid-leap: stretched out, hind feet trailing, front paws reaching.
  walkB: [
    '...............XXX...XXX...',
    '..............XOEOX.XOEOX..',
    '..............XOEOX.XOEOX..',
    '..............XOEOXXXOEOX..',
    '..............XOOOODOOOOX..',
    '..............XOKKODOKKOX..',
    '..............XOKHODOKHOX..',
    '....XXXXXXXXXXXSOOWPWOOSX..',
    '.XXXOOOOOODDOOOXSOWWWOSX...',
    'XWWXOOOOOODDOOOOXXXXXXX....',
    'XWWXOOOOOODDOOOOOWWX.......',
    '.XXXSSSSSSSSSSSSSSSX.......',
    '.XOOOXXXXXXXXXXXOOOX.......',
    'XOOOX...........XOOOX......',
    'XWWX.............XWWWX.....',
    '.XX...............XXX......',
    '...........................',
    '...........................',
  ],
  sit: SIT,
  blink: withRows(SIT, {
    6: '........XOOOODOOOOX........',
    7: '........XOKKODOKKOX........',
  }),
  // Batting at something low with a front paw.
  pounce: withRows(STAND, {
    15: '...XOOOOOOOXXXXXXOOXXXXX...',
    16: '..XWWWWWWWWX.....XOOOOWWX..',
    17: '...XXXXXXXX......XXXXXXX...',
  }),
  // A loaf, ears laid flat along the back.
  sleep: [
    '...........................',
    '...........................',
    '...........................',
    '...........................',
    '...........................',
    '...........................',
    '...........................',
    '...........................',
    '...........................',
    '........XXXXXXXXXX.........',
    '.....XXXOEEEEEEEEOXXXXX....',
    '...XXOOOXXXXXXXXXXOOOOOX...',
    '..XOOOOODDOOOOOOOOOOOOOX...',
    '.XOOOOOODDOOOOOOKKOOOKKOX..',
    '.XOOOOOODDOOOOOOOOWPWOOX...',
    '.XSSSSSSSSSSSSSSSSSWWWSX...',
    '.XWWWWWXXXXXXXXXXXWWWWX....',
    '..XXXXX...........XXXX.....',
  ],
  // Both paws up to the mouth, then rubbing the face.
  groomA: withRows(SIT, {
    6: '........XOOOODOOOOX........',
    7: '........XOKKODOKKOX........',
    9: '.........XSWWXWWSX.........',
    10: '........XDXWWXWWXDX........',
    11: '.......XOOXOOXOOXOOX.......',
  }),
  groomB: withRows(SIT, {
    6: '........XOOOODOOOOX........',
    7: '........XOKKODOKKOX........',
    8: '.......XWWWXWPWOOSX........',
    9: '.......XOXSOWWWOSX.........',
    10: '.......XODDDWWWDDDX........',
  }),
  // Rump up, front paws flat out ahead, chin down.
  stretch: [
    '...........................',
    '...........................',
    '...........................',
    '...........................',
    '..XXXXX....................',
    '.XWWOOOXX........XXX...XXX.',
    '.XWWOOOOOXX.....XOOOX.XOOOX',
    '.XXXOOODDOOXX...XOEOX.XOEOX',
    '..XOOOOODDOOOXX.XOEOXXXOEOX',
    '..XOOOOOODDOOOOXXOOOODOOOOX',
    '..XOOOOOOODDOOOOXOKKODOKKOX',
    '..XOOOOOOOODDOOOXOKHODOKHOX',
    '..XOOXSSSSSSSSSSXSOOWPWOOSX',
    '..XOOXXXXXXXXSSSXXSOWWWOSX.',
    '..XOOX......XOOOOXXXXXXXX..',
    '..XOOXX.....XOOOOOOOOOOWWX.',
    '..XWWWWX....XSSSSSSSSSSWWX.',
    '...XXXX......XXXXXXXXXXXXX.',
  ],
  lookUp: withRows(SIT, {
    5: '........XOKKODOKKOX........',
    6: '........XOKHODOKHOX........',
    7: '........XOOOODOOOOX........',
  }),
};

export const BUNNY: Animal = {
  about: 'A bunny (2026-11-10): long upright pink-lined ears, a round body with a cotton tail and big hind feet, and it hops instead of walking.',
  frames,
  coats: [
    { id: 'white', label: 'White', O: '#F7F7F2', D: '#ECECE4', W: '#FFFFFF', S: '#CFCFCB', X: '#676763' },
    { id: 'dutch', label: 'Dutch', O: '#2B2B33', D: '#FFF8F0', W: '#FFFFFF', S: '#494950', X: '#0B0B0E' },
    { id: 'agouti', label: 'Grey agouti', O: '#9C9083', D: '#877B6E', W: '#ECE6DD', S: '#82776B', X: '#2F2A25' },
    { id: 'cinnamon', label: 'Cinnamon', O: '#B9774A', D: '#A4673E', W: '#F0DCC6', S: '#9C6440', X: '#43260F' },
    { id: 'otter', label: 'Black otter', O: '#26262E', D: '#1C1C22', W: '#E2C8A4', S: '#40404A', X: '#0B0B0E' },
    { id: 'harlequin', label: 'Harlequin', O: '#E39A4E', D: '#2B2B33', W: '#F6DDBE', S: '#BF8241', X: '#2A1A0E' },
    { id: 'fawn', label: 'Fawn', O: '#E2BE8A', D: '#D3AB74', W: '#FFF3E2', S: '#C0A075', X: '#594326' },
  ],
  size: 0.9,
  pace: 1.2,
  toy: null,
  hops: true,
  head: { x: 13.5, top: 5 },
  face: { x: 13.5, y: 6.5 },
  neck: { x: 13.5, y: 10 },
};

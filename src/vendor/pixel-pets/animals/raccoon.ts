// Copied from pixel-pets (github.com/yobazy/pixel-pets/src/animals/raccoon.ts). Don't edit here: change pixel-pets, then run its sync.sh.
import type { Animal, FrameSet } from '../frames.ts';

/**
 * The raccoon (2026-11-10): a dark bandit mask (D) across the eyes with white
 * (W) brows and muzzle around it, round ears with white rims, a ringed tail
 * (D bands, dark tip) and little dark hands and feet.
 */

/** Swap rows of a frame by index: `{ 5: '...' }`. */
function withRows(rows: string[], swaps: Record<number, string>): string[] {
  return rows.map((row, y) => swaps[y] ?? row);
}

const SIT = [
  '...........................',
  '.........XXX...XXX.........',
  '........XWEWXXXWEWX........',
  '........XOOOOOOOOOX........',
  '........XWWWODOWWWX........',
  '........XDKKDDDKKDX........',
  '........XDKHDDDKHDX........',
  '........XDWWWPWWWDX........',
  '........XSWWWWWWWSX........',
  '..XXX....XSOWWWOSX.........',
  '.XDDDX..XOOOWWWOOOX........',
  '.XOOOX..XOOOWWWOOOX........',
  '.XDDDX.XOOOOWWWOOOOX.......',
  '.XOOOX.XOOOOWWWOOOOX.......',
  '.XDDDXXXOOOOOWOOOOSX.......',
  '.XOOOOOXOOOOOOOOOOSX.......',
  '..XDDDDXODDOOOOODDSX.......',
  '...XXXXXXXXXXXXXXXX........',
];

const STAND = [
  '...........................',
  '...............XXX...XXX...',
  '..............XWEWXXXWEWX..',
  '..............XOOOOOOOOOX..',
  '..............XWWWODOWWWX..',
  '..............XDKKDDDKKDX..',
  '..............XDKHDDDKHDX..',
  '.XXXXXX.......XDWWWPWWWDX..',
  'XDDODODXXXXXXXSWWWWWWWSX...',
  'XDDODODOOOOOOOOSWWWWWSX....',
  'XDDODODOOOOOOOOOOWWWXXX....',
  '.XXXXXXOOOOOOOOOOWWX.......',
  '......XOOOOOOOOOOWWX.......',
  '......XSSSSSSSSSSSSX.......',
  '......XOOXOOXXXOOXOOX......',
  '......XOOXOOX.XOOXOOX......',
  '......XDDXDDX.XDDXDDX......',
  '.......XX.XX...XX.XX.......',
];

const BLINK_EYES = { 5: '........XDDDDDDDDDX........', 6: '........XDKKDDDKKDX........' };
const NO_FEET = { 16: '..XDDDDXOOOOOOOOOOSX.......' };

const FRAMES: FrameSet = {
  stand: STAND,
  walkA: withRows(STAND, {
    15: '.....XOOX.XOOXOOX.XOOX.....',
    16: '....XDDX..XDDXDDX..XDDX....',
    17: '.....XX....XX.XX....XX.....',
  }),
  // The tail flicks up a row as the legs come together.
  walkB: withRows(STAND, {
    6: '.XXXXXX.......XDKHDDDKHDX..',
    7: 'XDDODODX......XDWWWPWWWDX..',
    10: '.XXXXXXOOOOOOOOOOWWWXXX....',
    11: '......XOOOOOOOOOOWWX.......',
  }),
  sit: SIT,
  blink: withRows(SIT, BLINK_EYES),
  // A little dark hand reaching for something low in front.
  pounce: withRows(STAND, {
    11: '.XXXXXXOOOOOOOOOOWWXXXX....',
    12: '......XOOOOOOOOOOWWOODDX...',
    13: '......XSSSSSSSSSSSSSXDDX...',
    14: '......XOOXOOXXXXXXXXXXX....',
    15: '......XOOXOOX..............',
    16: '......XDDXDDX..............',
    17: '.......XX.XX...............',
  }),
  // Curled up, the ringed tail wrapped round in front, its dark tip under the chin.
  sleep: [
    '...........................',
    '...........................',
    '...........................',
    '...........................',
    '...........................',
    '...........................',
    '...........................',
    '...........................',
    '...............XXX...XXX...',
    '.....XXXXXXXXXXWEWXXXWEWX..',
    '...XXOOOOOOOOOXOOOOOOOOOX..',
    '..XOOOOOOOOOOOXWWWODOWWWX..',
    '.XOOOOOOOOOOOOXDDDDDDDDDX..',
    'XOXOOOOOOOOOOOXDKKDDDKKDX..',
    'XOOXXXXXXXXXXXXDWWWPWWWDX..',
    'XOODDOODDOODDDXSWWWWWWWSX..',
    'XOODDOODDOODDDXXXXXXXXXXX..',
    '.XXXXXXXXXXXXXX............',
  ],
  // Washing its face with both hands, then rubbing them together at the chest.
  groomA: withRows(SIT, {
    ...BLINK_EYES,
    ...NO_FEET,
    9: '..XXX....XSDDWDDSX.........',
  }),
  groomB: withRows(SIT, {
    ...BLINK_EYES,
    ...NO_FEET,
    11: '.XOOOX..XOODDWDDOOX........',
    12: '.XDDDX.XOOODDWDDOOOX.......',
  }),
  // The play-bow: rump and ringed tail up, chin down between the hands.
  stretch: [
    '...........................',
    '.XXX.......................',
    'XDDDX......................',
    'XOOOX......................',
    'XDDDX......................',
    'XOOOX......................',
    'XDDDXXXXXX.................',
    '.XOOOOOOOOXXX..............',
    '.XOOOOOOOOOOOXX..XXX...XXX.',
    '.XOOOOOOOOOOOOOXXWEWXXXWEWX',
    '.XOOOOOOOOOOOOOOXOOOOOOOOOX',
    '.XOOXSSSOOOOOOOOXWWWODOWWWX',
    '.XOOXXXXSSSOOOOOXDKKDDDKKDX',
    '.XOOX...XXXSSSSOXDKHDDDKHDX',
    '.XOOX......XXSSOXDWWWPWWWDX',
    '.XOOX.......XXOOOXSWWWWWSX.',
    '.XDDX......XOOOOOOOODDXDDX.',
    '..XX.......XXXXXXXXXXXXXXX.',
  ],
  // Eyes up: the light moves to the top of each eye.
  lookUp: withRows(SIT, {
    5: '........XDKHDDDKHDX........',
    6: '........XDKKDDDKKDX........',
  }),
};

export const RACCOON: Animal = {
  about: 'A raccoon (2026-11-10): grey with a dark bandit mask framed in white, round white-rimmed ears, a ringed tail and little dark hands.',
  frames: FRAMES,
  coats: [
    { id: 'grey', label: 'Common grey', O: '#9A9A9F', D: '#2E2E34', W: '#F2F2EE', S: '#7E7E84', X: '#232327' },
    { id: 'cinnamon', label: 'Cinnamon', O: '#B27D55', D: '#4A3022', W: '#F4E7D7', S: '#936240', X: '#2C1C12' },
    { id: 'blonde', label: 'Blonde', O: '#D8C29A', D: '#8A6D48', W: '#FFF8EA', S: '#B8A27B', X: '#4C3C26' },
    { id: 'albino', label: 'Albino', O: '#F4EEE4', D: '#DCCDBA', W: '#FFFFFF', S: '#D9D1C4', X: '#6E6458' },
    { id: 'dark', label: 'Melanistic', O: '#46464C', D: '#1B1B1F', W: '#9A9AA2', S: '#37373C', X: '#0C0C0F' },
  ],
  size: 1,
  pace: 0.95,
  toy: 'ball',
  head: { x: 13.5, top: 3 },
  face: { x: 13.5, y: 5.5 },
  neck: { x: 13.5, y: 9.5 },
};

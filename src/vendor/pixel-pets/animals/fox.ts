// Copied from pixel-pets (github.com/yobazy/pixel-pets/src/animals/fox.ts). Don't edit here: change pixel-pets, then run its sync.sh.
import type { Animal, FrameSet } from '../frames.ts';

/**
 * The fox (2026-11-10): tall pointed ears with dark tips (D), white cheeks and
 * chest (W), dark socks (D), and a big bushy tail with a white tip, the thing
 * that makes it a fox at a glance. Standing and walking, the tail is carried
 * low and level off the back with the white tip drooping (2026-11-27, owner,
 * from the lab's "Low tail"; it used to stand up off the rump).
 */

/** Swap rows of a frame by index: `{ 5: '...' }`. */
function withRows(rows: string[], swaps: Record<number, string>): string[] {
  return rows.map((row, y) => swaps[y] ?? row);
}

const SIT = [
  '.........X.......X.........',
  '........XDX.....XDX........',
  '........XOEX...XEOX........',
  '........XOEOXXXOEOX........',
  '........XOOOOOOOOOX........',
  '........XOKKOOOKKOX........',
  '........XOKHOOOKHOX........',
  '........XWWOOPOOWWX........',
  '..XXX...XSWWWWWWWSX........',
  '.XWWWX...XSWWWWWSX.........',
  'XWWWOOX..XOOWWWOOX.........',
  'XWWOOOOXXOOOWWWOOOX........',
  'XWOOOOOOXOOOWWWOOOOX.......',
  '.XOOOOOXOOOOWWWOOOOX.......',
  '.XSOOOOXOOOOOWOOOOSX.......',
  '..XSOOOXOODDOOOODDSX.......',
  '...XSSSXOODDOOOODDSX.......',
  '....XXXXXXXXXXXXXXX........',
];

const STAND = [
  '...............X.......X...',
  '..............XDX.....XDX..',
  '..............XOEX...XEOX..',
  '..............XOEOXXXOEOX..',
  '..............XOOOOOOOOOX..',
  '..............XOKKOOOKKOX..',
  '..............XOKHOOOKHOX..',
  '..............XWWOOPOOWWX..',
  '..XXXXXXXXXXXXSWWWWWWWWSX..',
  '.XOOOOOOOOOOOOOSWWWWWWSX...',
  'XWOOOSOOOOOOOOOOOWWWXXX....',
  'XWOOSXOOOOOOOOOOOWWX.......',
  'XWWSX.XOOOOOOOOOOWWX.......',
  '.XXX..XSSSSSSSSSSSSX.......',
  '......XOOXOOXXXOOXOOX......',
  '......XDDXDDX.XDDXDDX......',
  '......XDDXDDX.XDDXDDX......',
  '.......XX.XX...XX.XX.......',
];

const BLINK_EYES = { 5: '........XOOOOOOOOOX........', 6: '........XOKKOOOKKOX........' };

const FRAMES: FrameSet = {
  stand: STAND,
  walkA: withRows(STAND, {
    15: '.....XDDX.XDDXDDX.XDDX.....',
    16: '....XDDX..XDDXDDX..XDDX....',
    17: '.....XX....XX.XX....XX.....',
  }),
  // The tail lifts a row as the legs come together.
  walkB: withRows(STAND, {
    7: '..XXXX........XWWOOPOOWWX..',
    8: '.XOOOOXXXXXXXXSWWWWWWWWSX..',
    9: 'XWOOOSOOOOOOOOOSWWWWWWSX...',
    10: 'XWOOSXOOOOOOOOOOOWWWXXX....',
    11: 'XWWSX.XOOOOOOOOOOWWX.......',
    12: '.XXX..XOOOOOOOOOOWWX.......',
    13: '......XSSSSSSSSSSSSX.......',
  }),
  sit: SIT,
  blink: withRows(SIT, BLINK_EYES),
  // A front paw batting at something low in front.
  pounce: withRows(STAND, {
    11: 'XWOOSXOOOOOOOOOOOWWXXXX....',
    12: 'XWWSX.XOOOOOOOOOOWWOODDX...',
    13: '.XXX..XSSSSSSSSSSSSSXDDX...',
    14: '......XOOXOOXXXXXXXXXXX....',
    15: '......XDDXDDX..............',
    16: '......XDDXDDX..............',
    17: '.......XX.XX...............',
  }),
  // Curled up, nose on the tail, its white tip tucked under the chin.
  sleep: [
    '...........................',
    '...........................',
    '...........................',
    '...........................',
    '...........................',
    '...........................',
    '...............X.......X...',
    '..............XDX.....XDX..',
    '..............XOEX...XEOX..',
    '.....XXXXXXXXXXOEOXXXOEOX..',
    '...XXOOOOOOOOOXOOOOOOOOOX..',
    '..XOOOOOOOOOOOXOOOOOOOOOX..',
    '.XOOOOOOOOOOOOXOKKOOOKKOX..',
    'XOXOOOOOOOOOOOXWWOOPOOWWX..',
    'XOOXXXXXXXXXXXXXWWWWWWWX...',
    'XOOOOOOOOOOOWWWWWXXXXXXX...',
    'XSSSSSSSSSSSWWWWX..........',
    '.XXXXXXXXXXXXXXX...........',
  ],
  // Washing: a paw up at the mouth, then down on the chest.
  groomA: withRows(SIT, {
    ...BLINK_EYES,
    8: '..XXX...XSWWWWPWWSX........',
    9: '.XWWWX...XSWWWDDSX.........',
    10: 'XWWWOOX..XOOWWOOOX.........',
    11: 'XWWOOOOXXOOOWWOOOOX........',
    15: '..XSOOOXOODDOOOOOOSX.......',
    16: '...XSSSXOODDOOOOOOSX.......',
  }),
  groomB: withRows(SIT, {
    ...BLINK_EYES,
    11: 'XWWOOOOXXOOOWWDDOOX........',
    12: 'XWOOOOOOXOOOWWOOOOOX.......',
    15: '..XSOOOXOODDOOOOOOSX.......',
    16: '...XSSSXOODDOOOOOOSX.......',
  }),
  // The play-bow: rump and tail up, chin down between the paws.
  stretch: [
    '..XXX......................',
    '.XWWWX.....................',
    'XWWWOOX....................',
    'XWWOOOOX...................',
    'XWOOOOOOX..................',
    '.XOOOOOOOX.................',
    '.XSOOOOOOOX......X.......X.',
    '..XSOOOOOOOXX...XDX.....XDX',
    '.XSSOOOOOOOOOXX.XOEX...XEOX',
    '.XOOOOOOOOOOOOOXXOEOXXXOEOX',
    '.XOOOOOOOOOOOOOOXOOOOOOOOOX',
    '.XOOXSSSOOOOOOOOXOKKOOOKKOX',
    '.XOOXXXXSSSOOOOOXOKHOOOKHOX',
    '.XOOX...XXXSSSSOXWWOOPOOWWX',
    '.XOOX......XXSSOXSWWWWWWWSX',
    '.XDDX.......XXOOOXSWWWWWSX.',
    '.XDDX......XOOOOOOOODDXDDX.',
    '..XX.......XXXXXXXXXXXXXXX.',
  ],
  lookUp: withRows(SIT, {
    4: '........XOKKOOOKKOX........',
    5: '........XOKHOOOKHOX........',
    6: '........XOOOOOOOOOX........',
  }),
};

export const FOX: Animal = {
  about: 'A fox (2026-11-10): tall dark-tipped ears, white cheeks and chest, dark socks and a big bushy tail with a white tip.',
  frames: FRAMES,
  coats: [
    { id: 'red', label: 'Red fox', O: '#E9803A', D: '#3A2A22', W: '#FFF4E8', S: '#C4672C', X: '#4A2410' },
    { id: 'arctic', label: 'Arctic fox', O: '#F4F4F0', D: '#B9BCC2', W: '#FFFFFF', S: '#D2D4D2', X: '#5E6268' },
    { id: 'arctic_blue', label: 'Arctic blue', O: '#8A8079', D: '#4E4743', W: '#D9D3CD', S: '#726963', X: '#2A2523' },
    { id: 'fennec', label: 'Fennec', O: '#EBD3A4', D: '#C49A62', W: '#FFF8EA', S: '#CDB386', X: '#5E4A2C' },
    { id: 'silver', label: 'Silver fox', O: '#3A3B42', D: '#1C1C21', W: '#E8E8EC', S: '#2E2F35', X: '#0D0D10' },
    { id: 'cross', label: 'Cross fox', O: '#C9783A', D: '#2A211D', W: '#F2E2CF', S: '#A86230', X: '#2E1A0E' },
    { id: 'marble', label: 'Marble', O: '#F2EEE8', D: '#5B5550', W: '#FFFFFF', S: '#D4CEC6', X: '#3E3833' },
  ],
  size: 1.05,
  pace: 1.15,
  toy: 'ball',
  head: { x: 13.5, top: 4 },
  face: { x: 13.5, y: 5.5 },
  neck: { x: 13.5, y: 9.5 },
};

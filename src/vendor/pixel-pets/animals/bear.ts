// Copied from pixel-pets (github.com/yobazy/pixel-pets/src/animals/bear.ts). Don't edit here: change pixel-pets, then run its sync.sh.
import type { Animal, FrameSet } from '../frames.ts';

/**
 * The bear (2026-11-10): a chunky teddy. Round body, small round ears, a light
 * muzzle with a dark nose (drawn in outline, so it suits every coat), a stubby
 * tail and heavy paws. D is laid out where a panda is black (ears, eye patches,
 * shoulders and legs); the other coats set D close to O so it reads as shading.
 */

/** Overlay rows onto a frame at (x, y); spaces leave what's there. */
function paint(rows: string[], x: number, y: number, art: string[]): string[] {
  const out = rows.map((r) => [...r]);
  art.forEach((line, dy) => [...line].forEach((ch, dx) => {
    if (ch !== ' ') out[y + dy][x + dx] = ch;
  }));
  return out.map((r) => r.join(''));
}

const sit = [
  '...........................',
  '...........................',
  '........XXX.....XXX........',
  '.......XDEDXXXXXDEDX.......',
  '.......XOOOOOOOOOOOX.......',
  '.......XODKKOOOKKDOX.......',
  '.......XODKHOOOKHDOX.......',
  '.......XODDOWWWODDOX.......',
  '.......XSOOWXXXWOOSX.......',
  '.......XSOOWWXWWOOSX.......',
  '.....XXXXSOOWWWOOSXXXX.....',
  '....XDDDOSSSSSSSSSODDDX....',
  '....XDDDOOOWWWWWOOODDDX....',
  '....XDDDXOWWWWWWWOXDDDX....',
  '....XWWWXOWWWWWWWOXWWWX....',
  '...XDDDDXXOWWWWWOXXDDDDX...',
  '...XDWWDDXOOOOOOOXDDWWDX...',
  '....XXXXXXXXXXXXXXXXXXX....',
];

const stand = [
  '...........................',
  '..............XXX.....XXX..',
  '.............XDEDXXXXXDEDX.',
  '.............XOOOOOOOOOOOX.',
  '.............XODKKOOOKKDOX.',
  '........XXXXXXODKHOOOKHDOX.',
  '......XXOODDDXODDOWWWODDOX.',
  '..XXXXOOOODDDXSOOWXXXWOOSX.',
  '.XDOOOOOOODDDXSOOWWXWWOOSX.',
  '..XOOOOOOODDDDXSOOWWWOOSX..',
  '..XOOOOOOODDDDDSSSSXXXXX...',
  '..XOOOOOOOODDDDDDDDX.......',
  '..XOOOOOOOODDDDDDDDX.......',
  '..XSSSSSSSSDDDDDDDDX.......',
  '..XDDDXDDDXXDDDXDDDX.......',
  '..XDDDXDDDXXDDDXDDDX.......',
  '..XDDDXDDDXXDDDXDDDX.......',
  '...XXX.XXX..XXX.XXX........',
];

/** Far legs planted a step back, near legs lifted. */
const walkA = [
  ...stand.slice(0, 15),
  '.XDDDX.XDDDXDDDXXDDDX......',
  '.XDDDX..XXXXDDDX.XXX.......',
  '..XXX.......XXX............',
];

/** Near legs planted a step forward, far legs lifted. */
const walkB = [
  ...stand.slice(0, 15),
  '..XDDDXXDDDXDDDXXDDDX......',
  '...XXX.XDDDXXXX.XDDDX......',
  '........XXX......XXX.......',
];

/** A front paw out low, batting at something on the ground. */
const pounce = [
  ...stand.slice(0, 11),
  '..XOOOOOOOODDDDDDDDXXX.....',
  '..XOOOOOOOODDDDDDDDDDDX....',
  '..XSSSSSSSSDDDDDDDDDDWWX...',
  '..XDDDXDDDXXDDDXXXXXXXX....',
  '..XDDDXDDDXXDDDX...........',
  '..XDDDXDDDXXDDDX...........',
  '...XXX.XXX..XXX............',
];

const sleep = [
  '...........................',
  '...........................',
  '...........................',
  '...........................',
  '...........................',
  '...........................',
  '...........................',
  '...........................',
  '..............XXX.....XXX..',
  '.............XDEDXXXXXDEDX.',
  '.....XXXXXXXXXOOOOOOOOOOOX.',
  '...XXOOOOOOOOXODDDOOODDDOX.',
  '..XOOOOOOOOOOXODKKOOOKKDOX.',
  '.XDOOOOOOOOOOXODDOWWWODDOX.',
  '.XOOOOOOOOOOOXSOOWXXXWOOSX.',
  '.XDDDOOOOODDDXSOOWWXWWOOSX.',
  '.XDDDSSSSSDDDDXSOOWWWOOSX..',
  '..XXXXXXXXXXXXXXXXXXXXXX...',
];

const stretch = [
  '...........................',
  '...........................',
  '...........................',
  '...........................',
  '..XXXX.....................',
  '.XDOOOXX...................',
  '.XOOOOOOXX.....XXX.....XXX.',
  '.XOOOOOOOOXX..XDEDXXXXXDEDX',
  '.XOOOOOOOOOOXXXOOOOOOOOOOOX',
  '.XOOOOOOOOOOOXXODKKOOOKKDOX',
  '.XOOOOOOOOOOOOXODKHOOOKHDOX',
  '.XDDXDDDXSOOOOXODDOWWWODDOX',
  '.XDDXDDDXXXSOOXSOOWXXXWOOSX',
  '.XDDXDDDX..XSOXSOOWWXWWOOSX',
  '.XDDXDDDX..XXXXXSOOWWWOOSX.',
  '.XDDXDDDX.XDDDDDDDDDDDDDDX.',
  '.XDDXDDDX.XDDDWWDDDDDWWDDX.',
  '..XX.XXX...XXXXXXXXXXXXXX..',
];

const frames: FrameSet = {
  stand,
  walkA,
  walkB,
  sit,
  blink: paint(sit, 7, 5, ['XODDDOOODDDOX', 'XODKKOOOKKDOX']),
  pounce,
  sleep,
  // Licking a paw: the right paw comes up to the mouth, tongue out, then dips.
  groomA: paint(sit, 7, 5, [
    'XODDDOOODDDOX',
    'XODKKOOOKKDOX',
    'XODDOWWWXXXXX',
    'XSOOWXXXXWWWX',
    'XSOOWWXPXDDDX',
    '  XSOOWWXDDDXX',
    '   SSSSSSXDDDX',
    '         XDDDX',
  ]),
  groomB: paint(sit, 7, 5, [
    'XODDDOOODDDOX',
    'XODKKOOOKKDOX',
    'XODDOWWWODDOX',
    'XSOOWXXXXXXXX',
    'XSOOWWXPXWWWX',
    '  XSOOWWXDDDXX',
    '   SSSSSSXDDDX',
    '         XDDDX',
  ]),
  stretch,
  lookUp: paint(sit, 7, 4, ['XODKKOOOKKDOX', 'XODKHOOOKHDOX', 'XODDDOOODDDOX']),
};

export const BEAR: Animal = {
  about: 'A chunky teddy bear (2026-11-10): round body, small round ears, a light muzzle with a dark nose, heavy paws; the panda coat wears its black ears, eye patches and legs.',
  frames,
  coats: [
    { id: 'brown', label: 'Brown', O: '#8B5A34', D: '#7A4D2B', W: '#D9B48C', S: '#734A2A', X: '#2A1A0E' },
    { id: 'grizzly', label: 'Grizzly', O: '#9C7650', D: '#7E5C3B', W: '#D8BE98', S: '#82613F', X: '#2E2216' },
    { id: 'black_bear', label: 'Black bear', O: '#2A2A30', D: '#222228', W: '#B08A64', S: '#3E3E46', X: '#0B0B0E' },
    { id: 'polar', label: 'Polar', O: '#F4F1E8', D: '#E8E3D6', W: '#FFFFFF', S: '#D2CDBF', X: '#5E5B53' },
    { id: 'panda', label: 'Panda', O: '#F7F7F2', D: '#26262C', W: '#FFFFFF', S: '#D4D4CE', X: '#121216' },
    { id: 'sun_bear', label: 'Sun bear', O: '#26262C', D: '#1E1E24', W: '#E8B04A', S: '#3A3A42', X: '#0B0B0E' },
    { id: 'cinnamon', label: 'Cinnamon', O: '#B0703A', D: '#9A5F2F', W: '#E6C29A', S: '#945D30', X: '#3A2210' },
    { id: 'kodiak', label: 'Kodiak', O: '#6A4428', D: '#5A3820', W: '#B8916C', S: '#583820', X: '#1F130A' },
    { id: 'spirit', label: 'Spirit bear', O: '#EFE2C6', D: '#E2D2B2', W: '#FFF8EA', S: '#CFC0A2', X: '#5C4F3A' },
  ],
  size: 1.3,
  pace: 0.8,
  toy: 'ball',
  head: { x: 13.5, top: 4 },
  face: { x: 13.5, y: 5.5 },
  neck: { x: 13.5, y: 10.5 },
};

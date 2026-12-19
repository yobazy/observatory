// Copied from pixel-pets (github.com/yobazy/pixel-pets/src/animals/jaguar.ts). Don't edit here: change pixel-pets, then run its sync.sh.
// Jaguar (2026-11-03). Keep the rounded ears and paired spots of the biggest cat.
// Draw from the far legs forward. Outline the finished silhouette once so
// moving pieces can overlap without leaving seams across the fur.
function canvas() {
  const pixels = Array.from({ length: 18 }, () => Array<string>(27).fill('.'));
  function paint(x: number, y: number, ...rows: string[]) {
    rows.forEach((row, j) => [...row].forEach((c, i) => {
      if (c !== '.') pixels[y + j][x + i] = c;
    }));
  }
  function finish() {
    return pixels.map((row, y) => row.map((c, x) => {
      if (c !== '.') return c;
      return [row[x - 1], row[x + 1], pixels[y - 1]?.[x], pixels[y + 1]?.[x]]
        .some(n => n && n !== '.' && n !== 'X') ? 'X' : '.';
    }).join(''));
  }

  function head(x: number, y: number, expression = '', resting = false) {
    const shut = expression === 'closed';
    const up = expression === 'up';
    paint(x, y,
      expression === 'ear' ? '......OOO' : 'OOO...OOO',
      expression === 'ear' ? 'EEOOOOOEO' : 'OEOOOOOEO',
      'ODDOOODDO',
      up ? 'OKHOOOKHO' : shut ? 'OOOOOOOOO' : 'OKKOOOKKO',
      shut ? 'OKKOOOKKO' : up ? 'OKKOWOKKO' : 'OKHOOOKHO',
      'DOWWPWWOD',
      'SOWWOWWOS',
      '.SSWWWSS.',
      resting ? '..SSSSS..' : '..XXXXX..');
  }
  return { paint, head, finish };
}

// One column of travel per tick. The paw stays down for seven samples,
// folds under the wrist, then reaches ahead. Opposite legs are half a
// cycle apart. The hind paw lands three ticks before the same-side forepaw.
function stalk(t: number, pose: 'walk' | 'stand' | 'pounce' | 'stretch' = 'walk') {
  const { paint, head, finish } = canvas();
  const walking = pose === 'walk';
  const bow = pose === 'stretch';
  const bat = pose === 'pounce';
  function leg(root: number, phase: number, near: boolean) {
    const i = phase % 12;
    const offset = walking ? [3, 2, 1, 0, -1, -2, -3, -3, -2, 0, 2, 3][i] : near ? -1 : 2;
    const lift = walking ? [0, 0, 0, 0, 0, 0, 0, 1, 2, 2, 2, 1][i] : 0;
    const foot = root + offset;
    const fore = root === 16;
    for (let y = 12; y < 16 - lift; y++) {
      const x = root + Math.round(offset * (y - 12) / (4 - lift));
      const width = y === 14 ? 2 : 3;
      paint(x - (fore && y === 13 ? 1 : 0), y, (near ? 'O' : 'S').repeat(width));
    }
    paint(foot, 15 - lift, near ? 'SOO' : 'SSS', near ? 'OWW' : 'SSS');
  }
  leg(7, t + 9, false);
  if (!bow) leg(16, t + 6, false);
  // The bend travels from the rump to the dark tip.
  const wave = [0, 0, 1, 1, 1, 0, 0, 0, -1, -1, -1, 0];
  for (let x = 1; x <= 6; x++) {
    const y = [0, 11, 12, 12, 11, 10, 9][x] + wave[(t + Math.floor(x / 2)) % 12];
    paint(x, y, x === 1 ? 'D' : 'O', x === 1 ? 'D' : 'S');
  }
  if (bow) {
    paint(5, 6,
      '..OOOO',
      '.OOOOOOO',
      'OOODDOOOOO',
      'OOOOOOOODDOO',
      'ODDOOODDOOOOOO',
      'OOOOOOOOOODDOOO',
      'SSOOOOSSOOOOOOO',
      '.SSSSS..SSOOOOW',
      '..........SSSWW');
  } else {
    paint(5, 7,
      '..OOOOOOOOOOO',
      '.OODDOOOOOOOOOO',
      'OOOOOOOOOOOOOOOO',
      'ODDOOODDOOOOOOOW',
      'OOOOOOOOOODDOOWW',
      'SSSSSSSSSSSSSWW');
    const roll = walking ? [0, 0, 1, 1, 1, 0][t % 6] : 0;
    paint(12, 7 - roll, '.OOO', 'ODDO');
  }
  leg(7, t + 3, true);
  if (bat) paint(16, 12, 'OOOOOOOOWW', 'SSSSSSSWWW');
  else if (bow) paint(15, 13, 'OOO', 'SOOO', 'SOOOOOOOOWW', '.SSSSSSSWWW');
  else leg(16, t, true);
  head(17, bow ? 7 : bat ? 4 : 5);
  return finish();
}

function seated({ tip = 0, expression = '', breath = 0, paw = 0 } = {}) {
  const { paint, head, finish } = canvas();
  paint(6, 9,
    '....OOOOOOO',
    '...OOWWWWWOO',
    '..DDOOWWWOODD',
    '.OOOOOWWWOOOOO',
    'OODDOOWWWOODDOO',
    'OOOOOSOWOSOOOOO',
    'SOOOOSOOOSOOOOS',
    '.SSOWWXSSXWWOS');
  if (breath) paint(7, 10, '.O.........O', 'O...........O');
  if (breath === 2) paint(11, 12, 'WWWWW', 'WWWWW');
  paint(2, 15, 'OOOOODDO', '.SSSSSSS');
  paint(1, 13 - tip, 'DD', 'OO', 'SOO');
  if (tip > 0) paint(2, 15 - tip, 'OO', 'SOO');
  if (tip === 2) paint(2, 14, 'OO');
  head(9, 3, expression);
  if (paw) {
    // The lifted leg covers the spots on the left haunch.
    paint(8, 11, 'OO');
    paint(8, 12 - paw, '.XXX', 'XWWWX', 'XOOOX', '.SOOX', '.SOOS');
    if (paw === 3) paint(12, 9, 'P');
  }
  return finish();
}

function nap(rise: number) {
  const { paint, head, finish } = canvas();
  paint(3, 10,
    '....OOOOOOOO',
    '..OODDOOOODDOOO',
    '.OOOOOOODOOOOOOO',
    'OODDOOOOOODDOOOOO',
    'OOOOOODDOOOOOOOOO',
    'SOOOOOOOOOOOOOOOOWWWWWW',
    '.SSSSSSSSSSSSSSSSWWWWWW');
  if (rise) paint(7, 9, '..OOOOOO', 'OOOOOOOOOO');
  if (rise === 2) paint(5, 10, 'OO..........OO', 'O');
  paint(2, 15, 'OOOOODDOOODD', '.SSSSSSSSSS');
  head(16, 8, 'closed', true);
  return finish();
}

export const JAGUAR = {
  walkA: stalk(0),
  walkC: stalk(1),
  walkD: stalk(2),
  walkE: stalk(3),
  walkF: stalk(4),
  walkG: stalk(5),
  walkB: stalk(6),
  walkH: stalk(7),
  walkI: stalk(8),
  walkJ: stalk(9),
  walkK: stalk(10),
  walkL: stalk(11),
  sit: seated(),
  inhale: seated({ breath: 1 }),
  full: seated({ breath: 2 }),
  tailLift: seated({ tip: 1 }),
  tailCurl: seated({ tip: 2 }),
  twitch: seated({ expression: 'ear' }),
  blink: seated({ expression: 'closed' }),
  sleep: nap(0),
  sleepIn: nap(1),
  sleepFull: nap(2),
  groomA: seated({ paw: 1 }),
  groomMid: seated({ paw: 2 }),
  groomB: seated({ expression: 'closed', paw: 3 }),
  stand: stalk(0, 'stand'),
  stretch: stalk(0, 'stretch'),
  pounce: stalk(0, 'pounce'),
  lookUp: seated({ expression: 'up' }),
};
export type JaguarFrame = keyof typeof JAGUAR;

// The film's music, made here so nobody else's rights are in it: a slow pad, a
// plucked line and a light beat, with a soft tick where the pointer clicks and
// a softer one for each key. `score` gives a WAV.
const RATE = 48_000;
const BPM = 100;
const BEAT = 60 / BPM;
const hz = (n) => 440 * 2 ** ((n - 69) / 12);

/** Four bars, a chord each: its bass, its pad, and what the pluck picks from. */
const CHORDS = [
  { bass: 38, pad: [57, 61, 64, 66], pluck: [62, 66, 69, 73, 76, 78] }, // Dmaj9
  { bass: 35, pad: [57, 62, 66, 69], pluck: [62, 66, 69, 71, 74, 78] }, // Bm7
  { bass: 31, pad: [59, 62, 66, 69], pluck: [62, 67, 71, 74, 78, 79] }, // Gmaj7
  { bass: 33, pad: [57, 59, 64, 69], pluck: [61, 64, 69, 71, 76, 81] }, // A9sus
];
const LINE = [0, 2, 4, 3, 5, 4, 2, 3, 0, 3, 4, 2, 5, 3, 4, 1];

let seed = 11;
const noise = () => ((seed = (seed * 48271) % 2147483647) / 2147483647) * 2 - 1;

export function score({ seconds, clicks, keys }) {
  const n = Math.ceil(seconds * RATE);
  const dry = [new Float32Array(n), new Float32Array(n)];
  const wet = [new Float32Array(n), new Float32Array(n)];
  /** Adds `f(t)` from `at` for `length` s, at `pan` (-1 to 1), some of it to the room. */
  function put(at, length, gain, pan, room, f) {
    const start = Math.round(at * RATE);
    const [l, r] = [Math.cos(((pan + 1) * Math.PI) / 4) * gain, Math.sin(((pan + 1) * Math.PI) / 4) * gain];
    for (let i = Math.max(0, -start); i < length * RATE && start + i < n; i++) {
      const v = f(i / RATE);
      dry[0][start + i] += v * l;
      dry[1][start + i] += v * r;
      wet[0][start + i] += v * l * room;
      wet[1][start + i] += v * r * room;
    }
  }
  const tone = (f, t) => Math.sin(2 * Math.PI * f * t);
  const bar = BEAT * 4;
  const last = Math.floor((seconds - 2.8) / bar); // the bar it comes to rest on
  for (let b = 0; b <= last; b++) {
    const c = b === last ? CHORDS[0] : CHORDS[b % 4];
    const at = b * bar;
    const rest = b === last;
    const long = rest ? seconds - at : bar + 0.7;
    c.pad.forEach((note, i) => {
      const f = hz(note);
      const env = (t) => Math.min(1, t / 0.7) * Math.min(1, Math.max(0, long - t) / (rest ? 2.4 : 0.9));
      put(at, long, 0.05, i / 1.5 - 1, 0.6, (t) => env(t) * (tone(f * 0.998, t) + tone(f * 1.003, t) + 0.35 * tone(2 * f, t) + 0.12 * tone(3 * f, t)) * (0.85 + 0.15 * tone(0.23, at + t)));
    });
    const low = hz(c.bass);
    for (const [beat, length] of rest ? [[0, 3]] : b < 2 ? [[0, 3.4]] : [[0, 1.4], [1.5, 0.9], [2.5, 1.3]])
      put(at + beat * BEAT, length * BEAT, 0.2, 0, 0, (t) => Math.min(1, t / 0.012) * Math.exp(-t * 1.5) * Math.min(1, (length * BEAT - t) / 0.05) * (tone(low, t) + 0.4 * tone(2 * low, t) + 0.1 * tone(3 * low, t)));
    if (rest) {
      c.pluck.slice(0, 5).forEach((note, i) => pluck(at + i * 0.09, note, 0.1, i / 3 - 0.6));
      continue;
    }
    if (b >= 1)
      for (let s = 0; s < 8; s++) {
        const step = LINE[(b * 8 + s) % LINE.length];
        if ((s === 3 && b % 2) || (s === 6 && b % 4 === 1)) continue;
        pluck(at + (s * BEAT) / 2 + (s % 2 ? 0.012 : 0), c.pluck[step], s % 4 === 0 ? 0.12 : 0.08, s % 2 ? 0.45 : -0.45);
      }
    // A line above it, from the second time around.
    if (b >= 8 && b % 2 === 0) [0, 1.5, 3].forEach((s, i) => pluck(at + s * BEAT, c.pluck[(b / 2 + i * 2) % 6] + 12, 0.045, 0.7 - i * 0.7));
    // Every eighth bar the beat drops out, and comes back in.
    if (b >= 2 && b % 8 !== 7)
      for (let s = 0; s < 4; s++) {
        const beat = at + s * BEAT;
        if (s % 2 === 0) put(beat, 0.3, 0.42, 0, 0, (t) => Math.exp(-t * 15) * Math.sin(2 * Math.PI * (48 * t + 3.2 * (1 - Math.exp(-t * 34)))));
        else put(beat, 0.16, 0.06, 0.1, 0.8, (t) => Math.exp(-t * 34) * (noise() + 0.9 * tone(340, t)));
        for (const off of [0, 0.5]) hat(beat + off * BEAT, off ? 0.034 : 0.016);
      }
  }
  function pluck(at, note, gain, pan) {
    const f = hz(note);
    const f2 = (t) => Math.min(1, t / 0.003) * (Math.exp(-t * 5) * tone(f, t) + 0.5 * Math.exp(-t * 9) * tone(2 * f, t) + 0.22 * Math.exp(-t * 16) * tone(4 * f, t));
    put(at, 1.1, gain, pan, 0.7, f2);
    put(at + BEAT * 0.75, 1.1, gain * 0.3, -pan, 0.7, f2);
  }
  function hat(at, gain) {
    let was = 0;
    put(at, 0.05, gain, 0.3, 0.2, (t) => {
      const x = noise();
      const high = x - was;
      was = x;
      return Math.exp(-t * 90) * high;
    });
  }
  // Ticks sit over the music, dry, so each lands with what it does on screen.
  const tick = (at, gain, f) => put(at, 0.05, gain, 0, 0.15, (t) => Math.exp(-t * 130) * (0.6 * noise() + tone(f, t)) + 0.5 * Math.exp(-t * 80) * tone(f / 5, t));
  for (const t of clicks) {
    tick(t, 0.2, 1900);
    tick(t + 0.075, 0.09, 2500);
  }
  keys.forEach((t, i) => tick(t, 0.045, 2300 + (i % 5) * 160));

  // A small room: four combs and two all-passes a side.
  const room = wet.map((x, side) => {
    let sum = new Float32Array(n);
    for (const [ms, back] of [[31.7, 0.79], [37.9, 0.77], [42.1, 0.75], [46.3, 0.73]]) {
      const d = Math.round(((ms + side * 0.9) / 1000) * RATE);
      const line = new Float32Array(n);
      let dull = 0;
      for (let i = 0; i < n; i++) {
        dull = 0.62 * (i >= d ? line[i - d] : 0) + 0.38 * dull;
        line[i] = x[i] + back * dull;
        sum[i] += line[i] / 4;
      }
    }
    for (const ms of [5.3, 1.8]) {
      const d = Math.round((ms / 1000) * RATE);
      const out = new Float32Array(n);
      for (let i = 0; i < n; i++) out[i] = -0.6 * sum[i] + (i >= d ? sum[i - d] + 0.6 * out[i - d] : 0);
      sum = out;
    }
    return sum;
  });

  const wav = Buffer.alloc(44 + n * 4);
  wav.write("RIFF", 0); wav.writeUInt32LE(36 + n * 4, 4); wav.write("WAVEfmt ", 8); wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); wav.writeUInt16LE(2, 22); wav.writeUInt32LE(RATE, 24); wav.writeUInt32LE(RATE * 4, 28);
  wav.writeUInt16LE(4, 32); wav.writeUInt16LE(16, 34); wav.write("data", 36); wav.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const fade = Math.min(1, t / 0.4) * Math.min(1, (seconds - t) / 0.9);
    for (const side of [0, 1]) wav.writeInt16LE(Math.round(Math.tanh((dry[side][i] + 0.4 * room[side][i]) * 1.1) * fade * 32_000), 44 + i * 4 + side * 2);
  }
  return wav;
}

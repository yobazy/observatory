// The QR encoder for Settings › Machines › This Mac (S74): each code made
// here is read back by a small decoder written apart from the encoder (the
// function patterns, the format bits, the zigzag, the blocks, Reed–Solomon
// syndromes, byte mode). zxing-cpp read the same codes, every version and
// mask, when it was written (SPEC.md S74).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { capacity, encodeQr, gfMul, MAX_VERSION, qrPath } from "../src/nebula/qr.ts";

// ---- A decoder ----

const alignAt = (v) => {
  if (v === 1) return [];
  const table = [[], [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
  return table[v];
};

/** Which modules hold patterns, format or version bits, not data. */
function functionMap(v) {
  const n = v * 4 + 17;
  const f = Array.from({ length: n }, () => new Array(n).fill(false));
  const box = (x0, y0, w, h) => {
    for (let y = Math.max(0, y0); y < Math.min(n, y0 + h); y++) for (let x = Math.max(0, x0); x < Math.min(n, x0 + w); x++) f[y][x] = true;
  };
  box(0, 0, 9, 9); // finder, separator, format
  box(n - 8, 0, 8, 9);
  box(0, n - 8, 9, 8);
  box(6, 0, 1, n);
  box(0, 6, n, 1);
  const pos = alignAt(v);
  const last = pos.length - 1;
  pos.forEach((x, i) =>
    pos.forEach((y, j) => {
      // Not where a finder is: three of the corners.
      if (!((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0))) box(x - 2, y - 2, 5, 5);
    }),
  );
  if (v >= 7) {
    box(n - 11, 0, 3, 6);
    box(0, n - 11, 6, 3);
  }
  return f;
}

const MASKS = [
  (x, y) => (x + y) % 2 === 0,
  (x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

/** The 15 format bits as drawn beside the top-left finder, unmasked. */
function readFormat(m) {
  const at = [];
  for (let i = 0; i <= 5; i++) at.push(m[i][8]);
  at.push(m[7][8], m[8][8], m[8][7]);
  for (let i = 9; i < 15; i++) at.push(m[8][14 - i]);
  const bits = at.reduce((acc, b, i) => acc | ((b ? 1 : 0) << i), 0) ^ 0x5412;
  // BCH(15,5): the 10 low bits are the remainder of the 5 high ones.
  let rem = bits >>> 10;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  assert.equal(rem & 0x3ff, bits & 0x3ff, "the format bits check out");
  return { level: bits >>> 13, mask: (bits >>> 10) & 7 };
}

const BLOCKS_M = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5];
const ECC_M = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26];

function decode(qr) {
  const m = qr.modules;
  const n = m.length;
  const v = (n - 17) / 4;
  const { level, mask } = readFormat(m);
  assert.equal(level, 0, "level M");
  const f = functionMap(v);
  // The zigzag, two columns at a time from the right, skipping the timing column.
  const bits = [];
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let k = 0; k < n; k++) {
      for (const x of [right, right - 1]) {
        const y = ((right + 1) & 2) === 0 ? n - 1 - k : k;
        if (!f[y][x]) bits.push(m[y][x] !== MASKS[mask](x, y));
      }
    }
  }
  const total = Math.floor(bits.length / 8);
  const words = [];
  for (let i = 0; i < total; i++) words.push(bits.slice(i * 8, i * 8 + 8).reduce((a, b) => (a << 1) | (b ? 1 : 0), 0));
  // Undo the interleave: short blocks first, each data then ECC.
  const nb = BLOCKS_M[v];
  const ecc = ECC_M[v];
  const short = Math.floor(total / nb);
  const shortCount = nb - (total % nb);
  const lens = Array.from({ length: nb }, (_, i) => short - ecc + (i < shortCount ? 0 : 1));
  const blocks = lens.map(() => []);
  let p = 0;
  for (let i = 0; i < Math.max(...lens); i++) for (let b = 0; b < nb; b++) if (i < lens[b]) blocks[b].push(words[p++]);
  for (let i = 0; i < ecc; i++) for (let b = 0; b < nb; b++) blocks[b].push(words[p++]);
  // Every syndrome of every block is zero: no error, so the ECC is right.
  let alpha = 1;
  for (let i = 0; i < ecc; i++) {
    for (const block of blocks) assert.equal(block.reduce((acc, c) => gfMul(acc, alpha) ^ c, 0), 0, `syndrome ${i}`);
    alpha = gfMul(alpha, 2);
  }
  const data = blocks.flatMap((b, i) => b.slice(0, lens[i]));
  const stream = data.flatMap((byte) => [7, 6, 5, 4, 3, 2, 1, 0].map((i) => (byte >>> i) & 1));
  let at = 0;
  const take = (k) => {
    let x = 0;
    for (let i = 0; i < k; i++) x = (x << 1) | stream[at++];
    return x;
  };
  assert.equal(take(4), 0b0100, "byte mode");
  const len = take(v >= 10 ? 16 : 8);
  const out = Array.from({ length: len }, () => take(8));
  return new TextDecoder().decode(new Uint8Array(out));
}

const LINK = "observatory://pair?host=bazils-macbook-pro.taila3582d.ts.net:7443&code=WXYZ6789";

describe("the QR code of a pairing link", () => {
  it("reads back as the link, with the finder patterns in three corners", () => {
    const qr = encodeQr(LINK);
    assert.equal(decode(qr), LINK);
    assert.equal(qr.size, qr.version * 4 + 17);
    const n = qr.size;
    for (const [x, y] of [
      [0, 0],
      [n - 7, 0],
      [0, n - 7],
    ]) {
      assert.equal(qr.modules[y][x], true);
      assert.equal(qr.modules[y + 1][x + 1], false);
      assert.equal(qr.modules[y + 3][x + 3], true);
    }
    assert.equal(qr.modules[n - 8][8], true, "the dark module");
  });

  it("picks the smallest version that holds it, and every mask reads back", () => {
    assert.equal(encodeQr("hi").version, 1);
    assert.equal(encodeQr("x".repeat(capacity(1) + 1)).version, 2);
    for (let mask = 0; mask < 8; mask++) {
      const qr = encodeQr(LINK, mask);
      assert.equal(qr.mask, mask);
      assert.equal(decode(qr), LINK, `mask ${mask}`);
    }
  });

  it("holds every version up to 10, with the version bits and 16-bit lengths", () => {
    for (let v = 1; v <= MAX_VERSION; v++) {
      const text = Array.from({ length: capacity(v) }, (_, i) => "abc:/?=&.-0123"[(i * 5 + v) % 14]).join("");
      const qr = encodeQr(text);
      assert.equal(qr.version, v);
      assert.equal(decode(qr), text, `version ${v}`);
    }
    assert.equal(decode(encodeQr("é ✓ pair")), "é ✓ pair", "UTF-8");
  });

  it("refuses what's longer than version 10 holds", () => {
    assert.throws(() => encodeQr("x".repeat(capacity(MAX_VERSION) + 1)), /Too long/);
  });

  it("draws as one SVG path of unit squares inside a quiet zone", () => {
    const qr = encodeQr("hi");
    const d = qrPath(qr);
    const dark = qr.modules.flat().filter(Boolean).length;
    assert.equal(d.match(/M/g).length, dark);
    assert.ok(d.startsWith("M4 4h1v1h-1z"));
  });
});

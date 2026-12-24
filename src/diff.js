// Compares two screenshots and two lists of visible text.

/**
 * Colour steps (of 255) a pixel may differ before it counts. Two engines smooth the edges of text
 * differently, so there is room next to strong edges and almost none on a flat surface.
 */
const LEAST = 8, MOST = 32;
/** Side of a block, in points. A missing icon or label fills one. */
const BLOCK = 12;
/** Red, green, blue and what lies between them, so that a grey pattern does not hide a coloured one. */
const AXES = [[1, 0, 0], [0, 1, 0], [0, 0, 1], [1, -1, 0], [0, 1, -1], [1, 0, -1]];

/** RGB over white. */
const flat = ({ data }) => {
  const out = new Uint8Array((data.length / 4) * 3);
  for (let i = 0, o = 0; i < data.length; i += 4, o += 3) {
    const a = data[i + 3];
    for (let c = 0; c < 3; c++) out[o + c] = a === 255 ? data[i + c] : (data[i + c] * a + 255 * (255 - a)) / 255;
  }
  return out;
};

/**
 * A pixel is different when its colour is outside everything the other picture has within half a
 * point of it, in either direction. Text drawn by another engine, half a point off, passes.
 * A block is a 12 pt square: one wrong block fails a screen even when the rest is empty and equal.
 * `ignore` lists rectangles, in points, that are left out: the port's blinking caret.
 */
export function comparePixels(a, b, scale, ignore = []) {
  if (a.width !== b.width || a.height !== b.height) return { size: [[a.width, a.height], [b.width, b.height]], pixels: 100, block: 100, line: 0, blocks: [], map: null };
  const { width: W, height: H } = a, A = flat(a), B = flat(b), r = Math.max(1, Math.round(scale / 2));
  const bad = new Uint8Array(W * H);
  const lo = new Int16Array(6), hi = new Int16Array(6);
  const outside = (P, Q, x, y) => {
    lo.fill(999);
    hi.fill(-999);
    let min = 255, max = 0;
    for (let j = Math.max(0, y - r); j <= Math.min(H - 1, y + r); j++)
      for (let i = Math.max(0, x - r); i <= Math.min(W - 1, x + r); i++) {
        const q = (j * W + i) * 3;
        for (let k = 0; k < 6; k++) {
          const v = AXES[k][0] * Q[q] + AXES[k][1] * Q[q + 1] + AXES[k][2] * Q[q + 2];
          if (v < lo[k]) lo[k] = v;
          if (v > hi[k]) hi[k] = v;
        }
        for (let c = 0; c < 3; c++) {
          min = Math.min(min, P[q + c], Q[q + c]);
          max = Math.max(max, P[q + c], Q[q + c]);
        }
      }
    const room = Math.min(MOST, LEAST + (max - min) / 4), p = (y * W + x) * 3;
    for (let k = 0; k < 6; k++) {
      const v = AXES[k][0] * P[p] + AXES[k][1] * P[p + 1] + AXES[k][2] * P[p + 2];
      if (v < lo[k] - room || v > hi[k] + room) return true;
    }
    return false;
  };
  const skip = (x, y) => ignore.some(([l, t, w, h]) => x >= (l - 1) * scale && x <= (l + w + 1) * scale && y >= (t - 1) * scale && y <= (t + h + 1) * scale);
  let count = 0;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 3;
      if (Math.abs(A[i] - B[i]) <= LEAST && Math.abs(A[i + 1] - B[i + 1]) <= LEAST && Math.abs(A[i + 2] - B[i + 2]) <= LEAST) continue;
      if (!skip(x, y) && (outside(A, B, x, y) || outside(B, A, x, y))) (bad[y * W + x] = 1), count++;
    }
  // The longest unbroken straight run of wrong pixels: a border, a rule or an underline.
  let line = 0;
  if (count) {
    for (let y = 0; y < H; y++) for (let x = 0, n = 0; x < W; x++) line = Math.max(line, (n = bad[y * W + x] ? n + 1 : 0));
    for (let x = 0; x < W; x++) for (let y = 0, n = 0; y < H; y++) line = Math.max(line, (n = bad[y * W + x] ? n + 1 : 0));
  }
  const side = Math.round(BLOCK * scale), blocks = [];
  // Blocks overlap by half, so a mark on a boundary is not split in two.
  if (count) for (let y = 0; y < H; y += side / 2)
    for (let x = 0; x < W; x += side / 2) {
      let n = 0;
      for (let j = y; j < Math.min(H, y + side); j++) for (let i = x; i < Math.min(W, x + side); i++) n += bad[j * W + i];
      if (n) blocks.push({ x: x / scale, y: y / scale, share: (n / (side * side)) * 100 });
    }
  blocks.sort((p, q) => q.share - p.share);
  const round = (n) => Math.round(n * 100) / 100;
  const map = Buffer.alloc(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    const g = 255 - (255 - (B[i * 3] + B[i * 3 + 1] + B[i * 3 + 2]) / 3) * 0.25;
    map[i * 4] = bad[i] ? 225 : g;
    map[i * 4 + 1] = bad[i] ? 29 : g;
    map[i * 4 + 2] = bad[i] ? 72 : g;
    map[i * 4 + 3] = 255;
  }
  return { pixels: round((count / (W * H)) * 100), block: round(blocks[0]?.share ?? 0), line: line / scale, blocks: blocks.slice(0, 5).map((k) => ({ ...k, share: round(k.share) })), map: { width: W, height: H, data: map } };
}

const words = (list) => list.flatMap((t) => t.text.normalize("NFC").split(" ")).filter(Boolean);

/** Words on screen that only one side shows. How a line is cut into pieces does not matter. */
export function compareText(a, b) {
  const left = new Map();
  for (const w of words(a)) left.set(w, (left.get(w) ?? 0) + 1);
  const extra = [];
  for (const w of words(b)) left.get(w) ? left.set(w, left.get(w) - 1) : extra.push(w);
  return { missing: [...left].flatMap(([w, n]) => Array(n).fill(w)), extra };
}

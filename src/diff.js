// Compares two screenshots and two lists of visible text.

/**
 * Colour steps (of 255) a pixel may differ before it counts. Two engines smooth the edges of text
 * differently, so there is room next to strong edges and almost none on a flat surface.
 */
const LEAST = 8, MOST = 32;
/** Side of a block, in points. A missing button, filled icon or label fills one. */
const BLOCK = 12;
/** Smaller solid squares of wrong pixels than this, in pixels, are the grain of two text engines. */
const GRAIN = 3;
/** How far, in pixels, the same thing may sit from its place: half a point at scale 2. */
const REACH = 1;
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
 * The five squares with the most wrong pixels, none over another. They begin at any pixel: on a
 * grid, a small check box between two of them would be split and fill neither.
 */
function worst(bad, W, H, side) {
  const w = Math.max(1, W - side + 1), h = Math.max(1, H - side + 1), sums = new Uint32Array(w * h), column = new Uint32Array(W), out = [];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) column[x] += bad[y * W + x] - (y < side ? 0 : bad[(y - side) * W + x]);
    if (y < side - 1 && y < H - 1) continue;
    for (let x = 0, n = 0; x < W; x++) {
      n += column[x] - (x < side ? 0 : column[x - side]);
      if (x >= side - 1 || x === W - 1) sums[Math.max(0, y - side + 1) * w + Math.max(0, x - side + 1)] = n;
    }
  }
  while (out.length < 5) {
    const most = { n: 0 };
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++)
        if (sums[y * w + x] > most.n && !out.some((o) => Math.abs(o.x - x) < side && Math.abs(o.y - y) < side)) Object.assign(most, { x, y, n: sums[y * w + x] });
    if (!most.n) break;
    out.push(most);
  }
  return out;
}

/**
 * A pixel is different when its colour is outside everything the other picture has within a pixel
 * of it, in either direction. Text drawn by another engine, half a point off, passes at scale 2.
 * A block is a 12 pt square: one wrong block fails a screen even when the rest is empty and equal.
 * A line is a straight run of wrong pixels, and a spot the largest square of nothing but wrong
 * ones: a border, a chevron, a dot or a lost round corner covers too little to fill a block.
 * `ignore` lists rectangles, in points, that are left out: the port's blinking caret.
 */
export function comparePixels(a, b, scale, ignore = []) {
  if (a.width !== b.width || a.height !== b.height) return { size: [[a.width, a.height], [b.width, b.height]], pixels: 100, block: 100, line: 0, spot: 0, blocks: [], map: null };
  const { width: W, height: H } = a, A = flat(a), B = flat(b), r = REACH;
  const bad = new Uint8Array(W * H);
  const lo = new Int16Array(6), hi = new Int16Array(6);
  // The lightest and darkest of each channel in each picture. A strong edge is one where these are far apart.
  const min = new Int16Array(6), max = new Int16Array(6);
  const outside = (P, Q, x, y) => {
    lo.fill(999);
    hi.fill(-999);
    min.fill(255);
    max.fill(0);
    for (let j = Math.max(0, y - r); j <= Math.min(H - 1, y + r); j++)
      for (let i = Math.max(0, x - r); i <= Math.min(W - 1, x + r); i++) {
        const q = (j * W + i) * 3;
        for (let k = 0; k < 6; k++) {
          const v = AXES[k][0] * Q[q] + AXES[k][1] * Q[q + 1] + AXES[k][2] * Q[q + 2];
          if (v < lo[k]) lo[k] = v;
          if (v > hi[k]) hi[k] = v;
        }
        for (let c = 0; c < 3; c++) {
          const s = P[q + c], t = Q[q + c];
          if (s < min[c]) min[c] = s;
          if (s > max[c]) max[c] = s;
          if (t < min[c + 3]) min[c + 3] = t;
          if (t > max[c + 3]) max[c + 3] = t;
        }
      }
    let edge = 0;
    for (let c = 0; c < 6; c++) edge = Math.max(edge, max[c] - min[c]);
    const room = Math.min(MOST, LEAST + edge / 4), p = (y * W + x) * 3;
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
  let spot = 0;
  if (count) {
    // How large a wrong square ends at each pixel of the row above, and of this one.
    let above = new Uint16Array(W + 1), here = new Uint16Array(W + 1);
    for (let y = 0; y < H; y++, [above, here] = [here, above])
      for (let x = 0; x < W; x++) spot = Math.max(spot, (here[x + 1] = bad[y * W + x] ? 1 + Math.min(above[x], above[x + 1], here[x]) : 0));
    if (spot < GRAIN) spot = 0;
  }
  const round = (n) => Math.round(n * 100) / 100, side = Math.round(BLOCK * scale);
  const blocks = count ? worst(bad, W, H, side).map(({ x, y, n }) => ({ x: x / scale, y: y / scale, share: round((n / (side * side)) * 100) })) : [];
  const map = Buffer.alloc(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    const g = 255 - (255 - (B[i * 3] + B[i * 3 + 1] + B[i * 3 + 2]) / 3) * 0.25;
    map[i * 4] = bad[i] ? 225 : g;
    map[i * 4 + 1] = bad[i] ? 29 : g;
    map[i * 4 + 2] = bad[i] ? 72 : g;
    map[i * 4 + 3] = 255;
  }
  return { pixels: round((count / (W * H)) * 100), block: blocks[0]?.share ?? 0, line: round(line / scale), spot: round(spot / scale), blocks, map: { width: W, height: H, data: map } };
}

/** Characters that take no room: where a word may break, which way it runs, how a sign is drawn. */
const UNSEEN = /[\u00AD\u061C\u200B\u200E\u200F\u202A-\u202E\u2060\u2066-\u2069\uFE0E\uFE0F]/g;
const written = (t) => t.text.normalize("NFC").replace(UNSEEN, "");
const split = (t) => written(t).split(" ").filter(Boolean);
/** `of` is the text that a word is in, `at` its place there, and `wide` about how wide it is. */
const words = (list) => list.flatMap((t, of) => split(t).map((word, at) => ({ word, rect: t.rect, rtl: t.rtl, of, at, wide: (t.rect[2] * word.length) / written(t).length })));

/** How much two boxes [x, y, width, height] share, across (0) or down (1), give or take a point. */
const shared = (a, b, i) => Math.min(a[i] + a[i + 2], b[i] + b[i + 2]) - Math.max(a[i], b[i]) + 1;
/** In the same line when they share half of the lower one. */
const level = (a, b) => shared(a, b, 1) >= Math.min(a[3], b[3]) / 2;
/** Two words are in the same place when their texts share half of the smaller one, or enough for the word. */
const meet = (a, b) => level(a.rect, b.rect) && shared(a.rect, b.rect, 0) >= Math.min(a.rect[2] / 2, b.rect[2] / 2, a.wide, b.wide);

/** Texts or words by their places: line by line, and in a line from left to right, or `back`. */
function reading(list, back) {
  const middle = (w) => w.rect[1] + w.rect[3] / 2, out = [];
  for (const w of [...list].sort((a, b) => middle(a) - middle(b))) {
    const line = out.at(-1);
    line && middle(w) < line[0].rect[1] + line[0].rect[3] ? line.push(w) : out.push([w]);
  }
  return out.flatMap((line) => line.sort((a, b) => (back ? b.rect[0] - a.rect[0] : a.rect[0] - b.rect[0]) || a.of - b.of || a.at - b.at));
}
const RIGHT_TO_LEFT = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;
/** Whether these texts or words may stand from right to left: their letters do, or the page says so. */
const backwards = (list) => list.some((t) => t.rtl || RIGHT_TO_LEFT.test(t.text ?? t.word));

/**
 * The orders in which a person may read a list that is in the order of the page. The box of a text
 * that goes on in the next line says little about where it begins, so the page's own order counts
 * too, unless a place speaks against it. `back` is for lines that may stand from right to left.
 */
function orders(list, back) {
  const over = ({ rect: t }, { rect: o }) => t[1] + t[3] <= o[1] + 1 || (level(t, o) && t[0] + t[2] <= o[0] + 1);
  return [reading(list), ...(back ? [reading(list, true)] : []), ...(back || !list.some((t, i) => i && over(t, list[i - 1])) ? [list] : [])];
}

/** What texts say one after the other: the letters, and how many come before each space and before each end of a text. */
function line(list) {
  const spaces = new Set(), ends = new Set();
  let letters = "";
  for (const t of list) {
    for (const [i, word] of split(t).entries()) {
      if (i) spaces.add(letters.length);
      letters += word;
    }
    ends.add(letters.length);
  }
  return { letters, spaces, ends };
}
/** They read the same when each space of one is in the other too, or may be there because a text ends. */
const alike = (p, q) => p.letters === q.letters && [[p, q], [q, p]].every(([a, b]) => [...a.spaces].every((n) => b.spaces.has(n) || b.ends.has(n)));

/** Leaves out the texts that lie over each other and read the same, however each side cuts them into pieces. */
function unlike(a, b) {
  const all = [...a, ...b], mine = new Set(a), left = new Set(all), same = new Set();
  for (const first of left) {
    const group = new Set([first]);
    for (const t of group) {
      left.delete(t);
      for (const o of left) if (mine.has(t) !== mine.has(o) && level(t.rect, o.rect) && shared(t.rect, o.rect, 0) > 3) group.add(o);
    }
    const [here, there] = [a, b].map((side) => orders(side.filter((t) => group.has(t)), backwards([...group])).map(line));
    if (here.some((l) => there.some((m) => alike(l, m)))) group.forEach((t) => same.add(t));
  }
  return [a, b].map((side) => side.filter((t) => !same.has(t)));
}

/** Texts whose words are all there, but that the other side shows in another order: 3 of 5 and 5 of 3. */
function turned(pairs, mine, other) {
  const by = new Map(), out = [], said = (list) => list.map((w) => w.word).join(" "), inOrder = (list) => list.sort((a, b) => a.of - b.of || a.at - b.at);
  for (const p of pairs) by.set(p[mine].of, [...(by.get(p[mine].of) ?? []), p]);
  for (const own of by.values()) {
    const here = said(inOrder(own.map((p) => p[mine]))), theirs = orders(inOrder(own.map((p) => p[other])), backwards(own.flatMap((p) => [p.l, p.r]))).map(said);
    if (!theirs.includes(here)) out.push([here, theirs[0]]);
  }
  return out;
}

/**
 * Words that only one side shows. A word counts as shown when the other side has it in the same
 * place, so two values that changed places are two mistakes. How a line is cut into pieces does
 * not matter: 24, : and 59 next to each other are 24:59.
 */
export function compareText(a, b) {
  const [left, right] = unlike(a, b).map(words), taken = new Map();
  const free = (l) => right.some((r, j) => !taken.has(j) && r.word === l.word && meet(l, r) && taken.set(j, l));
  // Only when every such word is taken does one of them have to move. Else two that are alike change places.
  const take = (l, seen) => free(l) || right.some((r, j) => !seen.has(j) && r.word === l.word && meet(l, r) && (seen.add(j), !taken.has(j) || take(taken.get(j), seen)) && taken.set(j, l));
  let missing = left.filter((l) => !take(l, new Set())), extra = right.filter((_, j) => !taken.has(j));
  const pairs = [...taken].map(([j, l]) => ({ l, r: right[j] }));
  const joined = (whole, pieces, pair) => whole.filter((w) => {
    const near = pieces.filter((p) => meet(p, w));
    for (const row of [near, reading(near)])
      for (let i = 0; i < row.length; i++)
        // Between two words of one text there is a space, so they are not one word.
        for (let j = i + 2, said = row[i].word; j <= row.length && w.word.startsWith(said) && row[j - 1].of !== row[j - 2].of; j++)
          if ((said += row[j - 1].word) === w.word) return row.slice(i, j).forEach((p) => pieces.splice(pieces.indexOf(p), 1)), pairs.push(pair(w, { ...row[i], word: said })), false;
    return true;
  });
  extra = joined(extra, missing, (r, l) => ({ l, r }));
  missing = joined(missing, extra, (l, r) => ({ l, r }));
  const moved = new Map();
  for (const [here, there] of turned(pairs, "l", "r")) moved.set(here, there);
  for (const [there, here] of turned(pairs, "r", "l")) if (![...moved].some(([h, t]) => h.includes(here) || t.includes(there))) moved.set(here, there);
  return { missing: [...missing.map((w) => w.word), ...moved.keys()], extra: [...extra.map((w) => w.word), ...moved.values()] };
}

// Just enough PNG for screenshots: 8 bits, no interlace. Reads any colour type, writes RGBA.
import zlib from "node:zlib";

const SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

export function decode(buf) {
  if (!buf.subarray(0, 8).equals(SIG)) throw new Error("not a PNG");
  let at = 8, head, plte, trns;
  const idat = [];
  while (at < buf.length) {
    const n = buf.readUInt32BE(at), type = buf.toString("latin1", at + 4, at + 8), d = buf.subarray(at + 8, at + 8 + n);
    if (type === "IHDR") head = { width: d.readUInt32BE(0), height: d.readUInt32BE(4), depth: d[8], type: d[9], lace: d[12] };
    else if (type === "PLTE") plte = d;
    else if (type === "tRNS") trns = d;
    else if (type === "IDAT") idat.push(d);
    at += n + 12;
  }
  const { width, height, depth, type, lace } = head;
  if (depth !== 8 || lace) throw new Error("only 8-bit PNGs without interlacing are supported");
  const ch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type], row = width * ch;
  const raw = zlib.inflateSync(Buffer.concat(idat)), px = Buffer.alloc(row * height);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (row + 1)], from = y * (row + 1) + 1, to = y * row;
    if (!f || (f === 2 && !y)) {
      raw.copy(px, to, from, from + row);
      continue;
    }
    for (let x = 0; x < row; x++) {
      const i = to + x, a = x >= ch ? px[i - ch] : 0, b = y ? px[i - row] : 0;
      let p;
      if (f === 1) p = a;
      else if (f === 2) p = b;
      else if (f === 3) p = (a + b) >> 1;
      else {
        const c = x >= ch && y ? px[i - row - ch] : 0;
        const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
        p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      px[i] = raw[from + x] + p;
    }
  }
  if (ch === 4) return { width, height, data: px };
  const data = Buffer.alloc(width * height * 4, 255);
  for (let i = 0, o = 0; i < px.length; i += ch, o += 4) {
    if (type === 3) {
      const k = px[i];
      data[o] = plte[k * 3];
      data[o + 1] = plte[k * 3 + 1];
      data[o + 2] = plte[k * 3 + 2];
      if (trns && k < trns.length) data[o + 3] = trns[k];
    } else {
      data[o] = px[i];
      data[o + 1] = px[ch < 3 ? i : i + 1];
      data[o + 2] = px[ch < 3 ? i : i + 2];
      if (ch === 2) data[o + 3] = px[i + 1];
    }
  }
  return { width, height, data };
}

export function encode({ width, height, data }) {
  const raw = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y++) data.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  const chunk = (type, d) => {
    const b = Buffer.alloc(d.length + 12);
    b.writeUInt32BE(d.length);
    b.write(type, 4, "latin1");
    d.copy(b, 8);
    b.writeUInt32BE(zlib.crc32(b.subarray(4, d.length + 8)), d.length + 8);
    return b;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width);
  head.writeUInt32BE(height, 4);
  head.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([SIG, chunk("IHDR", head), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

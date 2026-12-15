import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
const file = readFileSync(process.argv[2]),
  w = file.readUInt32BE(16),
  h = file.readUInt32BE(20);
if (file[25] !== 6 || file[24] !== 8 || file[28]) throw Error('expected non-interlaced RGBA8');
let buffers = [];
for (let i = 8; i < file.length; ) {
  const n = file.readUInt32BE(i);
  if (file.toString('ascii', i + 4, i + 8) === 'IDAT') buffers.push(file.subarray(i + 8, i + 8 + n));
  i += n + 12;
}
const bytes = inflateSync(Buffer.concat(buffers)),
  stride = w * 4 + 1,
  hist = new Uint32Array(256);
let x1 = w,
  y1 = h,
  x2 = 0,
  y2 = 0;
for (let y = 0; y < h; y++) {
  const start = stride * y;
  for (let x = 0; x < w; x++) {
    const i = start + 4 + x * 4,
      a = x ? bytes[i - 4] : 0,
      b = y ? bytes[i - stride] : 0,
      c = x && y ? bytes[i - stride - 4] : 0,
      p = a + b - c;
    const u = Math.abs(p - a),
      v = Math.abs(p - b),
      t = Math.abs(p - c);
    const f = bytes[start];
    bytes[i] +=
      f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : f === 4 ? (u <= v && u <= t ? a : v <= t ? b : c) : 0;
    hist[bytes[i]]++;
    if (bytes[i] > 0) {
      x1 = Math.min(x1, x);
      y1 = Math.min(y1, y);
      x2 = Math.max(x2, x);
      y2 = Math.max(y2, y);
    }
  }
}
console.log(
  JSON.stringify({
    width: w,
    height: h,
    bounds: [x1, y1, x2, y2],
    transparent: hist[0],
    partiallyCovered: w * h - hist[0] - hist[255],
    solid: hist[255],
  }),
);

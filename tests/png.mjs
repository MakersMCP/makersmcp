// PNG files for the tests of the pictures an answer shows: one of any kind, and the ways one can be broken.
import { deflateSync } from 'node:zlib';

const START = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** One part of a PNG. Its check sum is left at zero, which no reader of makersmcp's looks at. */
export function chunk(type, data = Buffer.alloc(0)) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'latin1');
  return Buffer.concat([head, data, Buffer.alloc(4)]);
}

/**
 * A PNG of `width` by `height`, each pixel as `at(x, y)` gives it, [r, g, b] or [r, g, b, a] with `alpha`. `filter` is the filter
 * of every row, or one for each by its place, `header` changes the header's bytes, and `more` are parts put after it.
 */
export function png(width, height, at, { alpha = false, filter = 0, header = {}, more = [], end = true, extra = 0 } = {}) {
  const channels = alpha ? 4 : 3;
  const stride = width * channels;
  const rows = Buffer.alloc((stride + 1) * height + extra);
  const line = Array.from({ length: 2 }, () => new Uint8Array(stride));
  for (let y = 0; y < height; y += 1) {
    const [now, above] = y % 2 ? [line[1], line[0]] : [line[0], line[1]];
    for (let x = 0; x < width; x += 1) now.set(at(x, y).slice(0, channels), x * channels);
    const kind = typeof filter === 'function' ? filter(y) : filter;
    const start = y * (stride + 1);
    rows[start] = kind;
    for (let i = 0; i < stride; i += 1) {
      const a = i < channels ? 0 : now[i - channels];
      const b = y ? above[i] : 0;
      const c = i < channels || !y ? 0 : above[i - channels];
      const p = a + b - c;
      const near = [a, b, c].map(value => Math.abs(p - value));
      const paeth = near[0] <= near[1] && near[0] <= near[2] ? a : near[1] <= near[2] ? b : c;
      rows[start + 1 + i] = now[i] - [0, a, b, (a + b) >> 1, paeth][kind];
    }
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(header.width ?? width, 0);
  head.writeUInt32BE(header.height ?? height, 4);
  head.set([header.bits ?? 8, header.color ?? (alpha ? 6 : 2), 0, 0, header.interlaced ?? 0], 8);
  const data = deflateSync(rows, { level: 1 });
  return Buffer.concat([START, chunk('IHDR', head), ...more, chunk('IDAT', data.subarray(0, 100)), chunk('IDAT', data.subarray(100)), ...(end ? [chunk('IEND')] : [])]);
}

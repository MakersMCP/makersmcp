/**
 * The worker thread that makes the small copies of a job's pictures (pictures.ts), in plain Node: a PNG reader on Node's own
 * zlib, a box filter and a baseline JPEG writer, so no program is started and no package is needed, on a computer whose kits need
 * Chrome alone and on a hosted worker alike. The pictures are ones a kit drew, and still any byte of them may be anybody's, so
 * everything is held before it is made: the sides by the header, the pixels inflated by exactly the bytes that header needs, and
 * each chunk and segment by the file's end. Whatever is not one of the few kinds the kits write gives no copy.
 *
 * Only pixels are passed on. A PNG's text parts, as the page's address easyscreenshotkit writes into its own, are left behind with
 * the file, and a JPEG that goes as it is loses its comments and every segment a program adds of its own.
 */
import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import { inflateSync } from 'node:zlib';

/** The most pixels a PNG may have, and the most a side of it, by its header. */
export const PIXELS_MOST = 10_000_000;
export const SIDE_MOST = 5000;
/** An upright picture is never drawn smaller than this share of itself, as its letters are lost below it: its longer side goes up to UPRIGHT_SIDE for that. */
export const SHARE_LEAST = 0.55;
export const UPRIGHT_SIDE = 1568;
/** Past this height an upright picture is cut into two parts that overlap by OVERLAP pixels, more than a row of the kits' sheets. */
export const WHOLE_MOST = 2850;
export const OVERLAP = 300;
/** The most bytes of a copy made here, and of a JPEG of a kit's that goes as it is. */
export const COPY_MOST = 128 * 1024;
export const JPEG_MOST = 200 * 1024;
/** The sides a kit file may ask for, the smaller of which is tried where a copy is too large. */
export const SIDES = [768, 1024, 1280, 1568] as const;
/** The quality of a copy, and the one tried before a smaller side. */
const QUALITY = 50;
const QUALITY_LOW = 35;

/** A copy: a whole JPEG file, and its size in pixels. */
export interface Copy {
  data: Uint8Array;
  width: number;
  height: number;
}

/** The pixels of a PNG as its rows hold them once unfiltered, each after the byte that named its filter. */
interface Pixels {
  width: number;
  height: number;
  /** 3 for RGB, 4 with an alpha. */
  channels: number;
  rows: Uint8Array;
}

/** A picture this file does not take. Its words are for a test, as no answer says why a copy is missing. */
class NotTaken extends Error {}

const PNG_START = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** A PNG of 8 bit RGB or RGBA that is not interlaced, as every picture of the kits is, unfiltered in place. */
export function readPng(bytes: Uint8Array): Pixels {
  const file = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (!PNG_START.every((byte, i) => file[i] === byte)) throw new NotTaken('no PNG');
  let header: { width: number; height: number; channels: number } | undefined;
  const data: Buffer[] = [];
  let ended = false;
  for (let at = 8; !ended;) {
    if (at + 12 > file.length) throw new NotTaken('cut short');
    const length = file.readUInt32BE(at);
    if (length > file.length - at - 12) throw new NotTaken('cut short');
    const type = file.toString('latin1', at + 4, at + 8);
    const chunk = file.subarray(at + 8, at + 8 + length);
    at += 12 + length;
    if (!header) {
      if (type !== 'IHDR' || length !== 13) throw new NotTaken('no header');
      const [width, height] = [chunk.readUInt32BE(0), chunk.readUInt32BE(4)];
      if (!width || !height || width > SIDE_MOST || height > SIDE_MOST || width * height > PIXELS_MOST) throw new NotTaken('too large');
      const channels = ({ 2: 3, 6: 4 } as Record<number, number>)[chunk[9]!];
      if (chunk[8] !== 8 || !channels || chunk[10] !== 0 || chunk[11] !== 0 || chunk[12] !== 0) throw new NotTaken('another kind');
      header = { width, height, channels };
    } else if (type === 'IDAT') data.push(chunk);
    else if (type === 'IEND') ended = true;
    // A second header, a color that stands for clear, and a part no reader may pass over, whose name starts with a capital.
    else if (type === 'tRNS' || (type !== 'PLTE' && /^[A-Z]/.test(type))) throw new NotTaken('another kind');
  }
  const { width, height, channels } = header!;
  const stride = width * channels + 1;
  // Exactly the bytes the header needs: one more, as of a small file that unpacks to gigabytes, throws in zlib.
  const rows = inflateSync(Buffer.concat(data), { maxOutputLength: stride * height });
  if (rows.length !== stride * height) throw new NotTaken('cut short');
  unfilter(rows, height, stride, channels);
  return { width, height, channels, rows };
}

/** Undoes each row's filter, in place, as the PNG specification gives the five. */
function unfilter(rows: Uint8Array, height: number, stride: number, channels: number): void {
  for (let y = 0; y < height; y += 1) {
    const start = y * stride + 1;
    const end = start + stride - 1;
    const first = start + channels;
    const filter = rows[start - 1]!;
    if (filter > 4) throw new NotTaken('another filter');
    // The row above the first is all zero, so there up adds nothing, average half of the left and Paeth the left.
    const up = y > 0 ? stride : 0;
    if (filter === 1 || (filter === 4 && !up)) {
      for (let i = first; i < end; i += 1) rows[i] = rows[i]! + rows[i - channels]!;
    } else if (filter === 2 && up) {
      for (let i = start; i < end; i += 1) rows[i] = rows[i]! + rows[i - up]!;
    } else if (filter === 3) {
      for (let i = start; i < end; i += 1) rows[i] = rows[i]! + (((i < first ? 0 : rows[i - channels]!) + (up ? rows[i - up]! : 0)) >> 1);
    } else if (filter === 4) {
      for (let i = start; i < first; i += 1) rows[i] = rows[i]! + rows[i - up]!;
      for (let i = first; i < end; i += 1) {
        const left = rows[i - channels]!;
        const above = rows[i - up]!;
        const corner = rows[i - up - channels]!;
        const toLeft = Math.abs(above - corner);
        const toAbove = Math.abs(left - corner);
        const toCorner = Math.abs(left + above - 2 * corner);
        rows[i] = rows[i]! + (toLeft <= toAbove && toLeft <= toCorner ? left : toAbove <= toCorner ? above : corner);
      }
    }
  }
}

/** Which of `from` pixels each of `to` takes, and how much of each, so that the shares of one add up to 1. */
function shares(from: number, to: number): { first: Int32Array; weights: Float32Array[] } {
  const first = new Int32Array(to);
  const weights: Float32Array[] = [];
  for (let i = 0; i < to; i += 1) {
    const start = (i * from) / to;
    const end = ((i + 1) * from) / to;
    first[i] = Math.floor(start);
    const row = new Float32Array(Math.min(from, Math.ceil(end)) - first[i]!);
    for (let k = 0; k < row.length; k += 1) row[k] = ((Math.min(end, first[i]! + k + 1) - Math.max(start, first[i]! + k)) * to) / from;
    weights.push(row);
  }
  return { first, weights };
}

/**
 * The rows `top` to `top + rows` of a picture, drawn `width` by `height`, never larger: each pixel is the average of those it
 * stands for, what is clear on white. RGB, three bytes a pixel. A row is read once or twice, so no whole picture is built beside it.
 */
export function shrink(picture: Pixels, top: number, rows: number, width: number, height: number): Uint8Array {
  const across = shares(picture.width, width);
  const down = shares(rows, height);
  const { channels } = picture;
  const stride = picture.width * channels + 1;
  const small = new Uint8Array(width * height * 3);
  const sum = new Float32Array(width * 3);
  const line = new Float32Array(width * 3);
  let drawn = -1;
  // The row `y` of the picture, drawn as wide as the copy.
  const draw = (y: number) => {
    if (drawn === y) return;
    drawn = y;
    const start = (top + y) * stride + 1;
    for (let x = 0; x < width; x += 1) {
      const weights = across.weights[x]!;
      let [r, g, b] = [0, 0, 0];
      let at = start + across.first[x]! * channels;
      for (let k = 0; k < weights.length; k += 1, at += channels) {
        const weight = weights[k]!;
        const alpha = channels === 4 ? picture.rows[at + 3]! : 255;
        const seen = (weight * alpha) / 255;
        const white = 255 * (weight - seen);
        r += picture.rows[at]! * seen + white;
        g += picture.rows[at + 1]! * seen + white;
        b += picture.rows[at + 2]! * seen + white;
      }
      line[x * 3] = r;
      line[x * 3 + 1] = g;
      line[x * 3 + 2] = b;
    }
  };
  for (let y = 0; y < height; y += 1) {
    sum.fill(0);
    const weights = down.weights[y]!;
    for (let k = 0; k < weights.length; k += 1) {
      draw(down.first[y]! + k);
      const weight = weights[k]!;
      for (let i = 0; i < sum.length; i += 1) sum[i] = sum[i]! + line[i]! * weight;
    }
    const at = y * width * 3;
    for (let i = 0; i < sum.length; i += 1) small[at + i] = Math.min(255, sum[i]! + 0.5);
  }
  return small;
}

// The JPEG standard's own tables (ITU-T T.81, annex K), which nearly every writer uses.
/** The order in which a block's 64 numbers are written. */
const ZIGZAG = [
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28,
  35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
];
const BRIGHT_STEPS = [
  16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62,
  18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99,
];
const COLOR_STEPS = [
  17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99,
];
/** The codes for a block's first number and for its others, brightness and color: how many codes of each length from 1 to 16 bits, and what each means. */
interface Codes {
  counts: number[];
  values: number[];
}
const FIRST_CODES: Codes[] = [
  { counts: [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0], values: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
  { counts: [0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0], values: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
];
const OTHER_CODES: Codes[] = [
  {
    counts: [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 125],
    values: [...Buffer.from(
      '01020300041105122131410613516107227114328191a1082342b1c11552d1f02433627282090a161718191a25262728292a3435363738393a43444546474849'
      + '4a535455565758595a636465666768696a737475767778797a838485868788898a92939495969798999aa2a3a4a5a6a7a8a9aab2b3b4b5b6b7b8b9bac2c3c4c5'
      + 'c6c7c8c9cad2d3d4d5d6d7d8d9dae1e2e3e4e5e6e7e8e9eaf1f2f3f4f5f6f7f8f9fa', 'hex')],
  },
  {
    counts: [0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 119],
    values: [...Buffer.from(
      '000102031104052131061241510761711322328108144291a1b1c109233352f0156272d10a162434e125f11718191a262728292a35363738393a434445464748'
      + '494a535455565758595a636465666768696a737475767778797a82838485868788898a92939495969798999aa2a3a4a5a6a7a8a9aab2b3b4b5b6b7b8b9bac2c3'
      + 'c4c5c6c7c8c9cad2d3d4d5d6d7d8d9dae2e3e4e5e6e7e8e9eaf2f3f4f5f6f7f8f9fa', 'hex')],
  },
];

/** The code and its length in bits for each value, by the value. */
function codesOf({ counts, values }: Codes): { code: Int32Array; bits: Int32Array } {
  const code = new Int32Array(256);
  const bits = new Int32Array(256);
  let next = 0;
  let at = 0;
  counts.forEach((count, i) => {
    for (let n = 0; n < count; n += 1, at += 1) {
      code[values[at]!] = next;
      bits[values[at]!] = i + 1;
      next += 1;
    }
    next <<= 1;
  });
  return { code, bits };
}

/** What each of a row's 8 pixels gives each of its 8 waves, as the standard's transform weighs them. */
const WAVES = Float32Array.from({ length: 64 }, (_, i) => Math.cos((((i >> 3) * 2 + 1) * (i & 7) * Math.PI) / 16) * (i & 7 ? 0.5 : Math.SQRT1_2 / 2));

/** RGB pixels as a baseline JPEG file, its color at half the size each way, at a quality from 1 to 100 as most writers count it. */
export function writeJpeg(pixels: Uint8Array, width: number, height: number, quality: number): Uint8Array {
  const scale = quality < 50 ? 5000 / quality : 200 - 2 * quality;
  const steps = [BRIGHT_STEPS, COLOR_STEPS].map(table => table.map(step => Math.min(255, Math.max(1, Math.floor((step * scale + 50) / 100)))));
  const segment = (marker: number, body: number[]) => Buffer.from([0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 0xff, ...body]);
  const head = [
    Buffer.from([0xff, 0xd8]),
    segment(0xe0, JFIF),
    ...steps.map((table, i) => segment(0xdb, [i, ...ZIGZAG.map(at => table[at]!)])),
    segment(0xc0, [8, height >> 8, height & 0xff, width >> 8, width & 0xff, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]),
    ...FIRST_CODES.map(({ counts, values }, i) => segment(0xc4, [i, ...counts, ...values])),
    ...OTHER_CODES.map(({ counts, values }, i) => segment(0xc4, [16 + i, ...counts, ...values])),
    segment(0xda, [3, 1, 0, 2, 0x11, 3, 0x11, 0, 63, 0]),
  ];

  // Whole blocks of 16 by 16, the last pixel of a row and the last row standing for what is past them.
  const wide = Math.ceil(width / 16) * 16;
  const high = Math.ceil(height / 16) * 16;
  const bright = new Float32Array(wide * high);
  const blue = new Float32Array((wide * high) / 4);
  const red = new Float32Array((wide * high) / 4);
  for (let y = 0; y < high; y += 1) {
    const row = Math.min(y, height - 1) * width;
    for (let x = 0; x < wide; x += 1) {
      const at = (row + Math.min(x, width - 1)) * 3;
      const [r, g, b] = [pixels[at]!, pixels[at + 1]!, pixels[at + 2]!];
      const half = ((y >> 1) * wide) / 2 + (x >> 1);
      bright[y * wide + x] = 0.299 * r + 0.587 * g + 0.114 * b - 128;
      blue[half]! += (-0.168736 * r - 0.331264 * g + 0.5 * b) / 4;
      red[half]! += (0.5 * r - 0.418688 * g - 0.081312 * b) / 4;
    }
  }

  let out = Buffer.allocUnsafe(wide * high + 65_536);
  let length = 0;
  let held = 0;
  let heldBits = 0;
  const put = (code: number, bits: number) => {
    held = (held << bits) | code;
    heldBits += bits;
    while (heldBits >= 8) {
      const byte = (held >> (heldBits - 8)) & 0xff;
      out[length++] = byte;
      // A byte of all ones would start a marker, so a zero stands after it.
      if (byte === 0xff) out[length++] = 0;
      heldBits -= 8;
    }
    held &= (1 << heldBits) - 1;
  };
  const first = FIRST_CODES.map(codesOf);
  const others = OTHER_CODES.map(codesOf);
  const half = new Float32Array(64);
  const numbers = new Int32Array(64);
  const last = [0, 0, 0];
  const number = (value: number, bits: number) => put(value < 0 ? value + (1 << bits) - 1 : value, bits);
  const block = (plane: Float32Array, stride: number, left: number, top: number, kind: 0 | 1, component: number) => {
    for (let y = 0; y < 8; y += 1) {
      const at = (top + y) * stride + left;
      for (let u = 0; u < 8; u += 1) {
        let sum = 0;
        for (let x = 0; x < 8; x += 1) sum += plane[at + x]! * WAVES[x * 8 + u]!;
        half[y * 8 + u] = sum;
      }
    }
    let end = 0;
    for (let i = 0; i < 64; i += 1) {
      const at = ZIGZAG[i]!;
      let sum = 0;
      for (let y = 0; y < 8; y += 1) sum += half[y * 8 + (at & 7)]! * WAVES[y * 8 + (at >> 3)]!;
      numbers[i] = Math.round(sum / steps[kind]![at]!);
      if (numbers[i]) end = i;
    }
    const change = numbers[0]! - last[component]!;
    last[component] = numbers[0]!;
    const changeBits = 32 - Math.clz32(Math.abs(change));
    put(first[kind]!.code[changeBits]!, first[kind]!.bits[changeBits]!);
    if (changeBits) number(change, changeBits);
    const { code, bits } = others[kind]!;
    let zeros = 0;
    for (let i = 1; i <= end; i += 1) {
      const value = numbers[i]!;
      if (!value) {
        zeros += 1;
        continue;
      }
      for (; zeros > 15; zeros -= 16) put(code[0xf0]!, bits[0xf0]!);
      const size = 32 - Math.clz32(Math.abs(value));
      put(code[zeros * 16 + size]!, bits[zeros * 16 + size]!);
      number(value, size);
      zeros = 0;
    }
    if (end < 63) put(code[0]!, bits[0]!);
  };
  for (let y = 0; y < high; y += 16) {
    for (let x = 0; x < wide; x += 16) {
      // Six blocks take less than this, each byte of theirs doubled.
      if (length + 8192 > out.length) out = Buffer.concat([out, Buffer.allocUnsafe(out.length)]);
      block(bright, wide, x, y, 0, 0);
      block(bright, wide, x + 8, y, 0, 0);
      block(bright, wide, x, y + 8, 0, 0);
      block(bright, wide, x + 8, y + 8, 0, 0);
      block(blue, wide / 2, x / 2, y / 2, 1, 1);
      block(red, wide / 2, x / 2, y / 2, 1, 2);
    }
  }
  // The last byte is filled up with ones.
  if (heldBits) put((1 << (8 - heldBits)) - 1, 8 - heldBits);
  return Buffer.concat([...head, out.subarray(0, length), Buffer.from([0xff, 0xd9])]);
}

/** The segment that says a JPEG's color is brightness, blue and red: the name, version 1.1, square pixels and no small picture of its own. */
const JFIF = [0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0];

/**
 * A JPEG a kit wrote, as launch-film's contact sheet, as it is but for its comments and the segments programs add of their own
 * (APP1 to APP15, as a camera's or an editor's), whose words no one asked to pass on, and what stands after its end. Plain Node
 * draws no JPEG smaller, so one over JPEG_MOST or longer than WHOLE_MOST on a side is not taken, and neither is one that is no
 * picture of three colors from its start to its end mark.
 */
export function cleanJpeg(bytes: Uint8Array): Copy {
  const file = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (file.length > JPEG_MOST) throw new NotTaken('too large');
  if (file[0] !== 0xff || file[1] !== 0xd8) throw new NotTaken('no JPEG');
  const kept: Buffer[] = [file.subarray(0, 2)];
  let size: { width: number; height: number } | undefined;
  let scans = 0;
  let at = 2;
  for (;;) {
    if (file[at] !== 0xff) throw new NotTaken('cut short');
    while (file[at + 1] === 0xff) at += 1;
    const marker = file[at + 1];
    if (marker === undefined) throw new NotTaken('cut short');
    if (marker === 0xd9) break;
    if (at + 4 > file.length) throw new NotTaken('cut short');
    const end = at + 2 + file.readUInt16BE(at + 2);
    if (end > file.length || end < at + 4) throw new NotTaken('cut short');
    const segment = file.subarray(at, end);
    at = end;
    if (marker === 0xc0 || marker === 0xc2) {
      // One frame, of 8 bits and three colors.
      if (size || segment.length < 19 || segment[4] !== 8 || segment[9] !== 3) throw new NotTaken('another kind');
      size = { height: segment.readUInt16BE(5), width: segment.readUInt16BE(7) };
      if (!size.width || !size.height || Math.max(size.width, size.height) > WHOLE_MOST) throw new NotTaken('too large');
      kept.push(segment);
    } else if (marker === 0xda) {
      if (!size) throw new NotTaken('another kind');
      scans += 1;
      // The scan's own bytes go on to the next marker that is no restart and no byte of all ones with a zero after it.
      for (;;) {
        at = file.indexOf(0xff, at);
        if (at < 0) throw new NotTaken('cut short');
        const next = file[at + 1];
        if (next === 0 || (next !== undefined && next >= 0xd0 && next <= 0xd7)) at += 2;
        else break;
      }
      kept.push(file.subarray(end - segment.length, at));
    } else if (marker === 0xc4 || marker === 0xdb || marker === 0xdd) {
      kept.push(segment);
    } else if (marker === 0xe0) {
      // Its first words alone, as what may follow them is a small picture of its own.
      if (kept.length === 1 && segment.toString('latin1', 4, 9) === 'JFIF\0') kept.push(Buffer.from([0xff, 0xe0, 0, 16, ...JFIF]));
    } else if (marker === 0xee && segment.toString('latin1', 4, 9) === 'Adobe') {
      // It may say that the colors are another three, which the picture without it would lose.
      throw new NotTaken('another kind');
    } else if (marker !== 0xfe && !(marker >= 0xe1 && marker <= 0xef)) {
      throw new NotTaken('another kind');
    }
  }
  if (!size || !scans) throw new NotTaken('cut short');
  return { data: Buffer.concat([...kept, Buffer.from([0xff, 0xd9])]), ...size };
}

/** The rows a copy, or each of the two parts of one, shows of a picture, and its longer side. */
export function partsOf(width: number, height: number, side: number): Array<{ top: number; rows: number; side: number }> {
  if (height <= width) return [{ top: 0, rows: height, side }];
  if (height <= WHOLE_MOST) return [{ top: 0, rows: height, side: Math.max(side, Math.min(UPRIGHT_SIDE, Math.ceil(height * SHARE_LEAST))) }];
  const rows = Math.ceil((height + OVERLAP) / 2);
  return [0, height - rows].map(top => ({ top, rows, side: UPRIGHT_SIDE }));
}

/** One copy of the rows of a picture, at most COPY_MOST: at a lower quality, and then at the next smaller side, where it is larger. */
function copyOf(picture: Pixels, { top, rows, side }: { top: number; rows: number; side: number }): Copy {
  const longer = Math.max(picture.width, rows);
  const smaller = Math.max(0, ...SIDES.filter(entry => entry < side));
  for (const [at, qualities] of [[side, [QUALITY, QUALITY_LOW]], [smaller, [QUALITY_LOW]]] as const) {
    const share = Math.min(1, at / longer);
    if (!at || (at === smaller && (longer <= smaller || (rows > picture.width && share < SHARE_LEAST)))) break;
    const width = Math.max(1, Math.round(picture.width * share));
    const height = Math.max(1, Math.round(rows * share));
    const pixels = shrink(picture, top, rows, width, height);
    for (const quality of qualities) {
      const data = writeJpeg(pixels, width, height, quality);
      if (data.length <= COPY_MOST) return { data, width, height };
    }
  }
  throw new NotTaken('too large');
}

/**
 * The copies of one picture, told by its first bytes and never by its name: a kit's JPEG as it is, or a PNG as one copy or as
 * two parts, at most `most` of them. Throws where there is none, or not all of it.
 */
export function copiesOf(bytes: Uint8Array, side: number, most = 2): Copy[] {
  if (bytes[0] === 0xff) return [cleanJpeg(bytes)];
  const picture = readPng(bytes);
  const parts = partsOf(picture.width, picture.height, side);
  if (parts.length > most) throw new NotTaken('no room');
  return parts.map(part => copyOf(picture, part));
}

/** What pictures.ts gives the thread: the pictures in their order, and the most copies and bytes one answer holds. */
export interface PictureWork {
  pictures: Array<{ bytes: Uint8Array; side: number }>;
  most: number;
  together: number;
}

/** What the thread posts for each picture once it is done with it: its place in the order, and its copies, none where it has none. */
export interface PictureDone {
  at: number;
  copies: Copy[];
}

if (!isMainThread && (workerData as { makersmcpPictures?: PictureWork } | null)?.makersmcpPictures) {
  const { pictures, most, together } = (workerData as { makersmcpPictures: PictureWork }).makersmcpPictures;
  let count = 0;
  let length = 0;
  pictures.forEach(({ bytes, side }, at) => {
    let copies: Copy[] = [];
    try {
      if (count < most) copies = copiesOf(bytes, side, most - count);
    } catch {
      // Another kind of picture, a broken one or one too large: none, and the answer says where the file is.
    }
    // One that no longer fits is left out whole, and a smaller one after it may still.
    const size = copies.reduce((sum, copy) => sum + copy.data.length, 0);
    if (length + size > together) copies = [];
    else {
      count += copies.length;
      length += size;
    }
    parentPort!.postMessage({ at, copies } satisfies PictureDone);
  });
}

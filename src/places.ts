/**
 * The strings a JSON file holds at the places a parameter's `reads` names, like the image of each of a film.json's clips at
 * clips.image, as buildCommand looks for the files such a file names (namedIn in args.ts). The file is read from its bytes in
 * one pass, and none of it is built but the strings found, so what the read costs grows with the file's size alone, whatever
 * it holds: JSON.parse of 16 MiB of nested lists took 3 seconds and 464 MB of memory in Node 22, where this pass takes about
 * 0.2 seconds and holds the file's bytes, a byte for each level of its nesting and the strings it finds.
 */

/** What a value is to a place (Role.kind). */
const FOUND = 0;
const ITEM = 1;
const LAST_ITEM = 2;

/**
 * What a value is to a place: FOUND at a step, the place's keys up to that step having led to it, or, read through lists, an
 * ITEM of a list found at a step before the last, or a LAST_ITEM of a list found at the place itself.
 */
interface Role {
  place: number;
  step: number;
  kind: number;
}

/** A key an object is looked in for, for a place, at a step of it. */
interface Want {
  place: number;
  step: number;
  key: Buffer;
}

/** An object or a list on the way to a place, open while the pass is in it. */
interface Frame {
  depth: number;
  /** For an object, the keys looked for in it. */
  wants: Want[];
  /** For each of them, where the list of what its place found stood when the key first came, or -1 before it came. */
  first: number[];
  /** For a list, what each of its items is to the places. */
  items: Role[];
}

const OBJECT = 1;
const LIST = 2;

/** What the pass looks for next. */
const VALUE = 0;
const VALUE_OR_CLOSE = 1;
const KEY = 2;
const KEY_OR_CLOSE = 3;
const COLON = 4;
const COMMA_OR_CLOSE = 5;
const DONE = 6;

/** The four bytes JSON takes as white space: a space, a tab, a line feed and a carriage return. */
function blank(byte: number): boolean {
  return byte === 0x20 || byte === 0x0a || byte === 0x0d || byte === 0x09;
}

function digit(byte: number): boolean {
  return byte >= 0x30 && byte <= 0x39;
}

function hex(byte: number): boolean {
  return digit(byte) || (byte >= 0x41 && byte <= 0x46) || (byte >= 0x61 && byte <= 0x66);
}

/**
 * Where a JSON string that starts at `at`, its opening quote, ends, past its closing quote, or -1 when it is none: no closing
 * quote, an escape JSON does not take, or a control character (U+0000 to U+001F) as it is. A byte from 0x80 up is a part of a
 * character other than ASCII, which JSON takes in a string whatever it is, as a byte that is no UTF-8 reads as U+FFFD.
 */
function stringEnd(bytes: Buffer, at: number): number {
  const length = bytes.length;
  for (let i = at + 1; i < length;) {
    const byte = bytes[i];
    if (byte === 0x22) return i + 1;
    if (byte === 0x5c) {
      const escape = bytes[i + 1];
      if (escape === 0x75) {
        if (!(hex(bytes[i + 2]) && hex(bytes[i + 3]) && hex(bytes[i + 4]) && hex(bytes[i + 5]))) return -1;
        i += 6;
      } else if (escape === 0x22 || escape === 0x5c || escape === 0x2f || escape === 0x62 || escape === 0x66 || escape === 0x6e || escape === 0x72 || escape === 0x74) {
        i += 2;
      } else {
        return -1;
      }
    } else if (byte < 0x20) {
      return -1;
    } else {
      i++;
    }
  }
  return -1;
}

/** Where the digits from `at` end: `at` itself when there are none. */
function digitsEnd(bytes: Buffer, at: number): number {
  let i = at;
  while (i < bytes.length && digit(bytes[i])) i++;
  return i;
}

/** Where a JSON number that starts at `at` ends, or -1 when it is none: a minus, 0 or digits from 1, then a fraction and an exponent, each with a digit at least. */
function numberEnd(bytes: Buffer, at: number): number {
  let i = at;
  if (bytes[i] === 0x2d) i++;
  if (bytes[i] === 0x30) i++;
  else if (bytes[i] >= 0x31 && bytes[i] <= 0x39) i = digitsEnd(bytes, i + 1);
  else return -1;
  if (bytes[i] === 0x2e) {
    const end = digitsEnd(bytes, i + 1);
    if (end === i + 1) return -1;
    i = end;
  }
  if (bytes[i] === 0x65 || bytes[i] === 0x45) {
    i++;
    if (bytes[i] === 0x2b || bytes[i] === 0x2d) i++;
    const end = digitsEnd(bytes, i);
    if (end === i) return -1;
    i = end;
  }
  return i;
}

/** Where `word`, true, false or null, ends when it is at `at`, else -1. */
function wordEnd(bytes: Buffer, at: number, word: string): number {
  for (let i = 0; i < word.length; i++) if (bytes[at + i] !== word.charCodeAt(i)) return -1;
  return at + word.length;
}

/**
 * Whether the key that the string from `from` to `to`, its quotes included, holds is `key`, a name of ASCII letters, digits and
 * _ (kits.ts takes no other in a place): byte by byte, an escape read as the one character it stands for. A byte from 0x80 up is
 * a part of a character other than ASCII, and an escape of a surrogate stands for half of one, so neither is any such name's.
 */
function keyIs(bytes: Buffer, from: number, to: number, key: Buffer): boolean {
  let k = 0;
  for (let i = from + 1; i < to - 1; k++) {
    if (k >= key.length) return false;
    let char = bytes[i];
    if (char === 0x5c) {
      const escape = bytes[i + 1];
      if (escape === 0x75) {
        char = Number.parseInt(bytes.toString('latin1', i + 2, i + 6), 16);
        i += 6;
      } else {
        char = escape === 0x62 ? 0x08 : escape === 0x66 ? 0x0c : escape === 0x6e ? 0x0a : escape === 0x72 ? 0x0d : escape === 0x74 ? 0x09 : escape;
        i += 2;
      }
    } else {
      i++;
    }
    if (char !== key[k]) return false;
  }
  return k === key.length;
}

/**
 * The strings at `places` of the JSON that `bytes` hold, each place's in the order they come, or undefined when the bytes are
 * no JSON, as JSON.parse would have them: with `bom`, after a UTF-8 byte order mark at their start, as voiceoverfit takes one
 * off its cues, and without it, bytes that start with one are no JSON, as launch-film refuses such a film.json. A place is
 * keys in objects, like clips.image, read as JSON.parse would have them: of a key given twice in an object, the last; and a
 * string that is empty names nothing. Read through lists (`one` false), a list found at a step, the place itself too, is taken
 * item by item, as a film.json's clips are, each item looked in as the list was, and a list in such a list is not. Read as one
 * value (`one` true), as voiceoverfit reads the video a cues file names, each step is an object and the place a string, and a
 * list on the way or at the place names nothing.
 */
export function stringsAt(bytes: Buffer, places: string[], one: boolean, bom = false): string[][] | undefined {
  return valuesAt(bytes, places.map(place => {
    const keys = place.split('.');
    return { keys, lists: Array.from({ length: keys.length + 1 }, () => !one), numbers: false };
  }), bom) as string[][] | undefined;
}

/**
 * What a kit's marker holds at its "version" and at the places of a folder's `lists` (ReplacedFolder in kits.ts), read from its
 * bytes in one pass as JSON.parse would have them, as stringsAt reads a file a parameter's reads names, so what the read costs grows
 * with the marker's size alone, whatever it holds: `version`, the number at the marker's own key version, undefined where it is no
 * number, and `listed`, the strings at each place, as listedIn in args.ts takes them from the marker JSON.parse gives, at most
 * `most` and one more at each place, so a count past `most` at a place, or in all, says the marker lists more than `most` names,
 * while no more of them are built. A step marked [] is read as a list item by item or as one value, as easybrandkit's [].concat
 * reads it, and the marker and every other step as one object, so a list there names nothing; at the place itself only a string
 * counts. Undefined when the bytes are no JSON, a byte order mark at their start among them, as launch-film parses a brand.json
 * as it is.
 */
export function markerValues(bytes: Buffer, lists: string[], most = Infinity): { version: number | undefined; listed: string[][] } | undefined {
  const readings: Reading[] = [{ keys: ['version'], lists: [false, false], numbers: true }];
  for (const place of lists) {
    const steps = place.split('.');
    readings.push({ keys: steps.map(step => step.replace(/\[\]$/, '')), lists: [false, ...steps.map(step => step.endsWith('[]'))], numbers: false, most });
  }
  const values = valuesAt(bytes, readings, false);
  if (values === undefined) return undefined;
  const [versions, ...listed] = values;
  const version = versions!.at(-1);
  return { version: typeof version === 'number' ? version : undefined, listed: listed as string[][] };
}

/**
 * The number at each of `keys`, the file's own, like a plan's from, to and duration, read as markerValues reads a marker's version:
 * undefined for a key that holds none, and for all of them when the bytes are no JSON.
 */
export function numbersAt(bytes: Buffer, keys: string[]): Array<number | undefined> {
  const values = valuesAt(bytes, keys.map(key => ({ keys: [key], lists: [false, false], numbers: true })), false);
  return keys.map((_, i) => {
    const last = values?.[i]?.at(-1);
    return typeof last === 'number' ? last : undefined;
  });
}

/**
 * How valuesAt reads a place: its keys, in objects; for each step, 0 for the whole document up to keys.length for the place itself,
 * whether a list found there is taken item by item, each item looked in as the list was; and whether a number at the place counts
 * as found, beside a string.
 */
interface Reading {
  keys: string[];
  lists: boolean[];
  numbers: boolean;
  /**
   * The most values found at the place that are kept, and one more: past them the pass reads on and keeps no more, so a count of
   * one more than `most` says there are more. A key given again in the same object lets go of what it found before, as JSON.parse
   * does, so that count stays the one of the values JSON.parse would give, as far as it goes.
   */
  most?: number;
}

/**
 * The strings, and for a reading that counts them the numbers, at each place of `readings` of the JSON that `bytes` hold, each
 * place's in the order they come, or undefined when the bytes are no JSON, as JSON.parse would have them: with `bom`, after a
 * UTF-8 byte order mark at their start. Of a key given twice in an object the last counts, and an empty string names nothing. A
 * list found at a step that takes lists is taken item by item, and a list in such a list is not; at any other step a list names
 * nothing.
 */
function valuesAt(bytes: Buffer, readings: Reading[], bom: boolean): Array<Array<string | number>> | undefined {
  const keys = readings.map(reading => reading.keys.map(key => Buffer.from(key, 'latin1')));
  // Where each string found starts and ends in the bytes, for each place: read once the whole is known to be JSON, and those
  // under a key given again in the same object let go before then.
  const found: number[][] = readings.map(() => []);
  // Whether a value found at a place is kept: up to its reading's most and one more, two numbers each, where it ends and starts.
  const kept = (place: number): boolean => found[place]!.length < 2 * ((readings[place]!.most ?? Infinity) + 1);
  const length = bytes.length;
  let at = bom && length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
  // The kind of each object and list the pass is in, by its depth: one byte each, as lists nest as deep as the file is long.
  let kinds = new Uint8Array(64);
  let depth = 0;
  // The objects and lists on the way to a place, each kept while the pass is in it, and reused once it has left it.
  const frames: Frame[] = [];
  let open = 0;
  const top = (): Frame | undefined => (open > 0 && frames[open - 1].depth === depth ? frames[open - 1] : undefined);
  // What the value the pass reads next is to the places, none when it is on no way to one.
  let roles: Role[] | undefined = readings.map((_, place) => ({ place, step: 0, kind: FOUND }));
  let next = VALUE;
  const enter = (kind: number): void => {
    depth++;
    if (depth === kinds.length) {
      const more = new Uint8Array(kinds.length * 2);
      more.set(kinds);
      kinds = more;
    }
    kinds[depth] = kind;
  };
  const frame = (wants: Want[], items: Role[]): void => {
    const reused = frames[open];
    if (reused) {
      reused.depth = depth;
      reused.wants = wants;
      reused.first = wants.map(() => -1);
      reused.items = items;
    } else {
      frames.push({ depth, wants, first: wants.map(() => -1), items });
    }
    open++;
  };
  const leave = (): void => {
    if (top()) open--;
    depth--;
  };
  while (true) {
    while (at < length && blank(bytes[at])) at++;
    if (next === DONE) break;
    if (at >= length) return undefined;
    const byte = bytes[at];
    if (next === VALUE || next === VALUE_OR_CLOSE) {
      let ended = true;
      if (byte === 0x7b) {
        at++;
        enter(OBJECT);
        const wants: Want[] = [];
        for (const role of roles ?? []) {
          if (role.kind !== LAST_ITEM && role.step < keys[role.place].length) wants.push({ place: role.place, step: role.step, key: keys[role.place][role.step] });
        }
        if (wants.length) frame(wants, []);
        next = KEY_OR_CLOSE;
        ended = false;
      } else if (byte === 0x5b) {
        at++;
        enter(LIST);
        const items: Role[] = [];
        for (const role of roles ?? []) {
          if (role.kind === FOUND && readings[role.place]!.lists[role.step]) {
            items.push({ place: role.place, step: role.step, kind: role.step < keys[role.place].length ? ITEM : LAST_ITEM });
          }
        }
        if (items.length) frame([], items);
        roles = items.length ? items : undefined;
        next = VALUE_OR_CLOSE;
        ended = false;
      } else if (byte === 0x5d && next === VALUE_OR_CLOSE) {
        at++;
        leave();
      } else if (byte === 0x22) {
        const end = stringEnd(bytes, at);
        if (end < 0) return undefined;
        if (end - at > 2) {
          for (const role of roles ?? []) {
            if ((role.kind === LAST_ITEM || (role.kind === FOUND && role.step === keys[role.place].length)) && kept(role.place)) found[role.place].push(at, end);
          }
        }
        at = end;
      } else {
        const number = byte !== 0x74 && byte !== 0x66 && byte !== 0x6e;
        const end = byte === 0x74 ? wordEnd(bytes, at, 'true') : byte === 0x66 ? wordEnd(bytes, at, 'false') : byte === 0x6e ? wordEnd(bytes, at, 'null') : numberEnd(bytes, at);
        if (end < 0) return undefined;
        if (number) {
          for (const role of roles ?? []) {
            if (readings[role.place]!.numbers && (role.kind === LAST_ITEM || (role.kind === FOUND && role.step === keys[role.place].length)) && kept(role.place)) found[role.place].push(at, end);
          }
        }
        at = end;
      }
      if (ended) next = depth === 0 ? DONE : COMMA_OR_CLOSE;
      continue;
    }
    if (next === KEY || next === KEY_OR_CLOSE) {
      if (byte === 0x7d && next === KEY_OR_CLOSE) {
        at++;
        leave();
        next = depth === 0 ? DONE : COMMA_OR_CLOSE;
        continue;
      }
      if (byte !== 0x22) return undefined;
      const end = stringEnd(bytes, at);
      if (end < 0) return undefined;
      roles = undefined;
      const object = top();
      if (object) {
        object.wants.forEach((want, w) => {
          if (!keyIs(bytes, at, end, want.key)) return;
          // The same key again in this object: JSON.parse keeps the last value, so what the earlier ones found goes.
          if (object.first[w] < 0) object.first[w] = found[want.place].length;
          else found[want.place].length = object.first[w];
          (roles ??= []).push({ place: want.place, step: want.step + 1, kind: FOUND });
        });
      }
      at = end;
      next = COLON;
      continue;
    }
    if (next === COLON) {
      if (byte !== 0x3a) return undefined;
      at++;
      next = VALUE;
      continue;
    }
    // After a value in an object or a list: a comma, or the end of that object or list.
    if (byte === 0x2c) {
      at++;
      if (kinds[depth] === LIST) {
        const list = top();
        roles = list ? list.items : undefined;
        next = VALUE;
      } else {
        next = KEY;
      }
      continue;
    }
    if (!((byte === 0x5d && kinds[depth] === LIST) || (byte === 0x7d && kinds[depth] === OBJECT))) return undefined;
    at++;
    leave();
    next = depth === 0 ? DONE : COMMA_OR_CLOSE;
  }
  if (at < length) return undefined;
  return found.map(ends => {
    const values: Array<string | number> = [];
    for (let i = 0; i < ends.length; i += 2) {
      // A number is read as JSON.parse reads it, which Number does for every number JSON takes.
      if (bytes[ends[i]] !== 0x22) {
        values.push(Number(bytes.toString('latin1', ends[i], ends[i + 1])));
        continue;
      }
      // A string with no escape is its bytes as UTF-8, read without JSON.parse, so a long one is built once.
      const inner = bytes.subarray(ends[i] + 1, ends[i + 1] - 1);
      values.push(inner.includes(0x5c) ? (JSON.parse(bytes.toString('utf8', ends[i], ends[i + 1])) as string) : inner.toString('utf8'));
    }
    return values;
  });
}

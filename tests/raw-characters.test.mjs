// No tracked file of makersmcp holds a character of the code span's class (src/quoted.ts SPAN_ESCAPED) as it is: a control but a
// tab, or a carriage return before a line feed; a format character, a bidi control, a tag character, a zero width joiner or
// space, a soft hyphen and a byte order mark among them; a line or paragraph separator; or bytes that are not UTF-8, as a lone
// half of a surrogate pair is written; nor a code point Unicode lets a text hold without showing it
// (Default_Ignorable_Code_Point), like a Hangul filler or a variation selector, nor the braille pattern blank, the musical null
// notehead, the Khitan small script filler or the Egyptian hieroglyph full or half blank, which a font draws as empty space (BLANK
// in src/args.ts). Such a character does not show where a reader looks for it, so code and tests write it as its escape in a
// string, which means the same, and a text names it with its code point, like U+202E. A tool that writes these files can turn such
// an escape into the character itself, as one did while 0.2.4 was made, so this test holds every tracked file to the rule. A file's
// first and last bytes count as well: the decoder keeps a byte order mark at the start, which it would drop by default, and a
// carriage return passes only right before a line feed, so one as the last byte is found.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const listed = spawnSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' });
const NO_CHECKOUT = listed.status !== 0 && 'no git checkout here, so no list of the tracked files';
/** The characters of the code span's class but a tab, which a line may hold, the code points that do not show and those drawn as empty space. */
const UNSEEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800\u{1d159}\u{13441}\u{13442}\u{16fe4}]/gu;
/** A picture is no text. */
const PICTURE = /\.(?:png|jpe?g|gif|webp|ico)$/i;
/** ignoreBOM keeps a byte order mark at the start of the bytes in the text, where the check sees it. */
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function codePoint(char) {
  return `U+${char.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`;
}

/**
 * What one file's bytes hold of UNSEEN but a tab, a line at a time as `<file>:<line>: U+XXXX`, or `<file>: not UTF-8`. A line
 * ends at a line feed, which takes one carriage return right before it along, so a carriage return anywhere else is found.
 */
function unseenIn(file, bytes) {
  let text;
  try {
    text = decoder.decode(bytes);
  } catch {
    return [`${file}: not UTF-8`];
  }
  const found = [];
  text.split(/\r?\n/).forEach((line, index) => {
    const unseen = [...new Set(line.match(UNSEEN) ?? [])].filter(char => char !== '\t');
    if (unseen.length) found.push(`${file}:${index + 1}: ${unseen.map(codePoint).join(' ')}`);
  });
  return found;
}

test('no tracked file holds a control, format, line or paragraph separator character, or a character that does not show, as it is, or bytes that are not UTF-8', { skip: NO_CHECKOUT }, () => {
  const found = [];
  let read = 0;
  for (const file of listed.stdout.split('\0').filter(Boolean)) {
    const full = path.join(root, file);
    if (PICTURE.test(file) || !statSync(full, { throwIfNoEntry: false })?.isFile()) continue;
    found.push(...unseenIn(file, readFileSync(full)));
    read++;
  }
  assert.ok(read >= 50, `${read} files read`);
  assert.deepEqual(found, []);
});

test('the scan finds a byte order mark at the start, a carriage return that ends no line, the last byte among them, and bytes that are not UTF-8; a tab and a CR LF line end pass', () => {
  // Made up bytes, written as numbers so no tool can turn them into anything else.
  const bytes = (...parts) => Buffer.concat(parts.map(part => Buffer.from(part)));
  const BOM = [0xef, 0xbb, 0xbf];
  const CR = [0x0d];
  const LF = [0x0a];
  const TAB = [0x09];
  const RLO = [0xe2, 0x80, 0xae];
  assert.deepEqual(unseenIn('f', bytes(BOM, 'a', LF)), ['f:1: U+FEFF']);
  assert.deepEqual(unseenIn('f', bytes(BOM)), ['f:1: U+FEFF']);
  assert.deepEqual(unseenIn('f', bytes('a', LF, BOM, 'b', LF)), ['f:2: U+FEFF']);
  assert.deepEqual(unseenIn('f', bytes('a', CR)), ['f:1: U+000D']);
  assert.deepEqual(unseenIn('f', bytes('a', LF, CR)), ['f:2: U+000D']);
  assert.deepEqual(unseenIn('f', bytes('a', CR, 'b', LF)), ['f:1: U+000D']);
  assert.deepEqual(unseenIn('f', bytes('a', CR, CR, LF)), ['f:1: U+000D']);
  assert.deepEqual(unseenIn('f', bytes('a', RLO, 'b', LF)), ['f:1: U+202E']);
  assert.deepEqual(unseenIn('f', bytes('a', CR, LF, 'b', TAB, 'c', CR, LF)), []);
  assert.deepEqual(unseenIn('f', bytes('a', LF, [0xff])), ['f: not UTF-8']);
  // The high half of a surrogate pair alone, U+D800, as a tool that knows no UTF-8 writes it.
  assert.deepEqual(unseenIn('f', bytes('a', [0xed, 0xa0, 0x80])), ['f: not UTF-8']);
});

test('the scan finds a code point that does not show though it is no format character, the braille pattern blank and the musical null notehead', () => {
  // Made up bytes, written as numbers so no tool can turn them into anything else.
  const bytes = (...parts) => Buffer.concat(parts.map(part => Buffer.from(part)));
  const LF = [0x0a];
  assert.deepEqual(unseenIn('f', bytes('a', [0xe3, 0x85, 0xa4], 'b', LF)), ['f:1: U+3164']);
  assert.deepEqual(unseenIn('f', bytes('a', LF, 'b', [0xe1, 0x85, 0x9f], LF)), ['f:2: U+115F']);
  assert.deepEqual(unseenIn('f', bytes('a', [0xef, 0xb8, 0x8f], [0xcd, 0x8f], LF)), ['f:1: U+FE0F U+034F']);
  assert.deepEqual(unseenIn('f', bytes('a', [0xe2, 0xa0, 0x80], LF)), ['f:1: U+2800']);
  assert.deepEqual(unseenIn('f', bytes('a', [0xf0, 0x9d, 0x85, 0x99])), ['f:1: U+1D159']);
  // A character that shows, like a braille pattern of one dot or a letter with an accent, passes.
  assert.deepEqual(unseenIn('f', bytes([0xe2, 0xa0, 0x81], [0xc3, 0xa9], LF)), []);
});

test('the scan finds the Khitan small script filler and the Egyptian hieroglyph full and half blank, which a font draws as empty space', () => {
  // Made up bytes, written as numbers so no tool can turn them into anything else.
  const bytes = (...parts) => Buffer.concat(parts.map(part => Buffer.from(part)));
  const LF = [0x0a];
  assert.deepEqual(unseenIn('f', bytes('a', [0xf0, 0x96, 0xbf, 0xa4], LF)), ['f:1: U+16FE4']);
  assert.deepEqual(unseenIn('f', bytes('a', LF, [0xf0, 0x93, 0x91, 0x81], 'b')), ['f:2: U+13441']);
  assert.deepEqual(unseenIn('f', bytes([0xf0, 0x93, 0x91, 0x82], LF)), ['f:1: U+13442']);
  // A character of the same scripts that shows, a Khitan character and a hieroglyph, passes.
  assert.deepEqual(unseenIn('f', bytes([0xf0, 0x98, 0xac, 0x80], [0xf0, 0x93, 0x80, 0x80], LF)), []);
});

// No tracked file of makersmcp holds a character of the code span's class (src/quoted.ts SPAN_ESCAPED) as it is: a control but
// a tab, or a carriage return before a line feed; a format character, a bidi control, a tag character, a zero width joiner or
// space, a soft hyphen and a byte order mark among them; a line or paragraph separator; or bytes that are not UTF-8, as a lone
// half of a surrogate pair is written. Such a character does not show where a reader looks for it, so code and tests write it
// as its escape in a string, which means the same, and a text names it with its code point, like U+202E. A tool that writes
// these files can turn such an escape into the character itself, as one did while 0.2.4 was made, so this test holds every
// tracked file to the rule. A file's first and last bytes count as well: the decoder keeps a byte order mark at the start,
// which it would drop by default, and a carriage return passes only right before a line feed, so one as the last byte is found.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const listed = spawnSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' });
const NO_CHECKOUT = listed.status !== 0 && 'no git checkout here, so no list of the tracked files';
/** The characters of the code span's class but a tab, which a line may hold. */
const UNSEEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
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

test('no tracked file holds a control, format, line or paragraph separator character as it is, or bytes that are not UTF-8', { skip: NO_CHECKOUT }, () => {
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

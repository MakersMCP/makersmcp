// Text that came from outside makersmcp, like what a kit read from a website or a name a
// client sent, shown in a result as data: in a fence or a code span that the text cannot
// end, so a line in it that looks like makersmcp's own, such as a Next line, stays inside.
// makersmcp's own lines (the heading, the Next line, the notes) stay outside them.
//
// Neither shows as it is a control, a bidi control or a tag character, but a fence keeps a tab and
// a line feed: a code span folds each run of white space to one space and leaves it out at both
// ends, a fence writes a carriage return as a line feed, and each other one goes in as its escape,
// a backslash, u and four hex digits, or u and the hex digits in braces past U+FFFF, as
// MakersMCP-Api's helpers/kits/quoted.js writes one.
// Up to 0.2.3 both kept them, so an ESC or a BEL, which start and end a terminal's escape
// sequences (OSC 52 sets the clipboard), a NEL, which Unicode counts as a line break, a right to
// left override, which turns the order a line is shown in, and the invisible tag characters, which
// carry words an assistant reads and a person does not see, reached the client as a name, a last
// line, a site's text or a kit's words gave them (kit lessons 3.18 and 7.32). A code span writes
// every other format character as its escape too, but for the byte order mark, which JavaScript
// takes for white space and a span folds as such. MakersMCP-Server quotes values with codeSpan.

/** The most bytes of a path Linux takes, PATH_MAX counting the NUL that ends one, and of one name in it, as ext4 and APFS count it. */
export const PATH_MOST = 4095;
export const NAME_MOST = 255;

/**
 * Why no file can be at `file`, a whole path, in makersmcp's words, or nothing: a path longer than PATH_MOST bytes, or a name in
 * it longer than NAME_MOST, which the system takes for no file at all and Node tells as ENAMETOOLONG, never as a file not there.
 */
export function pathTooLong(file: string): string | undefined {
  const many = (count: number) => count.toLocaleString('en-US');
  const bytes = Buffer.byteLength(file, 'utf8');
  if (bytes > PATH_MOST) return `the path is ${many(bytes)} bytes as a whole path, longer than the ${many(PATH_MOST)} a path may have`;
  const long = file.split(/[\\/]/).find(name => Buffer.byteLength(name, 'utf8') > NAME_MOST);
  return long === undefined ? undefined : `the path holds a name of ${many(Buffer.byteLength(long, 'utf8'))} bytes, longer than the ${NAME_MOST} a disk takes in one name`;
}

/** Backticks longer than any run of backticks in the text, and at least `minimum`, so the text cannot close them. */
export function longerBackticks(text: string, minimum: number): string {
  let longest = 0;
  for (const [run] of text.matchAll(/`+/g)) longest = Math.max(longest, run.length);
  return '`'.repeat(Math.max(minimum, longest + 1));
}

/**
 * The text on one line, each run of white space one space and the white space at its start and
 * end left out, as JavaScript's \s and trim take it, so white space alone gives an empty text.
 */
export function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * What a code span writes as escapes once white space is folded: every control, format, line
 * separator and paragraph separator character, a lone half of a surrogate pair, which no text can
 * show, and every tag character, U+E0000 to U+E007F, as a fence and a path write them, since the
 * 31 Unicode has not assigned, U+E0000 and U+E0002 to U+E001F, are no format characters.
 */
const SPAN_ESCAPED = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}\u{e0000}-\u{e007f}]/gu;

/**
 * What a fence writes as escapes: every control but a line feed and a tab (a carriage return
 * goes before, as a line feed), so ESC, BEL, DEL and the C1 controls, NEL and U+009B among them;
 * the bidi controls, U+061C, U+200E, U+200F, U+202A to U+202E and U+2066 to U+2069; the tag
 * characters, U+E0000 to U+E007F; and a lone half of a surrogate pair. The other format
 * characters, like a zero width joiner or non joiner or a soft hyphen, stay as they are, and so
 * does a variation selector, which is no format character, since languages and emoji need them.
 */
const FENCE_ESCAPED = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\u{e0000}-\u{e007f}\p{Cs}]/u;

/** What a fence writes otherwise than as it is: a carriage return, with the line feed after it, and FENCE_ESCAPED. */
const FENCE_CHANGED = new RegExp(`\\r\\n?|${FENCE_ESCAPED.source}`, 'gu');

/** One piece of a text a cut may fall after: a carriage return and the line feed after it, or one character. */
const PIECE = /\r\n?|[^]/gu;

/** A character as its escape: a backslash, u and four hex digits, or u and the hex digits in braces past U+FFFF. */
function escaped(char: string): string {
  const code = char.codePointAt(0)!.toString(16);
  return code.length > 4 ? `\\u{${code}}` : `\\u${code.padStart(4, '0')}`;
}

/** A piece of a text (PIECE) as a fence shows it: a carriage return, with a line feed after it or alone, as one line feed. */
function pieceInFence(piece: string): string {
  if (piece[0] === '\r') return '\n';
  return FENCE_ESCAPED.test(piece) ? escaped(piece) : piece;
}

/**
 * The text as a fence shows it: a carriage return and a line feed after it as one line feed, a
 * carriage return alone as a line feed too, as CommonMark reads both, so a terminal never writes
 * over a line with one, and each character of FENCE_ESCAPED as its escape. A text with none of
 * them comes back as it is, and one that has been through this once does too.
 */
export function inFence(text: string): string {
  return text.replace(FENCE_CHANGED, pieceInFence);
}

/**
 * What a path or a name in makersmcp's own lines writes as escapes: every control, the tab and the
 * line feed among them (C0, DEL and C1), the line and paragraph separators, U+2028 and U+2029, the
 * bidi controls, U+061C, U+200E, U+200F, U+202A to U+202E and U+2066 to U+2069, the tag
 * characters, U+E0000 to U+E007F, and a lone half of a surrogate pair. The other format
 * characters, like a zero width joiner or non joiner or a soft hyphen, stay as they are, as file
 * names in some languages hold them. A path a call gives that holds one of these is refused on
 * the user's own machine (args.ts, unprintablePath), so its escapes are never a path to pass on.
 */
export const PATH_ESCAPED = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\u{e0000}-\u{e007f}\p{Cs}]/u;

/** Every character of PATH_ESCAPED in a text. */
export const PATH_ESCAPED_ALL = new RegExp(PATH_ESCAPED.source, 'gu');

/**
 * A path or a name that no call gave, like the folder makersmcp saves in or a file a kit wrote, as
 * makersmcp's own lines write it, outside any code span: as it is, so an ordinary path still reads
 * and copies as it is, but for each character of PATH_ESCAPED, written as its escape, so none
 * starts a line of its own, turns the line or hides words in it. A path that has been through
 * this once comes back as it is.
 */
export function shownPath(path: string): string {
  return path.replace(PATH_ESCAPED_ALL, escaped);
}

/**
 * A path or a value a call gave, as a refusal writes it: as it is but for each character of
 * SPAN_ESCAPED, written as its escape, a zero width space, a word joiner and the byte order mark
 * among them, which a code span folds as white space instead, so a value that holds one does not
 * read as the value without it.
 */
export function shownGiven(value: string): string {
  return value.replace(SPAN_ESCAPED, escaped);
}

/**
 * What a kit's refusal, judged before any job (judge.ts), writes as escapes: every character of SPAN_ESCAPED, as a refusal writes
 * a value a call gave, and every other character Unicode counts as a default ignorable code point, as lesson 3.18 of the kit
 * lessons names those no line shows: the Hangul fillers, the variation selectors, the combining grapheme joiner and the like.
 */
const REFUSAL_ESCAPED = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}\p{Default_Ignorable_Code_Point}\u{e0000}-\u{e007f}]/gu;

/**
 * A kit's refusal as makersmcp hands it on: as it is but for each character of REFUSAL_ESCAPED, written as its escape, so the
 * refusal stays on one line, sets nothing in a terminal, turns no line and hides nothing in it. A text that has been through this
 * once comes back as it is.
 */
export function shownRefusal(text: string): string {
  return text.replace(REFUSAL_ESCAPED, escaped);
}

/** The pieces of the text as a fence shows them (inFence), in order, so a cut between two never falls inside an escape or a surrogate pair. */
function piecesInFence(text: string): string[] {
  return Array.from(text.matchAll(PIECE), ([piece]) => pieceInFence(piece));
}

/** The start of the text as a fence shows it (inFence): as many of its first pieces as fit in `room` characters. */
export function fenceHead(text: string, room: number): string {
  let head = '';
  for (const [piece] of text.matchAll(PIECE)) {
    const shown = pieceInFence(piece);
    if (head.length + shown.length > room) break;
    head += shown;
  }
  return head;
}

/** The end of the text as a fence shows it (inFence): as many of its last pieces as fit in `room` characters. */
export function fenceTail(text: string, room: number): string {
  const pieces = piecesInFence(text);
  let length = 0;
  let first = pieces.length;
  while (first > 0 && length + pieces[first - 1]!.length <= room) length += pieces[--first]!.length;
  return pieces.slice(first).join('');
}

/**
 * Text under a line of makersmcp's own that says what it is, in a fenced block that no line of
 * the text can close, with `info` after the opening fence, like json or text: CommonMark ends a
 * fence only at a line of as many backticks or more, and nothing else. The text goes in as a
 * fence shows it (inFence), and a caller that cuts it counts and cuts it so first.
 */
export function fenced(label: string, text: string, info = 'text'): string {
  const shown = inFence(text);
  const fence = longerBackticks(shown, 3);
  return `${label}\n${fence}${info}\n${shown}\n${fence}`;
}

/**
 * The text cut to its first `most` UTF-16 units, or one fewer where the last would be the first half
 * of a surrogate pair, so a cut falls on a code point and an emoji or a tag character there is left
 * out whole, as MakersMCP-Api's helpers/kits/quoted.js cuts one.
 */
function cutOnCodePoint(text: string, most: number): string {
  const head = text.slice(0, most);
  return /[\ud800-\udbff]$/.test(head) && /^[\udc00-\udfff]/.test(text.slice(most)) ? head.slice(0, -1) : head;
}

/**
 * What a code span holds of a value, without its backticks: the value on one line, each run of
 * white space one space and none at its start or end (oneLine), at most `most` of its characters
 * with "..." after a value cut short, and each character of SPAN_ESCAPED that folding white space
 * leaves written as its escape. The cut counts the value's own characters and comes before the
 * escapes, so none is cut in two.
 * Empty for a value of white space alone. A progress message and the structured content's
 * last_line give a kit's line so, the latter uncut.
 */
export function spanText(value: string, most = 200): string {
  const line = foldedStart(value, most);
  const cut = line.length > most;
  return (cut ? cutOnCodePoint(line, most) : line).replace(SPAN_ESCAPED, escaped) + (cut ? '...' : '');
}

/**
 * oneLine of as much of the value as a cut to `most` characters reads: the value is folded in
 * pieces whose ends double, each piece's fold added to the fold with one space where white space
 * came between, until the fold is longer than `most` and one more. So each character is read once
 * at most: a value is read no further than twice its shortest start whose fold is that long, or
 * 2 (most + 2) characters, and one whose fold never gets that long is read whole.
 */
function foldedStart(value: string, most: number): string {
  let line = '';
  // Whether white space came after the last character the fold holds.
  let gap = false;
  for (let at = 0, end = 2 * (most + 2); at < value.length; at = end, end *= 2) {
    const piece = value.slice(at, end);
    const folded = oneLine(piece);
    if (folded === '') {
      gap = true;
    } else {
      if (line !== '' && (gap || /^\s/.test(piece))) line += ' ';
      line += folded;
      gap = /\s/.test(piece.charAt(piece.length - 1));
    }
    if (line.length > most + 1) return line;
  }
  return line;
}

/**
 * A short value inside a line of makersmcp's own text, like a name a client gave: spanText of it
 * in a code span that it cannot close, or (blank) for a value of white space alone, of which the
 * span holds nothing. A value with none of SPAN_ESCAPED's characters and no surrogate pair at the
 * cut is written as makersmcp 0.2.3 wrote it.
 */
export function codeSpan(value: string, most = 200): string {
  const line = spanText(value, most);
  // Two backticks with nothing between them are no span: a run later on the line would close them.
  if (!line) return '(blank)';
  const ticks = longerBackticks(line, 1);
  // A backtick at either end of the value would join the span's own.
  return /^`|`$/.test(line) ? `${ticks} ${line} ${ticks}` : `${ticks}${line}${ticks}`;
}

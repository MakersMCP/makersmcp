import {
  closeSync, constants, existsSync, fstatSync, lstatSync, openSync, readdirSync, readlinkSync, readSync, realpathSync, statSync,
  type BigIntStats, type Dirent, type PathLike, type Stats,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { flagMember, MOST_ITEMS, placed, takesItems, type BesideFile, type InstalledKit, type OutDefinition, type ParamDefinition, type ReplacedFolder, type ToolDefinition } from './kits.js';
import { MOST_PARAMS_LINE_BYTES } from './params-line.js';
import { ADDRESS, inFull, nameEnd, ownNames } from './patterns.js';
import { markerValues, numbersAt, stringsAt } from './places.js';
import { nameTooLong, nearestThere, pastDisk, PATH_LEAST, PATH_MOST, pathTooLong, type TooLong } from './names.js';
import { codeSpan, PATH_ESCAPED, PATH_ESCAPED_ALL, shownGiven, shownPath } from './quoted.js';
import { inWords } from './texts.js';

// Files a system leaves in any folder a person opens, which nobody misses.
const SYSTEM_FILES = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini']);

/**
 * A tool call that cannot become a command, like a file that is not there. Its words name the
 * paths and names it is about. A path or a value a call gave, and a path makersmcp finds from what
 * it gave, like the folder the job would save in, the music a film.json names, a file the kit reads
 * beside it, a file of a brand folder the call gives to copy other than brand/ itself or, under
 * confine, a link in a brand/ folder that leads outside or that makersmcp cannot follow, are
 * written as shownGivenPath or shownGiven writes them, or in a code span. Those no call gave, the
 * base folder and the other names the check of a folder the kit replaces writes after the folder
 * the job saves in, like those a brand/ folder holds, are written as makersmcp's own lines write a
 * path (shownPath), which the whole message goes through. makersmcp's own words hold no character
 * that changes.
 */
export class ArgumentError extends Error {
  constructor(message: string) {
    super(shownPath(message));
  }
}

/**
 * A file the call gives that is not there, with the path it was looked for at: a running job
 * may still write it there, or have cleared it to write it again (LocalBackend.start).
 */
export class MissingFileError extends ArgumentError {
  constructor(message: string, readonly file: string) {
    super(message);
  }
}

/**
 * A file a call gives the kit: the parameter that gives it, its place in that parameter's list of files, counted from 1, or null
 * where the parameter takes one file, and its path as the kit gets it.
 */
export type GivenFile = [name: string, place: number | null, path: string];

/** The folder of a tool's own name that a call did not get (out.free), and whether it is another run's that is making it, so not said to stay as it is. */
export interface SkippedFolder {
  folder: string;
  busy?: true;
}

/** A parameter and the place in its list as makersmcp's words name them, like photos, item 7, or the parameter alone for one value. */
export function placeWords(name: string, place: number | null): string {
  return place === null ? name : `${name}, item ${place.toLocaleString('en-US')}`;
}

export interface BuiltCommand {
  /** The kit's command line after its script: for a kit whose input is params, --params - alone. */
  args: string[];
  /**
   * For a kit whose input is params: the call as one line of JSON, with no line feed in it, which the kit reads on its stdin
   * (JobSpec.stdin) in place of a command line.
   */
  stdin?: string;
  /** Where the kit writes, when it is known. */
  folder?: string;
  /**
   * Whether out_dir can give this call another folder: the tool takes one (out.flag), and
   * the kit does not pick its folder from a file the call gave (out.otherwise).
   */
  movable: boolean;
  /** The files the call names, by parameter, as the kit gets them, but for those of a list of files, which `given` has. */
  inputs: Record<string, string>;
  /** Every file the call names, those of its lists too, in the order of the parameters and of each list. */
  given: GivenFile[];
  /**
   * For a call whose folder makersmcp chose among the free names (out.free): the call as the kit gets it but for that folder, by
   * which an identical call that a running job started is told, as each such call is given another folder (LocalBackend).
   */
  asked?: string;
  /** With `asked`, the folder of the tool's own name where that one was taken, so this call got the next free name. */
  skipped?: SkippedFolder;
  /**
   * The files and folders the kit reads: those the call names, those a JSON file it names
   * points to by a parameter's `reads`, like the pictures of a film.json's clips, read from that
   * file's folder as the kit reads them, those it reads in a folder given or beside one of
   * those files, by a parameter's `inFolder` or `beside` or as the marker of a folder it copies,
   * there or not, and each file of a folder it copies that the check of the folder it replaces
   * found equal to a file there that is no link and goes with it (Copy.comesBack), by the path
   * the check read it by: the copy brings those bytes back only when it reads that file, after
   * the kit starts.
   */
  reads: string[];
}

export interface CommandContext {
  /** What relative paths are read from, and where the folders go. */
  baseDir: string;
  /**
   * baseDir by a path that goes through a link, as the settings give it, where baseDir is its real path (LocalBackend): a path a call
   * gives in it is the same path in baseDir for the kit.
   */
  linked?: string;
  /** The kits that are installed, for `uses`. */
  installed: Map<string, InstalledKit>;
  /**
   * Refuse every file and folder outside baseDir: true for a service that brings a job's inputs into it, 'user' for makersmcp on
   * somebody's own machine, kept to its folder by its settings, whose refusals say how the call goes on (outsideKept).
   */
  confine?: boolean | 'user';
  /**
   * Why a kit that is not among `installed` cannot run here, as resolveKit gives it, like the version its kit file's paramsSince
   * needs, or undefined for one that is no kit here: for the words that refuse a tool that runs it (usedKitWords).
   */
  held?: (kit: string) => string | undefined;
  /**
   * An address as the kit gets it on its stdin, with the user name and the password the user's own setting gives for its site
   * (logins.ts), for a kit that takes both. The call's values, which name the folders and stand in refusals, keep the address given.
   */
  login?: (address: string) => string;
  /**
   * Whether a folder a run would make is taken though nothing may be there yet, as a running job or another call that is about to
   * start saves in it or in a folder inside it, for a tool that takes the next free name (out.free).
   */
  taken?: (folder: string) => boolean;
}

/** Whether a value is a url as its schema takes it (ADDRESS). */
export function isUrl(value: string): boolean {
  return ADDRESS.test(value);
}

/**
 * The most letters of a label of an address's host that holds a letter outside ASCII or is written xn--, and the most labels
 * of a host that hold such a letter, as MakersMCP-Api counts them (MAX_LABEL and MAX_IDNA_LABELS in its
 * helpers/kits/steps-visits.js): the DNS takes 63 letters at most in a label, and a name of the DNS has 127 labels at most.
 * Node 22's URL writes such a label in ASCII with IDNA in time that grows with its letters times the distinct letters outside
 * ASCII in it: in Node 22.22.1 a host of one label of 30,000 letters held the local server's stdio about 5 s for a call that
 * parsed it five times, and one of 2 MiB took about 22 s a parse. So makersmcp counts a host first (unreadHost), and never
 * parses an address whose host it refuses.
 */
const MOST_LABEL_LETTERS = 63;
const MOST_IDNA_LABELS = 127;

/** Whether `c`, a code point, is one of the four dots IDNA splits a host into labels at: U+002E, U+3002, U+FF0E and U+FF61. */
function labelDot(c: number): boolean {
  return c === 0x2e || c === 0x3002 || c === 0xff0e || c === 0xff61;
}

/** Whether `text` has xn-- in any letter case at `at`, before `to`, as a label written in ASCII with IDNA starts. */
function xnAt(text: string, at: number, to: number): boolean {
  return to - at >= 4 && (text.charCodeAt(at) | 0x20) === 0x78 && (text.charCodeAt(at + 1) | 0x20) === 0x6e
    && text.charCodeAt(at + 2) === 0x2d && text.charCodeAt(at + 3) === 0x2d;
}

/**
 * What a call is told of an address unreadHost refuses, in MakersMCP-Api's words (LONG_LABEL_TEXT and LABELS_TEXT there), with
 * makersmcp for the service: what was counted, true of every host, as a spelling that a browser shows shorter is counted as
 * written, like an e with its accent written after it 32 times, which Node's URL reads as a label of 38 letters.
 */
export const LONG_LABEL_TEXT = `an address with more than ${MOST_LABEL_LETTERS} letters between two dots of its host as written, its % escapes read, more than makersmcp reads: a web address has ${MOST_LABEL_LETTERS} at most there, as a browser shows it`;
export const LABELS_TEXT = `an address whose host as written, its % escapes read, has more than ${MOST_IDNA_LABELS} labels that hold a letter outside ASCII, more than makersmcp reads: a name of the DNS has ${MOST_IDNA_LABELS} labels at most`;

/** The refusal of a url or url_or_path value whose host unreadHost refuses for `reason`, as MakersMCP-Api words it at Kits/Start. */
export function unreadHostWords(name: string, reason: 'long' | 'labels'): string {
  return `${name} is ${reason === 'long' ? LONG_LABEL_TEXT : LABELS_TEXT}.`;
}

/** Whether the byte `b` is a hex digit, in either case. */
function hexDigit(b: number): boolean {
  return (b >= 0x30 && b <= 0x39) || (b >= 0x41 && b <= 0x46) || (b >= 0x61 && b <= 0x66);
}

/**
 * `host`, a host as written, as the URL parser reads it before IDNA: written in UTF-8 (a lone surrogate as U+FFFD), each % with
 * two hex digits after it taken for the byte they name and every other byte kept, then read as UTF-8 again, a byte that starts
 * no letter as U+FFFD. Time linear in its length.
 */
function decodedHost(host: string): string {
  const bytes = Buffer.from(host, 'utf8');
  const out = Buffer.allocUnsafe(bytes.length);
  let length = 0;
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === 0x25 && i + 2 < bytes.length && hexDigit(bytes[i + 1]!) && hexDigit(bytes[i + 2]!)) {
      out[length++] = parseInt(String.fromCharCode(bytes[i + 1]!, bytes[i + 2]!), 16);
      i += 2;
    } else {
      out[length++] = bytes[i]!;
    }
  }
  return out.toString('utf8', 0, length);
}

/**
 * The address unreadHost counted last, with its answer. The checks of one call each ask it of the same address on this machine,
 * the handler's and then buildCommand's, hostOf's and addressesOf's, so the address is counted once a call, and a later ask of
 * the same text gives the answer kept. It holds that one text until another is counted.
 */
let lastCounted: { value: string; reason: 'long' | 'labels' | undefined } | undefined;

/**
 * Why makersmcp does not parse `value`, an address isUrl takes, as MakersMCP-Api's idnaLabels and unreadReason count a host's
 * letters: 'long' where a label that holds a letter outside ASCII, or is written xn--, has more than MOST_LABEL_LETTERS letters,
 * 'labels' where more than MOST_IDNA_LABELS labels hold such a letter, else undefined. The host is found as Node's URL finds it,
 * in time linear in its length and with no parse: in the text as a browser takes it, with every tab, line feed and carriage
 * return left out, the C0 controls and spaces at its ends taken off and all from its first # on left out; after the scheme and
 * every slash and backslash after it, and after the last @ before the next slash, backslash or ?; up to the first colon, slash,
 * backslash or ? there that no bracket holds, where a [ holds what comes after it up to the next ], or to the end with none.
 * So a port is no part of the host, and Node's URL reads a host on past a slash, backslash or ? that a [ holds, as in
 * https://a[/ then 20,000 letters outside ASCII then ], which took 0.6 s a parse in Node 22.22.1.
 * Its letters are counted as the parser reads them before IDNA, each code point once, its % escapes decoded as UTF-8
 * (decodedHost), so a label is never counted shorter than the parser reads it, and a label ends at each of the four dots IDNA
 * splits at (labelDot), written as itself or as an escape. A label of ASCII alone that is not written xn-- is not counted:
 * Node's URL reads it in time linear in its length. So a host written in ASCII with no escape, which has no other dot and no
 * label outside ASCII, is looked at once, letter by letter, for a label written xn--, with no pattern run on a label and no
 * copy of it.
 */
export function unreadHost(value: string): 'long' | 'labels' | undefined {
  if (lastCounted?.value === value) return lastCounted.reason;
  const reason = hostCount(value);
  lastCounted = { value, reason };
  return reason;
}

/** unreadHost's count of an address, made anew. */
function hostCount(value: string): 'long' | 'labels' | undefined {
  const kept = value.replace(/[\t\n\r]/g, '');
  let first = 0;
  let last = kept.length;
  while (first < last && kept.charCodeAt(first) <= 0x20) first++;
  while (last > first && kept.charCodeAt(last - 1) <= 0x20) last--;
  const hash = kept.indexOf('#', first);
  const form = kept.slice(first, hash >= 0 && hash < last ? hash : last);
  const scheme = /^https?:/i.exec(form);
  if (!scheme) return undefined;
  let start = scheme[0].length;
  for (let c = form.charCodeAt(start); c === 0x2f || c === 0x5c; c = form.charCodeAt(start)) start++;
  const at = form.lastIndexOf('@', firstOf(form, start, '/\\?') - 1);
  if (at >= start) start = at + 1;
  // The host's end is found letter by letter, a [ skipping to its ] with one search, so each letter is read once however many
  // brackets the host holds. A search for each of the four ends after every ] read the rest of the address again for each pair:
  // https:// then 300,000 pairs of [] took 3.9 s that way in Node 22.22.1.
  let end = start;
  for (let c = form.charCodeAt(end); end < form.length && c !== 0x3a && c !== 0x2f && c !== 0x5c && c !== 0x3f; c = form.charCodeAt(end)) {
    if (c === 0x5b) {
      const close = form.indexOf(']', end + 1);
      end = close < 0 ? form.length : close + 1;
    } else {
      end += 1;
    }
  }
  const percent = form.indexOf('%', start);
  const outsideAscii = /[^\0-\x7f]/g;
  outsideAscii.lastIndex = start;
  const letter = outsideAscii.exec(form);
  if ((percent < 0 || percent >= end) && (letter === null || letter.index >= end)) {
    // A host of ASCII with no escape is read as it is written: its labels end at its dots alone and are plain, and only one
    // written xn-- is counted, so a host with no xn-- in it is let through with no look at its labels.
    const host = form.slice(start, end);
    if (!/xn--/i.test(host)) return undefined;
    let longest = 0;
    for (let label = 0; label <= host.length;) {
      const dot = host.indexOf('.', label);
      const ends = dot < 0 ? host.length : dot;
      if (xnAt(host, label, ends)) longest = Math.max(longest, ends - label);
      label = ends + 1;
    }
    return longest > MOST_LABEL_LETTERS ? 'long' : undefined;
  }
  const host = decodedHost(form.slice(start, end));
  let longest = 0;
  let outside = 0;
  let label = 0;
  let letters = 0;
  let plain = true;
  for (let i = 0; i <= host.length;) {
    const c = i < host.length ? host.codePointAt(i)! : 0x2e;
    if (labelDot(c)) {
      if (!plain || xnAt(host, label, i)) longest = Math.max(longest, letters);
      if (!plain) outside++;
      label = i + 1;
      letters = 0;
      plain = true;
    } else {
      letters++;
      if (c > 0x7f) plain = false;
    }
    i += c > 0xffff ? 2 : 1;
  }
  if (longest > MOST_LABEL_LETTERS) return 'long';
  return outside > MOST_IDNA_LABELS ? 'labels' : undefined;
}

/** Where the first of `chars` is in `text` at `from` or after it, or the length of `text` where none is, found by indexOf. */
function firstOf(text: string, from: number, chars: string): number {
  let first = text.length;
  for (const char of chars) {
    const at = text.indexOf(char, from);
    if (at >= 0 && at < first) first = at;
  }
  return first;
}

/**
 * The refusal of the first url or url_or_path value of a call that is an address whose host unreadHost refuses, or undefined.
 * The handler asks it on this machine after tooLongValue, which parses no address whose host unreadHost refuses (hostOf), and
 * before the out_dir checks, which may parse an address to name a folder; hosted, the handler leaves the address to
 * MakersMCP-Api, which counts the host of an address at Kits/Start before it parses it.
 */
export function unreadAddress(tool: ToolDefinition, input: Record<string, unknown>): string | undefined {
  for (const [name, param] of Object.entries(tool.params)) {
    if (param.type !== 'url' && param.type !== 'url_or_path') continue;
    const value = Object.hasOwn(input, name) ? input[name] : undefined;
    const reason = typeof value === 'string' && isUrl(value) ? unreadHost(value) : undefined;
    if (reason !== undefined) return unreadHostWords(name, reason);
  }
  return undefined;
}

/**
 * A path with a leading ~ for the home folder, the way a shell reads it. Settings and
 * tool arguments reach makersmcp without a shell, so nothing else expands it. The rest is
 * joined to the home folder as plainNames folds it, with a separator last when it has one.
 */
export function expandHome(value: string): string {
  if (value === '~') return os.homedir();
  const windows = process.platform === 'win32';
  if (value.startsWith('~/') || (windows && value.startsWith('~\\'))) {
    const rest = value.slice(2);
    const last = (windows ? /[\\/]$/ : /\/$/).test(rest) ? path.sep : '';
    return path.join(os.homedir(), `${plainNames(rest, false, windows).join(path.sep)}${last}`);
  }
  return value;
}

/**
 * The names of a path after its root, split once as folderNames splits them, with each . left out
 * and each .. after a name taking that name back, and a .. with no name before it kept, or left out
 * when the path is `rooted`, as a root has no folder above it. path.resolve and path.join copy the
 * path they have made so far at each .. after a name, so a path of many names then as many name and
 * .. pairs costs them time that grows with the square of its length; folded first, it costs them
 * time that grows with its length.
 */
function plainNames(text: string, rooted: boolean, windows: boolean): string[] {
  const kept: string[] = [];
  for (const name of folderNames(text, windows)) {
    if (name === '.') continue;
    if (name !== '..') kept.push(name);
    else if (kept.length > 0 && kept[kept.length - 1] !== '..') kept.pop();
    else if (!rooted) kept.push(name);
  }
  return kept;
}

/**
 * A path that path.resolve reads as it reads `value`, with its names folded (plainNames) after its
 * root as path.parse gives it, a drive letter or a share on Windows, as madeNames reads them. A root
 * like C: alone is no absolute path, so a .. after it is kept, and a name like C: first in a path
 * with no root, as after ./, keeps a . before it, as Windows would read it as a drive without one.
 * path.resolve reads \\.\ or \\?\ before a name as a device's root, where path.parse reads a share,
 * and such a root alone as none, so it keeps a . after it when no name is left.
 */
export function plainPath(value: string, windows = process.platform === 'win32'): string {
  const { isAbsolute, parse, sep } = windows ? path.win32 : path.posix;
  const device = windows && /^[\\/]{2}[.?][\\/]+[^\\/]/.test(value);
  const root = device ? value.slice(0, 4) : parse(value).root;
  const names = plainNames(value.slice(root.length), isAbsolute(value), windows);
  if (windows && root === '' && /^[A-Za-z]:/.test(names[0] ?? '')) names.unshift('.');
  if (device && names.length === 0) names.push('.');
  return `${root}${names.join(sep)}`;
}

/**
 * The way from `from` to `to`, as path.relative gives it. On Windows, Node.js 22.0.0 finds where the two part in both paths lowered
 * and cuts the path there as it is, and lowered, İ (U+0130) is two characters: below C:\Users\İsmail it made ideo.mp4 of video.mp4,
 * and of a folder beside one ..other, a name in it. A pair of paths with such a letter is parted by its names, as later Nodes do.
 */
export function relativePath(from: string, to: string, paths: path.PlatformPath = path): string {
  if (paths.sep === '/') return paths.relative(from, to);
  const [start, end] = [paths.resolve(from), paths.resolve(to)];
  if ([start, end].every(file => file.toLowerCase().length === file.length)) return paths.relative(start, end);
  const [above, below] = [start, end].map(file => file.split(paths.sep).filter(name => name !== '')) as [string[], string[]];
  let shared = 0;
  while (shared < above.length && above[shared]!.toLowerCase() === below[shared]?.toLowerCase()) shared += 1;
  return shared === 0 ? end : [...above.slice(shared).map(() => '..'), ...below.slice(shared)].join(paths.sep);
}

/**
 * A path a call gives, read from baseDir after a ~ for the home folder (expandHome), as path.resolve reads it, in time that grows
 * with its length (plainPath). One in `linked` is given as the same path in baseDir (CommandContext.linked).
 */
export function resolvedPath(baseDir: string, value: string, linked?: string): string {
  const full = path.resolve(baseDir, plainPath(expandHome(value)));
  return linked !== undefined && liesIn(linked, full) ? path.join(baseDir, relativePath(linked, full)) : full;
}

/** The text a text_or_path parameter takes as it is; any other value is a file. */
export function textPattern(param: ParamDefinition): RegExp {
  return inFull(param.pattern);
}

/**
 * The most bytes of UTF-8 a value of a call may hold as the call gives it, 2 MiB, a list counted by
 * its items joined by commas and a repeat item by item, by its count of items (mostRepeated) and
 * in all (MOST_REPEAT_BYTES), in tooLongValue: more than any system hands a program as one
 * argument (Linux 32 pages of at most 64 KiB, macOS 1 MiB for all of them, Windows 32,767
 * characters), and less than a cuts text of about 3 million characters, on which its pattern,
 * matched in full, ran V8's stack out in Node 22.22.1 and 24.22.1. V8 compiles a pattern without
 * its regexp optimizations in some states of a process that has compiled much regexp code, and the
 * cuts pattern so compiled ran out there on a text of numbers and commas a few characters shorter
 * than this cap, which is then refused in unreadWords' words. A longer value is refused before any
 * kit's pattern reads it, hosted in zod too for a text (cappedString in tools.ts). The kit gets a
 * path resolved from the base folder, or a ~ from the home folder, which may be longer than the
 * value given. A path is not held by that length, as the system refuses an argument past this cap
 * anyway: spawn failed with E2BIG from 131,072 bytes on Linux with pages of 4 KiB.
 */
export const MOST_VALUE_BYTES = 2 * 1024 * 1024;

/** Whether a text holds more than MOST_VALUE_BYTES bytes of UTF-8, where each code unit of it takes one to three. */
export function longerThanMost(text: string): boolean {
  if (text.length > MOST_VALUE_BYTES) return true;
  return text.length * 3 > MOST_VALUE_BYTES && Buffer.byteLength(text, 'utf8') > MOST_VALUE_BYTES;
}

/**
 * The most items a repeat may have: beside each item's text the command writes the repeat's flag, and argv ends the flag
 * and the item with a byte each, so a repeat of more items holds more than MOST_VALUE_BYTES as the command writes it,
 * whatever its items, and tooLongValue refuses it in the cap's words.
 */
function mostRepeated(flag: string | undefined): number {
  return Math.floor(MOST_VALUE_BYTES / flagged(flag));
}

/** The bytes the command writes for a repeat's item beside its text: the repeat's flag, and the byte argv ends each with. */
function flagged(flag: string | undefined): number {
  return Buffer.byteLength(flag ?? '', 'utf8') + 2;
}

/**
 * The most bytes of UTF-8 a repeat may hold as the command writes it, 6 MiB: each item after its flag, with the byte argv ends
 * each with, an item counted as the cap counts it (itemBytes). Each item is an argument of its own, held to MOST_VALUE_BYTES
 * alone, and no system hands a program more than this in all: Linux takes at most three quarters of 8 MiB of arguments and
 * environment together whatever its stack limit, macOS 1 MiB, Windows 32,767 characters. tooLongValue refuses a repeat of
 * more in the cap's words. The copy and the cap end a repeat at its first item the command cannot write, where the command
 * ends, and count the lists of its items as join writes them toward MOST_LISTS, so the work of reading a repeat is bounded,
 * however many items share one long text or list.
 */
export const MOST_REPEAT_BYTES = 3 * MOST_VALUE_BYTES;

/**
 * How many lists deep readCall's copy reads a list held in lists, 10,000: a list below that many is kept as a stand-in whose
 * every write throws the stack's RangeError (tooNested), as join throws it for a list nested that deep on Node's default stack.
 * On that stack join wrote a list nested at most about 3,300 deep and the cap's count (joinedLength) read one at most about
 * 4,900 deep, in Node 22.22.1 and 24.22.1, with V8's optimizations and without. A list nested without end, as a Proxy may
 * give one, is read this many lists down, and the lists the copy reads in all are bounded by MOST_LISTS.
 */
export const MOST_NESTED = 10_000;

/**
 * The most lists readCall's copy reads of a call, its values together, 100,000, ten times MOST_NESTED, so a list nested
 * without end still ends at its stand-in: without it, a list of many lists, as a Proxy may give one that makes a new list at
 * each read, would have the copy hold each of them and run the heap out. The cap's count meets a list each time join would
 * write it (joinedLength), a list that items share once for each, and the lists it meets in a call's values are held to this
 * many too: a list nested a few thousand deep and shared by many items, which join writes once for each in time that grows
 * with the square of its depth, is refused at the value or the item with which they pass it, before any join of them
 * (tooLongValue). JSON shares no list, so the count of a call's JSON values meets each list the copy holds once at most. A
 * call whose values hold more is refused before anything starts (tooManyListsWords).
 */
export const MOST_LISTS = 100_000;

/**
 * The refusal of a call whose values hold more lists than makersmcp reads (MOST_LISTS), as the copy reads them or as join writes
 * them, a shared list each time, named by the value it was reading.
 */
export function tooManyListsWords(name: string): string {
  return `${name}: the values of this call hold more than 100,000 lists in all, more than makersmcp reads.`;
}

/**
 * The stand-in readCall keeps for a list nested deeper than MOST_NESTED, and copiedRepeat for a list item that cannot be
 * written. The cap's count meets the stack's RangeError at it (joinedLength), where an item String cannot write only ends the
 * count, so the cap does not hold it, nor a list whose count reaches it before passing the cap, as for a list nested too deep
 * for that count.
 */
function tooNested(): object {
  const nested = standIn(() => {
    throw new RangeError('Maximum call stack size exceeded');
  });
  nestedStandIns.add(nested);
  return nested;
}

/** The stand-ins tooNested has made. */
const nestedStandIns = new WeakSet<object>();

/** The refusal of a value longer than MOST_VALUE_BYTES, which for a text the kit takes as it is or as a file (`text`) says to give a file. */
export function tooLongWords(name: string, text: boolean): string {
  return `${name}: the value is longer than 2 MiB, more than makersmcp hands a kit as one value.${text ? ' Give the text as a file.' : ''}`;
}

/**
 * The refusal of a value of a list or a repeat that is no list, which only a backend called without the handler gives. It says
 * to leave the parameter out only where the call may (`required` false), as one that is required is refused when left out.
 */
export function notListWords(name: string, required = false): string {
  return `${name} is not a list: give it as a list of texts${required ? '' : `, or leave ${name} out`}.`;
}

/** The refusal of a call that leaves a required parameter out, which only a backend called without the handler gives, as the schema refuses it. */
export function requiredWords(name: string): string {
  return `${name} is required: give it.`;
}

/**
 * What the schema of a url takes, in its words: the handler, and buildCommand in notAddressWords, refuse in them a text the
 * schema does not take, and both refuse a text over 2 MiB in the cap's words instead (tooLong, tooLongValue); the handler
 * refuses a value that is no text in zod's words, where buildCommand reads the text String writes for it (readValue).
 */
export const ADDRESS_WANTED = 'an address starting with http:// or https://';

/**
 * The refusal of a url that the schema does not take (isUrl), which only a backend called without the handler gives, in the
 * schema's words, with ADDRESS_PADDED after them where the value is such an address but for white space at its start or end,
 * as JavaScript's trim takes it off, as the handler adds it.
 */
export function notAddressWords(name: string, value: unknown): string {
  const padded = typeof value === 'string' && value.trim() !== value && isUrl(value.trim());
  return `${name}: give ${ADDRESS_WANTED}.${padded ? ` ${ADDRESS_PADDED}` : ''}`;
}

/**
 * Whether String writes a value as empty text: empty text itself, and a list of no item or of one
 * item a list writes as nothing (null, undefined, a list that holds the list it is in, or a value
 * String writes so), found without joining a list, so a long one is not read here. A value String
 * cannot write is not empty: where buildCommand writes it, the error of that write comes out.
 */
function writtenEmpty(value: unknown): boolean {
  if (typeof value === 'string') return value === '';
  let each = value;
  const open = new Set<unknown>();
  while (Array.isArray(each)) {
    if (each.length !== 1) return each.length === 0;
    open.add(each);
    each = each[0];
    if (each === null || each === undefined || open.has(each)) return true;
  }
  if (typeof each === 'string') return each === '';
  if (each === null || (typeof each !== 'object' && typeof each !== 'function')) return false;
  try {
    return String(each) === '';
  } catch {
    return false;
  }
}

/**
 * Whether buildCommand takes a parameter's value as left out: undefined, null and empty text, and
 * for a parameter of one value any other value String writes as empty text, like an empty list a
 * backend called without the handler gives, which the kit would get as an empty argument, or for a
 * path as the folder relative paths are read from.
 */
function leftOutValue(param: ParamDefinition, value: unknown): boolean {
  return value === undefined || value === null || value === ''
    || (!takesItems(param) && writtenEmpty(value));
}

/**
 * Whether the kit gets something for a parameter: a value buildCommand does not leave out (leftOutValue), no list without an
 * item, and of a switch the value that gives its flag. Whoever asks what a call gives asks this, so that a value the kit
 * never hears of, as null from a program that calls a backend itself, changes nothing of the answer either.
 */
export function kitGets(param: ParamDefinition, value: unknown): boolean {
  if (leftOutValue(param, value)) return false;
  if (param.type === 'boolean') return value === (param.when ?? true);
  return !(takesItems(param) && Array.isArray(value) && value.length === 0);
}

/**
 * The value buildCommand reads for a parameter it does not leave out (leftOutValue), from its copy of
 * the call (readCall): for a parameter of one value but a boolean, the text String writes for it,
 * which the kit gets as it is, a kit whose input is params a finite number of a number parameter as
 * that number from the copy (jsonNumber), or resolved from the base folder, or from the home folder for a ~,
 * where it is read as a path, so a list of one address that a backend called without the
 * handler gives names the folder that address names, as the address given as text does; a boolean, a
 * list and a repeat as given. A value String cannot write, like an object with no prototype, is kept
 * as it is, and the error of writing it comes out where buildCommand writes it. Reading the copy runs
 * no code of the caller's, so each check and the command read one text, or meet one error, for a value.
 */
function readValue(param: ParamDefinition, value: unknown): unknown {
  if (typeof value === 'string' || param.type === 'boolean' || takesItems(param)) return value;
  try {
    return String(value);
  } catch {
    return value;
  }
}

/**
 * The call as buildCommand reads it, each value read once, before any check: the value of each parameter of the tool and
 * that of out_dir. A list, whatever the parameter, is copied with its length, as join reads it, and each item read once at
 * most, and a list in it once wherever it comes, so one that holds itself or a list around it holds its copy there, which join
 * writes as nothing. A value or an item that is a primitive, null and undefined among them, is kept, as join and String
 * write it the same way at every write; any other is written once by String, as the command and readValue write it, but
 * the value of a boolean parameter, whose flag alone the kit gets, is kept as an object whose every write gives that text.
 * A value or an item String cannot write is kept as an object whose every write throws what that write threw, so the error
 * comes out where buildCommand writes it, and one that throws once never passes the cap. out_dir is kept as given, as it
 * names a folder only as text, and so is a value of a list or a repeat that is no list, which buildCommand refuses or
 * leaves out without writing it. A list the command joins is read until the copy's own count of the text join writes passes
 * MOST_VALUE_BYTES, up to an item String cannot write, or MOST_NESTED lists down (copiedJoined). That count is in code units
 * and counts a list met before as nothing, so it is never more than the cap's count of the same items, which is in bytes and
 * counts a list each time join writes it: where the copy stops past the cap, the cap's count has passed it too, and it may
 * pass it first, as in a text of letters of two bytes each, while the copy reads on. A repeat is read item by item up to an
 * item the cap refuses it for, alone, as the one with which its count as the command writes it passes MOST_REPEAT_BYTES, or
 * as the one with which the lists the cap's count meets in the call's repeats pass MOST_LISTS, counts the copy keeps item by
 * item, never more than the cap's, and up to its first item the command cannot write, where the command ends with that
 * write's error (copiedRepeat). No item is read of a repeat of more than
 * mostRepeated items, whose flags and string ends pass the cap alone, or of a list the command joins of more items than
 * MOST_VALUE_BYTES + 1, whose commas do. The copy never runs the stack out, and reads no list below MOST_NESTED lists: one
 * nested deeper is kept as a stand-in whose every write throws the stack's RangeError, as join of the list given throws it
 * on Node's default stack, so a list nested without end, one list in each, costs the copy that many lists. It reads at most
 * MOST_LISTS lists of the call, its values together, and refuses a call that holds more (tooManyListsWords), however wide or
 * deep they are. Every check and the command read this copy alone, so a getter, a Proxy or a toString that answers otherwise
 * at a later read changes nothing.
 */
function readCall(tool: ToolDefinition, input: Record<string, unknown>): Record<string, unknown> {
  const read = Object.create(null) as Record<string, unknown>;
  const reading: Reading = { name: '', lists: 0, met: { lists: 0 } };
  for (const [name, param] of Object.entries(tool.params)) {
    const value = input[name];
    if (value === undefined) continue;
    reading.name = name;
    if (Array.isArray(value)) {
      // The files of a list go to the kit one by one, as a repeat's items do, so they are copied and capped so.
      read[name] = param.type === 'repeat' || param.type === 'paths' ? copiedRepeat(value, param.flag, reading) : copiedJoined(value, new WeakMap(), reading).copy;
    } else if (takesItems(param)) {
      read[name] = value;
    } else if (param.type === 'boolean' && value !== null && (typeof value === 'object' || typeof value === 'function')) {
      const text = writtenOnce(value);
      read[name] = typeof text === 'string' ? standIn(() => text) : text;
    } else {
      read[name] = writtenOnce(value);
    }
  }
  const outDir = input.out_dir;
  if (outDir !== undefined) read.out_dir = outDir;
  return read;
}

/**
 * A repeat as readCall copies it: its length read once (lengthOf), and its items in order, a list among them copied as
 * copiedJoined copies one, any other kept as writtenOnce keeps it. A repeat of more than mostRepeated items, which the cap
 * refuses whatever its items, is copied as that many items and one more, left as holes with none read. As it reads each item,
 * the copy adds the cap's count of its copy (itemBytes) with its flag and string ends, a list met before too, as the cap adds
 * it (repeatLongerThanMost); an item that holds the repeat itself is counted with the items read so far, where the cap counts
 * them all, so the copy's count is never more than the cap's. The lists that count meets are added to the copy's count of them
 * in the call's repeats (Reading.met), never more than the cap's count of them, which counts the lists of every value of the
 * call from its first. It ends at an item the cap refuses the repeat for: one whose count passes MOST_VALUE_BYTES, as a text of
 * more bytes or a list whose copy stopped past the cap or below MOST_NESTED lists and that the cap refuses as copied, the one
 * with which the count passes MOST_REPEAT_BYTES, or the one with which the lists met pass MOST_LISTS. It ends too at its first
 * item the command cannot write, as the command writes the items in order and ends there with that write's error: a value
 * String cannot write, a list whose count meets an item String cannot write within the cap, and a list whose count meets the
 * stack's RangeError, as join does on Node's default stack. So such an item costs no more than one, however many items share it
 * or come after it. A stopped list that the cap does not refuse is such an item, as its count met the stack's RangeError or an
 * item String cannot write, which an earlier item holds too, whose write then fails first: it is kept as a stand-in whose every
 * write throws the stack's RangeError (tooNested).
 */
function copiedRepeat(top: readonly unknown[], flag: string | undefined, reading: Reading): unknown[] {
  const copies = new WeakMap<object, unknown>();
  const copy: unknown[] = [];
  copies.set(top, copy);
  const length = lengthOf(top);
  const most = mostRepeated(flag);
  if (length > most) {
    copy.length = most + 1;
    return copy;
  }
  const each = flagged(flag);
  let all = 0;
  for (let at = 0; at < length && all <= MOST_REPEAT_BYTES; at += 1) {
    const item = top[at];
    let kept: unknown;
    let size: number | undefined;
    if (!Array.isArray(item)) {
      kept = writtenOnce(item);
      size = itemBytes(kept, reading.met);
    } else if ((kept = copies.get(item)) !== undefined) {
      size = itemBytes(kept, reading.met);
    } else {
      const joined = copiedJoined(item, copies, reading);
      kept = joined.copy;
      size = itemBytes(kept, reading.met);
      if ((joined.past || joined.deep) && (size === undefined || size <= MOST_VALUE_BYTES)) {
        kept = tooNested();
        copies.set(item, kept);
        size = undefined;
      }
    }
    copy.push(kept);
    if (size === undefined || size > MOST_VALUE_BYTES) break;
    all += each + size;
  }
  return copy;
}

/**
 * What readCall's copy has read of a call so far: the parameter whose value it reads, the lists it has read (MOST_LISTS), and
 * the lists the cap's count has met in the repeats it has read, each as often as join writes it (ListsMet).
 */
interface Reading {
  name: string;
  lists: number;
  met: ListsMet;
}

/**
 * The lists the cap's count (joinedLength) has met in a call's values so far, a list each time join would write it, held to
 * MOST_LISTS: tooLongValue keeps one for a call, and readCall's copy one for the repeats it reads.
 */
interface ListsMet {
  lists: number;
}

/**
 * A list the command joins by commas, as readCall copies it, a list given for a parameter of one value too: each list met once,
 * its length read once as join reads it (lengthOf), its items read in the order join reads them, a list met before given its
 * copy, or the stand-in copiedRepeat keeps for it, with no call for a list in a list, so no depth runs the stack out here. As
 * it goes it keeps the count the cap keeps of the text join writes (argumentLongerThanMost), in code units, a list's commas
 * first as joinedLength adds them, a list met before counted as nothing, so the count is never more than the cap's count of
 * the same items. It stops where that count passes MOST_VALUE_BYTES, `past`, where the cap's count has passed it too, and at
 * an item String cannot write, such a stand-in among them, where the cap's count and the text join writes both end. It stops
 * too at a list below MOST_NESTED lists, `deep`, keeping in its place a stand-in whose every write throws the stack's
 * RangeError (tooNested), as join and the cap's count of the list given meet that error higher up on Node's default stack.
 * Each list still open where it stops keeps the length read for it, its items not read left as holes, which join and the cap
 * read as nothing, so the cap counts the commas it counts for the list given and gives the copy that list's answer. A list of
 * more items is kept at MOST_VALUE_BYTES + 2, whose commas alone pass the cap, with none of its items read. Each list it reads
 * counts toward the MOST_LISTS lists the copy reads of a call (`reading`), and the list past them refuses the call, unread.
 */
function copiedJoined(top: readonly unknown[], copies: WeakMap<object, unknown>, reading: Reading): { copy: unknown[]; past: boolean; deep: boolean } {
  const open: Array<{ list: readonly unknown[]; copy: unknown[]; at: number; most: number }> = [];
  let count = 0;
  const begin = (list: readonly unknown[]): unknown[] => {
    if (reading.lists >= MOST_LISTS) throw new ArgumentError(tooManyListsWords(reading.name));
    reading.lists += 1;
    const copy: unknown[] = [];
    copies.set(list, copy);
    const most = Math.min(lengthOf(list), MOST_VALUE_BYTES + 2);
    open.push({ list, copy, at: 0, most });
    count += Math.max(most - 1, 0);
    return copy;
  };
  const copied = begin(top);
  const stop = (past: boolean, deep = false) => {
    for (const each of open) each.copy.length = each.most;
    return { copy: copied, past, deep };
  };
  while (open.length) {
    if (count > MOST_VALUE_BYTES) return stop(true);
    const each = open[open.length - 1];
    if (each.at >= each.most) {
      open.pop();
      continue;
    }
    const item = each.list[each.at];
    each.at += 1;
    if (Array.isArray(item)) {
      const known = copies.get(item);
      if (known !== undefined) {
        each.copy.push(known);
        if (!Array.isArray(known)) return stop(false);
        continue;
      }
      if (open.length >= MOST_NESTED) {
        each.copy.push(tooNested());
        return stop(false, true);
      }
      each.copy.push(begin(item));
      continue;
    }
    const written = writtenOnce(item);
    each.copy.push(written);
    if (written !== null && typeof written === 'object') return stop(false);
    if (written !== null && written !== undefined) count += String(written).length;
  }
  return { copy: copied, past: false, deep: false };
}

/**
 * A list's length as join reads it, once: as a number, cut to a whole one, with NaN and anything below 1 read as 0 and nothing
 * past Number.MAX_SAFE_INTEGER, so a Proxy of a list whose length reads NaN, -1, 1.5 or the text 1 is copied as join writes it.
 * A length that is a BigInt or a Symbol throws the TypeError join throws for it.
 */
function lengthOf(list: readonly unknown[]): number {
  const length = Math.trunc(+list.length);
  return length > 0 ? Math.min(length, Number.MAX_SAFE_INTEGER) : 0;
}

/**
 * A value that is no list as readCall keeps it: a primitive as it is, any other as the text String writes for it once, or
 * where String cannot write it, as an object whose every write throws what that write threw.
 */
function writtenOnce(value: unknown): unknown {
  if (value === null || (typeof value !== 'object' && typeof value !== 'function')) return value;
  try {
    return String(value);
  } catch (error) {
    return standIn(() => {
      throw error;
    });
  }
}

/** An object with no prototype whose every write as text calls `write` (readCall). */
function standIn(write: () => string): object {
  return Object.assign(Object.create(null) as object, { toString: write });
}

/** The refusal of a text on which a kit's pattern runs V8's stack out, which names no length, as the text may be one MOST_VALUE_BYTES lets through. */
export function unreadWords(name: string): string {
  return `${name}: the value is too long for makersmcp to tell whether it is text the kit takes. Give the text as a file.`;
}

/**
 * The refusal of a value on which a pattern that tells how the kit reads it runs V8's stack out, a filePattern that tells a
 * file from an address, the addresses of a folder the kit replaces, or the end of a file it reads beside the file given
 * (besideFiles), which names no length either.
 */
export function unreadHowWords(name: string): string {
  return `${name}: the value is too long for makersmcp to tell how the kit reads it.`;
}

/**
 * The refusal of a file that a file given names, as a film.json names its music, on whose name the end of a file the kit
 * reads beside it runs V8's stack out (besideFiles), with the file written as a refusal writes one a call names.
 */
export function unreadNamedWords(name: string, file: string): string {
  return `${name}: ${file} has a name too long for makersmcp to tell how the kit reads it.`;
}

/**
 * The refusal of a file in a folder the kit makes again, on whose name the kit's `names` runs V8's stack out, so makersmcp
 * cannot tell whether the kit replaces it (namedLikeOwn).
 */
export function unreadReplacedWords(file: string): string {
  return `out_dir: ${file} has a name too long for makersmcp to tell whether the kit replaces it. Give another out_dir, or move it first.`;
}

/**
 * A test of a text against a pattern of the kit's definition, matched in full, that tells how the kit reads a value of
 * `name`: a text on which the pattern runs V8's stack out refuses the call in the words of unreadHowWords, not V8's.
 */
function matcher(name: string, source: string): (text: string) => boolean {
  const pattern = inFull(source);
  return text => {
    try {
      return pattern.test(text);
    } catch (error) {
      if (error instanceof RangeError) throw new ArgumentError(unreadHowWords(name));
      throw error;
    }
  };
}

/**
 * Whether the cap refuses the text String writes for a value: 'long' where it holds more than
 * MOST_VALUE_BYTES bytes of UTF-8, a text as it is, a list as its items joined by commas, a list
 * among them so too and one that holds the list it is in as nothing, as join writes them, and any
 * other value as String writes it, like an object with a toString of its own or a BigInt a backend
 * called without the handler may give; 'lists' where the lists of a list, each as often as join
 * writes it, take the lists `met` holds of the call past MOST_LISTS. A list's length in code units
 * and its lists are added up from its items first, joining none, so a list of more code units than
 * the cap, or of more lists than that bound, is never joined, and one of more than a third of the
 * cap is written once to count its bytes. A value String cannot write, like an object with no
 * prototype, is not held, and a list with an item String cannot write is held only where the count
 * up to that item passes the cap, counted then once more in bytes of UTF-8, as the cap is: the
 * items before it and every comma of each list that holds it, the commas after it too, as
 * joinedLength adds a list's commas first. No kit gets such a value, as buildCommand leaves a
 * boolean of it out, refuses it for a list or a repeat as no list, and meets the error of writing
 * it as text where it writes one. A list whose count meets the stack's RangeError before it passes
 * the cap, as one nested a few thousand deep may, is not held either, nor is the copy's stand-in for
 * one (tooNested). buildCommand asks this of its copy of the call (readCall), whose every value gives
 * one text, or one error, at each write.
 */
function argumentLongerThanMost(value: unknown, met: ListsMet): 'long' | 'lists' | undefined {
  if (typeof value === 'string') return longerThanMost(value) ? 'long' : undefined;
  try {
    if (!Array.isArray(value)) return longerThanMost(String(value)) ? 'long' : undefined;
    const failed = { at: false };
    const units = joinedLength(value, new Set(), text => text.length, failed, met);
    if (met.lists > MOST_LISTS) return 'lists';
    if (units > MOST_VALUE_BYTES) return 'long';
    if (units * 3 <= MOST_VALUE_BYTES) return undefined;
    if (!failed.at) return longerThanMost(String(value)) ? 'long' : undefined;
    return joinedLength(value, new Set(), text => Buffer.byteLength(text, 'utf8'), { at: false }) > MOST_VALUE_BYTES ? 'long' : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The count of an item of a repeat toward MOST_REPEAT_BYTES, or Infinity exactly where argumentLongerThanMost holds the item, as
 * past the cap or, where `met` then holds more than MOST_LISTS lists, as one whose lists take the call's past that bound: the
 * bytes of UTF-8 of the text String writes for it, a list's counted from its texts and commas as joinedLength counts them, so
 * it is joined only where argumentLongerThanMost joins it, once. Undefined for an item the command cannot write, where
 * buildCommand meets the error of writing it: a value String cannot write, and a list with an item String cannot write or
 * whose count meets the stack's RangeError. repeatLongerThanMost adds up these counts for a repeat and ends at such an item,
 * and copiedRepeat the same for its copy.
 */
function itemBytes(value: unknown, met: ListsMet): number | undefined {
  try {
    if (!Array.isArray(value)) {
      const text = typeof value === 'string' ? value : String(value);
      if (text.length > MOST_VALUE_BYTES) return Infinity;
      const bytes = Buffer.byteLength(text, 'utf8');
      return bytes > MOST_VALUE_BYTES ? Infinity : bytes;
    }
    const failed = { at: false };
    const units = joinedLength(value, new Set(), text => text.length, failed, met);
    if (units > MOST_VALUE_BYTES) return Infinity;
    const bytes = units * 3 <= MOST_VALUE_BYTES || failed.at
      ? joinedLength(value, new Set(), text => Buffer.byteLength(text, 'utf8'), { at: false })
      : Buffer.byteLength(String(value), 'utf8');
    if (bytes > MOST_VALUE_BYTES) return Infinity;
    return failed.at ? undefined : bytes;
  } catch {
    return undefined;
  }
}

/**
 * The length of the text String writes for a list, each item's text measured by `size` (in code units or in bytes) and the
 * commas of each list the count opens added first, or a count past MOST_VALUE_BYTES once it passes it. At an item String
 * cannot write the count ends there, with `failed.at` set, but at the stand-in of a list too deep for join (tooNested) it
 * throws the stack's RangeError, as the count of that list would. With `met`, each list the count opens is added to it, a
 * list that items share each time, as join writes it each time, and once `met` holds more than MOST_LISTS the count gives one
 * past MOST_VALUE_BYTES without opening that list or any after it: the caller tells that end by `met`.
 */
function joinedLength(list: readonly unknown[], open: Set<unknown>, size: (text: string) => number, failed: { at: boolean }, met?: ListsMet): number {
  if (met !== undefined && ++met.lists > MOST_LISTS) return MOST_VALUE_BYTES + 1;
  open.add(list);
  let units = Math.max(list.length - 1, 0);
  for (const item of list) {
    if (units > MOST_VALUE_BYTES || failed.at) break;
    if (item === null || item === undefined || open.has(item)) continue;
    if (typeof item === 'string') {
      units += size(item);
    } else if (Array.isArray(item)) {
      units += joinedLength(item, open, size, failed, met);
    } else {
      if (nestedStandIns.has(item)) throw new RangeError('Maximum call stack size exceeded');
      let text: string;
      try {
        text = String(item);
      } catch {
        failed.at = true;
        break;
      }
      units += size(text);
    }
  }
  open.delete(list);
  return units;
}

/**
 * The refusal of a call that gives a value longer than MOST_VALUE_BYTES as String writes it, for the
 * first such parameter of the tool and then out_dir, or undefined. That text is the argument the kit
 * gets for a value it takes as text, a list as its items joined by commas, as buildCommand gives a
 * list and, from a backend called without the handler, a list given for a parameter of one value;
 * each item of a repeat is held alone, as an argument of its own, and the repeat in all, as
 * repeatLongerThanMost holds it. A boolean is held so too, though the kit gets only its flag. The
 * lists of the call's values are counted as join writes them, a list that items share each time,
 * in the order of the parameters, and the value with which they pass MOST_LISTS is refused in
 * tooManyListsWords' words, before any join of it, where it is not past the cap first.
 * out_dir is held only as text, the only out_dir buildCommand takes, and only where the call takes
 * one (takesOutDir), where buildCommand refuses any other before it asks this: the kit of a call
 * that takes none never gets out_dir, and such a call gets buildCommand's answer, told to leave
 * out_dir out unless it names the folder the kit saves in, or for a tool that saves nothing, with
 * any out_dir left out. No system hands a kit an argument that long, and the cuts pattern ran V8's
 * stack out on a text of about 3 million characters in Node 22.22.1 and 24.22.1, so the handler
 * and buildCommand ask this before any kit's pattern reads a value.
 */
export function tooLongValue(tool: ToolDefinition, input: Record<string, unknown>): string | undefined {
  const met: ListsMet = { lists: 0 };
  for (const [name, param] of Object.entries(tool.params)) {
    const value = Object.hasOwn(input, name) ? input[name] : undefined;
    const long = (param.type === 'repeat' || param.type === 'paths') && Array.isArray(value) ? repeatLongerThanMost(value, param.flag, met) : argumentLongerThanMost(value, met);
    if (long === 'lists') return tooManyListsWords(name);
    if (long === 'long') return tooLongWords(param.type === 'paths' ? longPlace(name, value) : name, param.type === 'text_or_path');
  }
  const outDir = Object.hasOwn(input, 'out_dir') ? input.out_dir : undefined;
  return typeof outDir === 'string' && longerThanMost(outDir) && takesOutDir(tool, input) ? tooLongWords('out_dir', false) : undefined;
}

/** The first item of a list of files longer than MOST_VALUE_BYTES, as words name it (placeWords), or the parameter where only the whole list passes a cap. */
export function longPlace(name: string, value: unknown): string {
  const at = Array.isArray(value) ? value.findIndex(item => typeof item === 'string' && longerThanMost(item)) : -1;
  return placeWords(name, at < 0 ? null : at + 1);
}

/**
 * Whether the cap refuses a repeat (tooLongValue), as 'long': one of more than mostRepeated items, whose flags and string ends
 * pass MOST_VALUE_BYTES alone, whatever its items; one with an item whose count (itemBytes) passes the cap alone, as
 * argumentLongerThanMost holds it; and one whose count as the command writes it, each item's count with its flag and the
 * bytes that end the strings, passes MOST_REPEAT_BYTES, more than any system hands a kit in all. As 'lists': one with an item
 * with which the lists its count meets, as join writes them, take the lists `met` holds of the call past MOST_LISTS. Its
 * items are read in order, as the command writes them, and no further than the item that settles it or the first item the
 * command cannot write, where the command ends with that write's error, which the cap leaves to it: so a repeat of many items
 * that share one long text or list is read a few items in.
 */
function repeatLongerThanMost(items: readonly unknown[], flag: string | undefined, met: ListsMet): 'long' | 'lists' | undefined {
  if (items.length > mostRepeated(flag)) return 'long';
  const each = flagged(flag);
  let all = 0;
  for (const item of items) {
    const size = itemBytes(item, met);
    if (met.lists > MOST_LISTS) return 'lists';
    if (size === undefined) return undefined;
    if (size > MOST_VALUE_BYTES) return 'long';
    all += each + size;
    if (all > MOST_REPEAT_BYTES) return 'long';
  }
  return undefined;
}

/**
 * A text written as an address, a signed link, s3:// or file:// alike, with white space before it or none. It is no path, so where a
 * file is read its parts are held to the bound of no name: a signed link has one longer than any name may be. No scheme is one letter
 * long, as the name of a disk of Windows is.
 */
const ADDRESS_LIKE = /^\s*[a-z][a-z0-9+.-]+:\/\//i;

/**
 * Whether the kit gets a parameter's value as a path: every value of a path, and a value of a
 * url_or_path or a text_or_path that is no link, or no text the parameter takes as it is. A text
 * on which the pattern runs V8's stack out, as the cuts pattern did on one of about 3 million
 * characters in Node 22.22.1 and 24.22.1, is refused in words that name no length (unreadWords): a
 * pattern may run out on a text shorter than MOST_VALUE_BYTES, which tooLongValue lets through, and
 * a caller may not have asked tooLongValue first.
 */
function readsAsPath(name: string, param: ParamDefinition, text: string): boolean {
  if (param.type === 'url_or_path') return !isUrl(text);
  if (param.type === 'text_or_path') {
    const taken = takesText(param, text);
    if (taken === undefined) throw new ArgumentError(unreadWords(name));
    return !taken;
  }
  return param.type === 'path';
}

/** Whether a text_or_path parameter takes a text as it is, or undefined for a text on which its pattern runs V8's stack out. */
function takesText(param: ParamDefinition, text: string): boolean | undefined {
  try {
    return textPattern(param).test(text);
  } catch (error) {
    if (error instanceof RangeError) return undefined;
    throw error;
  }
}

/**
 * The host part of a folder name, as launch-film's folderFor names its own: the hostname URL gives, without a www. at its
 * start and with a hyphen for each character other than a to z, 0 to 9, a dot or a hyphen. So https://www.linear.app gives
 * linear.app, https://a_b.com gives a-b.com, though launch-film itself refuses such a host, and https://www. gives nothing, for
 * the folder launch-film-; up to 0.2.4 a host of www. alone named no folder, so the kit saved in its own and no check held it.
 * Each kit whose folder name holds {host} gets the folder as --out, so one whose own default is named another way for some hosts
 * saves in this one all the same. Undefined for a value that is no url, for a url whose host unreadHost refuses, which is never
 * parsed, as buildCommand and the handler refuse it, and for a url that URL cannot parse: the kits refuse such a url before they
 * name a folder.
 */
export function hostOf(value: string): string | undefined {
  if (!isUrl(value) || unreadHost(value) !== undefined) return undefined;
  try {
    return new URL(value).hostname.replace(/^www\./, '').replace(/[^a-z0-9.-]/gi, '-');
  } catch {
    return undefined;
  }
}

/**
 * The most links the system follows on one path, as Linux counts them: it finds no path through
 * more. macOS and the BSDs follow 32, and find no path through more than that themselves.
 */
const MOST_LINKS = 40;

function codeOf(error: unknown): string {
  return (error as NodeJS.ErrnoException).code ?? 'EINVAL';
}

/**
 * The root of a path and the names below it, as a walk down it reads them: a path that is not
 * absolute below the folder makersmcp runs in. On Windows the path is resolved by its text first,
 * as realpathSync resolves one there.
 */
function rootAndNames(file: string): [string, string[]] {
  const given = process.platform === 'win32' ? path.resolve(file) : path.isAbsolute(file) ? file : `${process.cwd()}${path.sep}${file}`;
  const root = path.parse(given).root;
  return [root, given.slice(root.length).split(path.sep).filter(name => name !== '')];
}

/** The path of the folder above `text`, a path with no . or .. in it: with `root`, that folder is the root. */
function folderAbove(text: string, root: boolean): string {
  const cut = text.lastIndexOf(path.sep);
  return text.slice(0, root ? cut + 1 : cut);
}

/**
 * Why a walk down a path stops at a link whose target is not UTF-8, a code of makersmcp's own
 * that no system error has. Read as text, such a target has U+FFFD in place of the bytes it cannot
 * read, and that text may name another path that is there, while the system follows the bytes.
 */
const NOT_UTF8 = 'NOT_UTF8';

/**
 * The target of the link at `file`, read as bytes, as text, or nothing when those bytes are not
 * UTF-8: the text written back as UTF-8 then differs from them, so the text names another path.
 */
function linkTarget(file: string): string | undefined {
  const bytes = readlinkSync(file, { encoding: 'buffer' });
  const text = bytes.toString('utf8');
  return Buffer.from(text, 'utf8').equals(bytes) ? text : undefined;
}

/**
 * Where a walk down a path is: the root and the real names below it, its path, whether it is a folder, and the links followed.
 * Where a step stopped in a link's target, `reached` is where that target's walk got to (stepReal).
 */
interface RealWalk {
  root: string;
  real: string[];
  text: string;
  folder: boolean;
  links: number;
  reached?: Reached;
}

/**
 * Where a walk that stopped in a link's target got to (stepReal, Places.follow): `point`, the path down to the name that stopped
 * it in the deepest target, that folder's real path then that name, and `after`, the names after it there and then after the
 * link in each target and path around it, which lead on from whatever is made at that name later (stoppedAt).
 */
interface Reached {
  point: string;
  after: string[];
}

/** Where a walk got to (Reached) that got to `from` in the target or the path whose names are `names`, at the name `at` or in the target of the link of that name. */
function reachedPath(from: Reached, names: string[], at: number): Reached {
  return at + 1 === names.length ? from : { point: from.point, after: from.after.concat(names.slice(at + 1)) };
}

/**
 * One step of a walk down a path, by `name`, as the system takes it: a . or an empty name stays where
 * the walk is, a .. takes the folder above it, and a link is read (readlink) and its target walked
 * the same way from the folder the link is in, a .. in it taking the folder above the real one the
 * target reached, which realpathSync reads by the target's text instead. On Windows a target is read
 * by its text, as realpathSync reads it there. A target that is not UTF-8 is not walked (NOT_UTF8).
 * Gives why the step cannot be taken, or nothing. Where it cannot be taken in a link's target, the walk
 * is back where it was before the link, and `reached` is where that target's walk got to: the path down
 * to the name that stopped it in the deepest target, then the names after it in each target around it.
 */
function stepReal(walk: RealWalk, name: string): string | undefined {
  if (name === '' || name === '.' || name === '..') {
    if (!walk.folder) return 'ENOTDIR';
    if (name === '..' && walk.real.pop() !== undefined) walk.text = folderAbove(walk.text, walk.real.length === 0);
    return undefined;
  }
  const at = walk.real.length ? `${walk.text}${path.sep}${name}` : `${walk.root}${name}`;
  let target: string | undefined;
  try {
    const stats = lstatSync(at, { throwIfNoEntry: false });
    if (stats === undefined) return 'ENOENT';
    if (!stats.isSymbolicLink()) {
      walk.real.push(name);
      walk.text = at;
      walk.folder = stats.isDirectory();
      return undefined;
    }
    walk.links += 1;
    if (walk.links > MOST_LINKS) return 'ELOOP';
    target = linkTarget(at);
  } catch (error) {
    return codeOf(error);
  }
  if (target === undefined) return NOT_UTF8;
  const before = { root: walk.root, real: [...walk.real], text: walk.text, folder: walk.folder };
  let names: string[];
  if (process.platform === 'win32') {
    [walk.root, names] = rootAndNames(path.resolve(walk.real.length ? walk.text : walk.root, target));
    Object.assign(walk, { real: [], text: walk.root, folder: true });
  } else {
    if (target.startsWith(path.sep)) Object.assign(walk, { root: path.sep, real: [], text: path.sep, folder: true });
    names = target.split(path.sep);
  }
  for (let at = 0; at < names.length; at += 1) {
    const why = stepReal(walk, names[at]!);
    if (why !== undefined) {
      walk.reached = reachedPath(walk.reached ?? { point: path.join(walk.text, names[at]!), after: [] }, names, at);
      Object.assign(walk, before);
      return why;
    }
  }
  return undefined;
}

/**
 * A path with its links resolved as the system resolves them, as far down as the walk can take it.
 * It takes a path that path.resolve or path.join gave. A call may give a path of many thousands of
 * names, so its names are walked from the root down (stepReal) to the first that is not there, as
 * nothing below it can be: the calls on the file system grow with the depth of the folders that are
 * there, not with the length of the path. The names from there are joined as one text, as so many
 * arguments to one call would run out of stack. A name whose real path is longer than the system
 * takes ends the walk too, and so does a link whose target, read as bytes, is not UTF-8 (NOT_UTF8),
 * whatever its text with U+FFFD names: the folders above are still the real ones, but the system
 * may go on where the walk stopped, through links the names joined below never show, so confine
 * refuses a path whose walk stops at a name the system still finds, at a link whose target is not
 * UTF-8, or at a name the walk could not look at and cannot tell is not there (isInside), and holds
 * one whose walk stops where nothing is by where the walk reached (stoppedAt).
 */
export function realPath(file: string): string {
  return walkDown(file).real;
}

/**
 * Where a walk down a path stopped (walkDown): the path as written down to the name it stopped at,
 * why, the real path of the folder above that name, and the path's names with the index of that name.
 * Where it stopped in the target of the link at that name, `reached` is where that target's walk got
 * to, then the names after the link (stepReal).
 */
interface WalkStop {
  at: string;
  why: string;
  above: string;
  names: string[];
  found: number;
  reached?: Reached;
}

/** The walk down a path as realPath takes it: the real path, and where the walk stopped, if it stopped. */
export function walkDown(file: string): { real: string; stop?: WalkStop } {
  const [root, names] = rootAndNames(file);
  const walk: RealWalk = { root, real: [], text: root, folder: true, links: 0 };
  let found = 0;
  let why: string | undefined;
  while (found < names.length && (why = stepReal(walk, names[found]!)) === undefined) found += 1;
  const real = path.join(walk.text, names.slice(found).join(path.sep));
  if (found === names.length) return { real };
  const stop: WalkStop = { at: `${root}${names.slice(0, found + 1).join(path.sep)}`, why: why!, above: walk.text, names, found };
  if (walk.reached !== undefined) stop.reached = reachedPath(walk.reached, names, found);
  return { real, stop };
}

/**
 * Whether a walk that stopped (walkDown, Places.walkDown) at a name by which the system finds nothing, each link followed, stopped
 * where nothing is, at `point`, so that whatever is made there later lies where the walk got to. The walk knows it where lstat
 * found nothing (ENOENT, or ENOTDIR for a name below a file), and where the name is longer than its disk takes, which no disk
 * holds anything by. Where lstat could not look, a link may be there that leads on, out of baseDir too, to a path not there yet:
 * at a real path longer than the system takes, which the system passes all the same by the few letters of a link that leads there,
 * and in a folder this process may not search, which a kit run as another user may. So the path as written down to that name, which
 * may be the shorter one, is asked for the name itself: only where nothing is there, or no kit opens anything by the path as
 * written (opensNothing), did the walk get as far as the system does. More links than MOST_LINKS are no answer either, as a kit
 * that opens the file by its folder's real path follows fewer.
 */
function nothingAtStop(stop: WalkStop, point: string): boolean {
  if (stop.why === 'ENOENT' || stop.why === 'ENOTDIR') return true;
  // In a path no longer than the system takes, what is too long is the name.
  if (stop.why === 'ENAMETOOLONG' && Buffer.byteLength(point) <= (process.platform === 'linux' ? PATH_MOST : PATH_LEAST)) return true;
  try {
    return lstatSync(stop.at, { throwIfNoEntry: false }) === undefined;
  } catch (error) {
    return opensNothing(error);
  }
}

/**
 * Whether `error`, of a look at a path as a kit gets it, says that no kit opens anything by it: the path or a name in it is longer
 * than the system takes, or it holds a NUL, which no path holds (ERR_INVALID_ARG_VALUE, Node's own).
 */
function opensNothing(error: unknown): boolean {
  return ['ENAMETOOLONG', 'ERR_INVALID_ARG_VALUE'].includes(codeOf(error));
}

/**
 * Under confine, the path a walk that stopped (walkDown, Places.walkDown) is held to baseDir by, whose
 * real path is `realBase`, or null where it is not known where the path leads. Where the system finds
 * the path down to the name the walk stopped at, it goes on from there where the walk could not: null.
 * A walk that stopped at a link whose target is not UTF-8, which it does not walk (NOT_UTF8), leads
 * where it is not known wherever that link lies, as the bytes of its target may name a path inside
 * baseDir or outside it, there or made later: null. Else, where the system finds nothing there, the path
 * is held by where the walk got to (Reached): the name not there, in the deepest target where the walk
 * stopped in a link's target, as at a link to a path not there yet, which a kit or another program may
 * make before the kit follows the link, then the names after it, read as from a plain folder made
 * there. Where that name, or a folder a .. after it goes up to, lies outside baseDir, the path down to
 * there is given, as what is made there is no part of baseDir; else the whole path. In baseDir, a walk
 * that stopped where it could not look leads where it is not known, unless nothing is there: null
 * (nothingAtStop).
 */
function stoppedAt(stop: WalkStop, realBase: string): string | null {
  if (existsSync(stop.at) || stop.why === NOT_UTF8) return null;
  const { point, after } = stop.reached ?? { point: path.join(stop.above, stop.names[stop.found]!), after: stop.names.slice(stop.found + 1) };
  if (!liesIn(realBase, point)) return point;
  if (!nothingAtStop(stop, point)) return null;
  const below = relativePath(realBase, point);
  let depth = below === '' ? 0 : below.split(path.sep).length;
  for (let at = 0; at < after.length; at += 1) {
    if (after[at] === '..') depth -= 1;
    else if (after[at] !== '' && after[at] !== '.') depth += 1;
    if (depth < 0) return path.join(point, after.slice(0, at + 1).join(path.sep));
  }
  return path.join(point, after.join(path.sep));
}

/**
 * Whether `file` is inside `folder` by their real paths (realPath), or undefined when it is not known
 * where the walk down `file` leads (stoppedAt), so it may lead out of `folder` or into it. `realFolder`
 * is the real path of `folder` when the caller has it already.
 */
function isInside(folder: string, file: string, realFolder = realPath(folder)): boolean | undefined {
  const real = followedPath(file, realFolder);
  return real === null ? undefined : liesIn(realFolder, real);
}

/** realPath of `file`, or the path confine holds it by where its walk stopped (stoppedAt), with `realBase` the real path of baseDir, or null. */
function followedPath(file: string, realBase: string): string | null {
  const { real, stop } = walkDown(file);
  return stop === undefined ? real : stoppedAt(stop, realBase);
}

/** Whether the real path `real` is the real path `realFolder` or one below it. */
function liesIn(realFolder: string, real: string): boolean {
  const relative = relativePath(realFolder, real);
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

/** The refusal of a path outside baseDir under confine, by the parameter `name`, with the path as `shown` writes it. */
function outsideBase(name: string, shown: string, baseDir: string): string {
  return `${name}: ${shown} is outside ${baseDir}, the only folder this server reads from`;
}

/**
 * The refusal of `file`, a path outside baseDir, where makersmcp's own settings keep it to that folder (confine 'user'): that a link
 * leads out where the path as it reads lies in baseDir, which setting keeps it there, and the ways on. A file is the user's to bring
 * in, as the limit is theirs, so no words tell the assistant to copy one past it. A folder to save in that the call left to the kit
 * (`gave` false) is moved by an out_dir. A service's refusal says no more than the reason (outsideBase), as it brings each file itself.
 */
function outsideKept(name: string, shown: string, file: string, baseDir: string, gave: boolean): string {
  const where = liesIn(path.resolve(baseDir), file) ? `leads through a link out of ${baseDir}` : `is outside ${baseDir}`;
  const ways = name !== 'out_dir'
    ? 'ask the user to put the file there, or to choose another folder with MAKERSMCP_OUT.'
    : gave ? 'give a folder inside it, or leave out_dir out.' : 'give out_dir another folder inside it.';
  return `${name}: ${shown} ${where}, the only folder this server reads from and saves in while MAKERSMCP_CONFINE is on: ${ways}`;
}

/**
 * The two paths by which a look under confine tells a path in baseDir and a folder above it (LinkHold): baseDir as the host gives it,
 * and `real`, its real path. A look takes each link by reading its target, so it meets what is in baseDir by the real path, whatever
 * links the host puts above it, and a link between those two paths, met on the way from one to the other, is read with lstat alone.
 */
function baseForms(baseDir: string, real: string): string[] {
  return [path.resolve(baseDir), real];
}

/** Why a walk stops at a link it cannot follow, or at a name in one's target; at any other error the system did not let it look. */
const LINK_STOPS = new Set(['ENOENT', 'ENOTDIR', 'ELOOP', 'ENAMETOOLONG', 'EINVAL', NOT_UTF8]);

/**
 * The refusal of `file`, a path under confine of which it is not known where it leads (isInside), by the parameter `name`,
 * with the path as `shown` writes it: its walk stops at a link makersmcp cannot follow, or in a folder the system does not let
 * makersmcp look into, as one of another user, whom a launcher may run the kits as (LocalBackend).
 */
function unknownWay(name: string, shown: string, file: string, baseDir: string): string {
  const why = walkDown(file).stop?.why;
  if (why === undefined || LINK_STOPS.has(why)) {
    return `${name}: ${shown} goes through a link makersmcp cannot follow, as one to a folder whose path is longer than the system takes or to a name that is not UTF-8, so makersmcp cannot tell whether it leads inside ${baseDir}, the only folder this server reads from: give a path with no such link.`;
  }
  return `${name}: ${shown} goes through a folder the system does not let makersmcp look into, so makersmcp cannot tell whether it leads inside ${baseDir}, the only folder this server reads from: give a path with no such folder.`;
}

/** Whether lstat finds a link at `file`, false where nothing is there, as below a plain file, or no kit can open it (opensNothing), and undefined where the system does not say. */
function linkAt(file: string): boolean | undefined {
  try {
    return lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink() === true;
  } catch (error) {
    return codeOf(error) === 'ENOTDIR' || opensNothing(error) ? false : undefined;
  }
}

/** Whether lstat finds nothing at `file`; false where the system does not say. */
function nothingIsAt(file: string): boolean {
  try {
    return lstatSync(file, { throwIfNoEntry: false }) === undefined;
  } catch (error) {
    return codeOf(error) === 'ENOTDIR';
  }
}

/** Whether lstat finds a link at `file`; false where it finds nothing or cannot look. */
function isLink(file: string): boolean {
  return linkAt(file) === true;
}

/**
 * The start of every path below `folder`: the folder and a separator. A root, as path.resolve
 * writes one, ends in its separator already, so the paths below it start with the root itself.
 */
function startBelow(folder: string): string {
  return folder.endsWith(path.sep) ? folder : `${folder}${path.sep}`;
}

/**
 * A path read from a value a call gave, as a refusal writes it: as far as it runs along the base
 * folder's path, which no call gave, as makersmcp's own lines write a path (shownPath), and the rest
 * as shownGiven writes a value, so a format character the call gave does not hide in it.
 */
export function shownGivenPath(file: string, baseDir: string): string {
  let along = baseDir;
  while (file !== along && !file.startsWith(startBelow(along)) && path.dirname(along) !== along) along = path.dirname(along);
  if (file === along) return shownPath(file);
  const head = startBelow(along);
  return file.startsWith(head) ? `${shownPath(head)}${shownGiven(file.slice(head.length))}` : shownGiven(file);
}

/**
 * Turns a tool call into the kit's arguments: the positional ones from `args`,
 * then a flag for each parameter given, then the folder and the other kits the
 * tool uses. Relative paths are read from baseDir, where the folders go too. For a
 * kit whose input is params, the same values, after the same checks, make one JSON
 * object, with the members of the tool's `stdin`, a member for each flag and `out`
 * for the folder, which the kit gets on its stdin, its arguments --params - alone.
 */
export function buildCommand(
  tool: ToolDefinition,
  input: Record<string, unknown>,
  context: CommandContext,
): BuiltCommand {
  // Each value of the call is read once, here: every check below and the command read this copy alone (readCall).
  const call = readCall(tool, input);
  const { baseDir, linked } = context;
  const outside = (name: string, shown: string, file: string): string => (context.confine === 'user' ? outsideKept(name, shown, file, baseDir, Boolean(call.out_dir)) : outsideBase(name, shown, baseDir));
  // baseDir's real path under confine, taken once in the call.
  let realBase: string | undefined;
  const base = () => (realBase ??= realPath(baseDir));
  const resolve = (name: string, value: string): string => {
    const full = resolvedPath(baseDir, value, linked);
    const inside = context.confine ? isInside(baseDir, full, base()) : true;
    if (inside === undefined) throw new ArgumentError(unknownWay(name, shownGiven(value), full, baseDir));
    if (!inside) throw new ArgumentError(outside(name, shownGiven(value), full));
    return full;
  };
  // Under confine a file the kit reads that the call does not give itself, one a file it gives names, one in a folder given
  // or beside a file, or one a text names that the kit reads in place of the text, is held to baseDir by its real path, as
  // a path the call gives is, before makersmcp looks at what it is: one outside, or one through a link makersmcp cannot
  // follow, is refused, and is asked only what the walk to its real path asks, lstat of each name and readlink of each link,
  // and where the walk stops at a name, whether the system finds the path down to that name (existsSync, which follows its
  // links), and where the walk could not look at that name, whether it is there itself (lstat, nothingAtStop): makersmcp calls
  // neither statSync nor openSync on it. Where the system finds nothing there, as at a link to a path
  // not there yet, the file is held by the path the walk reached through that link's target (stoppedAt), where the kit would
  // follow it once a kit or another program makes that path; a stop at a link whose target is not UTF-8 refuses the file
  // wherever that link lies, as makersmcp cannot follow it. Such files may be many thousands in a few folders, so each
  // folder is walked once, and a file itself only when lstat finds a link there, in a folder inside or outside, as a link
  // outside may lead in. The walks share one bare look (Places): each path they meet is looked at with lstat once in the look,
  // and each link is read once, but where a walk reads a link and passes MOST_LINKS on its target's way only for the links it
  // followed before that link, nothing is kept of the link (Places.follow), so a later walk that meets it may read it again,
  // and a walk reads 40 links at most. A link is walked from where its folder's walk ended, by its own name and its target's,
  // so beside those reads it costs at most an lstat by its path, an lstat and a readlink by its name in its folder's real
  // path, and a look at each path its target meets that the look has not met, whatever the depth of its folder. baseDir
  // itself, which a film.json names by . or .., by its real path or through a link to the folder above it, is inside, though
  // the folder above it is not. The folder the kit saves in, when the call does not give it, is held the same way, and so
  // are, in the check of a folder the kit replaces (refuseReplacing), that folder, the one copied, the marker it reads and
  // each link it would follow there.
  const walks = new Places(true);
  // Each folder's walk, as followedPath reads it: its end and the folder's real path; where it stopped and the system finds
  // nothing there, no end and the path stoppedAt holds it by; and null where it is not known where the folder leads.
  const folderWalk = new Map<string, { walk?: MetWalk; real: string } | null>();
  // The real path of a walk's end or the path it is held by where it stopped, as followedPath gives it, or null.
  const realOf = ({ walk, stop }: { walk: MetWalk; stop?: WalkStop }): string | null => {
    if (stop === undefined) return walk.met.fullPath();
    return stoppedAt(stop, base());
  };
  const own = path.resolve(baseDir);
  // With `links`, a file that lstat does not find a link at is left as it is, as one in a folder held already lies inside.
  // One lstat may not look at, as in a folder that may be listed but not searched, may be a link, so it is refused.
  const held = (name: string, file: string, links = false): void => {
    if (!context.confine || file === own || file === base()) return;
    let link: boolean | undefined;
    if (links && (link = linkAt(file)) === false) return;
    const folder = path.dirname(file);
    let at = folderWalk.get(folder);
    if (at === undefined) {
      const walked = walks.walkDown(folder);
      const real = realOf(walked);
      folderWalk.set(folder, (at = real === null ? null : { walk: walked.stop === undefined ? walked.walk : undefined, real }));
    }
    const refused = (inside: boolean | undefined) => new ArgumentError(
      inside === undefined ? unknownWay(name, shownGivenPath(file, baseDir), file, baseDir) : outside(name, shownGivenPath(file, baseDir), file),
    );
    if (at === null) throw refused(undefined);
    link ??= linkAt(file);
    if (link === undefined) throw refused(undefined);
    let inside: boolean | undefined = liesIn(base(), path.join(at.real, path.basename(file)));
    if (link) {
      const real = at.walk === undefined ? followedPath(file, base()) : realOf(walks.walkDown(file, at.walk));
      inside = real === null ? undefined : liesIn(base(), real);
    }
    if (inside !== true) throw refused(inside);
  };

  const values: Record<string, unknown> = {};
  // The files and folders the call names, as the kit gets them, and each with its parameter and its place in a list of files.
  const files: string[] = [];
  const inputs: Record<string, string> = {};
  const given: GivenFile[] = [];
  // What stat gave for each of them and for each file a file the kit reads names (refuseNotOnDisk), so each is looked at
  // once; under confine only one held inside baseDir is looked at.
  const stated = new Map<string, Stats | undefined>();
  // The files the kit reads in a folder given or beside a file, there or not, which the running jobs are held against too.
  const nextTo: string[] = [];
  // The files of a folder the kit copies that only the copy brings back to the folder it replaces (Copy.comesBack), which the
  // running jobs are held against too, as the copy reads them after the kit starts.
  const comesBack: string[] = [];
  // A required parameter a backend called without the handler leaves out (leftOutValue: undefined, null, empty text, or for
  // one of one value anything String writes as empty text, like an empty list), or a required list or repeat it gives as an
  // empty list, is refused, as the schema refuses it: the kit would get no flag, the text undefined, an empty argument, or for
  // a path the folder relative paths are read from. A parameter in args is taken as required, as a kit file must mark it. It
  // is asked first, as whether the call takes out_dir rests on the parameters.
  for (const [name, param] of Object.entries(tool.params)) {
    const value = call[name];
    const empty = leftOutValue(param, value)
      || (takesItems(param) && Array.isArray(value) && value.length === 0);
    if (empty && (param.required || placed(tool, name))) throw new ArgumentError(requiredWords(name));
  }
  // out_dir names a folder only as text, as the handler takes it. Any other out_dir a backend called without the handler gives a
  // call that takes out_dir (takesOutDir) is refused: left out, it would start the job in the default folder, where a run
  // replaces what an earlier one left. A call that takes none, of a tool that saves in a folder, is told below to leave it out
  // unless it gives as text the folder the kit saves in, and a tool that saves nothing, like check_pwa_screenshots, leaves any
  // out_dir out. Where whether the call takes out_dir rests on its values, takesOutDir writes a list given for a parameter of one
  // value as the text the kit gets, so the cap holds each such list first (writtenTooLong) and no list is joined before the cap
  // has counted it.
  const outDir = call.out_dir;
  if (outDir !== undefined && outDir !== null && typeof outDir !== 'string') {
    const written = writtenTooLong(tool, call);
    if (written !== undefined) throw new ArgumentError(written);
    if (takesOutDir(tool, call)) throw new ArgumentError(OUT_DIR_NOT_TEXT);
  }
  // A kit file gives a list and a repeat a flag (validateKitDefinition): the kit gets a list as its items joined by commas after
  // its flag and a repeat as its flag once for each item. So a value of either that is no list, which a backend called without
  // the handler may give, is refused: a text given for a repeat would reach the kit one flag a character, and one given for a
  // list would stop buildCommand with a TypeError where it joins the items, with no kit started. The refusal says to leave the
  // value out only where the parameter is not required, read as the check above reads it.
  for (const [name, param] of Object.entries(tool.params)) {
    if (!takesItems(param)) continue;
    const value = call[name];
    if (value !== undefined && value !== null && value !== '' && !Array.isArray(value)) {
      throw new ArgumentError(notListWords(name, param.required || placed(tool, name)));
    }
  }
  // A value longer than MOST_VALUE_BYTES as the call gives it, a list joined by commas and a repeat item by item, by its count
  // of items and in all (MOST_REPEAT_BYTES), is refused before any pattern reads it, here for a backend called without the
  // handler; a path the kit gets resolved may be longer. So is a call whose values hold more than MOST_LISTS lists as join
  // writes them, a list that items share each time, before any join of them below.
  const long = tooLongValue(tool, call);
  if (long !== undefined) throw new ArgumentError(long);
  // A url the schema does not take, which a backend called without the handler may give, is refused too, read from the copy as
  // the text the kit gets (readValue), the text the cap held: the kits read some such values as an address, like acme.com as
  // https://acme.com or one with white space at an end without it, and save in their default folder for it, while a folder is
  // named here only from an address isUrl takes, so the busy check, the brand check and, under confine, the hold of that folder
  // would not see it.
  for (const [name, param] of Object.entries(tool.params)) {
    if (param.type !== 'url' || leftOutValue(param, call[name])) continue;
    const value = readValue(param, call[name]);
    if (typeof value !== 'string' || !isUrl(value)) throw new ArgumentError(notAddressWords(name, value));
  }
  // A value past the bound the kit's own reader holds it to before any work (most and mostItems), and of a kit whose input is
  // params a list or a repeat of more than MOST_ITEMS items, is refused before anything starts, in words that give that bound: the
  // kit would refuse it after the job had started, and its readObject called in a program's own process reads a list item by item.
  const past = pastBoundWords(tool, call, kitOf(tool, context.installed));
  if (past !== undefined) throw new ArgumentError(past);
  // An address of a url or a url_or_path whose host makersmcp does not parse (unreadHost) is refused here, read from the copy as
  // the text the kit gets, before any check below parses it, as a backend called without the handler may give one.
  for (const [name, param] of Object.entries(tool.params)) {
    if ((param.type !== 'url' && param.type !== 'url_or_path') || leftOutValue(param, call[name])) continue;
    const value = readValue(param, call[name]);
    const reason = typeof value === 'string' && isUrl(value) ? unreadHost(value) : undefined;
    if (reason !== undefined) throw new ArgumentError(unreadHostWords(name, reason));
  }
  // A value read as a file or a folder, as the kit gets it: the value of a parameter that takes one, or one item of a list of
  // files, at its place in that list, each looked at alike. The words of a refusal name the item by its parameter and its place.
  const fileValue = (key: string, place: number | null, param: ParamDefinition, text: string): string => {
    const name = placeWords(key, place);
    const kept = !readsAsPath(name, param, text);
    // A kit that tells a file by the value itself, like one that ends in .json, takes what it
    // matches for a file, a link too, and anything else for an address. A link is no path, so
    // unprintablePath does not look at it: the refusal writes it in a code span, as MakersMCP-Api
    // writes its own, so a control or format character in it reaches the client as its escape.
    // A value on which that pattern runs V8's stack out is refused in makersmcp's words (matcher).
    const asFile = param.type === 'url_or_path' && param.filePattern !== undefined ? matcher(name, param.filePattern) : undefined;
    if (kept && asFile?.(text)) {
      throw new ArgumentError(fileNotAddressWords(name, text, param));
    }
    // A kit that reads what has the text's name in baseDir, where kits run, in place of the text (readsFirst): under confine
    // that name is held to baseDir as a file the kit reads is, before it is looked at. The name is the text as the kit looks it
    // up, its white space taken off its ends where the kit takes it off (readsFirstTrimmed), and only a text the kit looks up at
    // all, where it looks up some alone (readsFirstPattern), like voiceoverfit a list and never seconds, is looked for.
    const looked = param.readsFirstTrimmed ? text.trim() : text;
    if (kept && param.readsFirst !== undefined && (param.readsFirstPattern === undefined || matcher(name, param.readsFirstPattern)(looked))) {
      const named = path.resolve(baseDir, looked);
      held(name, named);
      refuseNamedText(name, param, kitOf(tool, context.installed), looked, named, baseDir);
    }
    if (kept) return text;
    if (param.type === 'text_or_path' && isUrl(text)) {
      throw new ArgumentError(`${name}: the kit cannot read a link. Give the text itself, or a file. ${param.description}`);
    }
    const value = resolve(name, text);
    const address = ADDRESS_LIKE.test(text);
    if (address && param.type === 'path' && !existsSync(value)) {
      throw new ArgumentError(`${name}: the kit cannot read a link. Give a path on this machine. ${param.description}`);
    }
    // A path too long for any file or for the system, or with a name its disk takes for none, is told so, where the system
    // says no more than that it has none there.
    const noFile = ({ why }: TooLong) => new ArgumentError(`${name}: the path ${why}, so no file can be there. ${param.description}`);
    const tooLong = pathTooLong(value) ?? (address ? undefined : nameTooLong(value, baseDir));
    if (tooLong) throw noFile(tooLong);
    if (!existsSync(value)) {
      const past = address ? undefined : pastDisk(value, baseDir);
      if (past) throw noFile(past);
      throw new MissingFileError(nothingAt(name, param, shownGivenPath(value, baseDir), text, paddedValue(name, param, text, context, asFile)), value);
    }
    // A kit that takes a file here only by a name with one ending, as reframekit takes cuts by .json, would refuse any other.
    if (param.fileEnding !== undefined && !endsIn(value, param.fileEnding)) {
      throw new ArgumentError(`${name}: ${kitOf(tool, context.installed)} takes a file here only by a name that ends in ${param.fileEnding}, and would refuse ${shownGivenPath(value, baseDir)}. ${param.description}`);
    }
    if (asFile && !asFile(value)) {
      throw new ArgumentError(`${name}: the kit takes ${shownGivenPath(value, baseDir)} for an address, not for a file. ${param.description}`);
    }
    const stats = refuseNotOnDisk(name, value, baseDir);
    stated.set(value, stats);
    // The files the kit reads in a folder given, each as a file: those the parameter's inFolder names, like a brand kit's
    // brand.json and _brand.yml, and the marker of a folder given for the kit to copy in, like brand.json in the brand folder given.
    const inside = [...(param.inFolder ?? []), ...Object.values(tool.out?.replaces ?? {}).filter(kind => kind.from === key).map(kind => kind.marker)];
    if (inside.length && stats?.isDirectory()) {
      for (const file of inside) {
        const each = path.join(value, file);
        held(name, each);
        refuseNotOnDisk(name, each, baseDir);
        nextTo.push(each);
      }
    }
    // The files the kit reads next to a file given, each as a file: like a demo's steps.json beside its video, or a film's
    // .timeline.json beside the film. A name on which an end runs V8's stack out is refused in makersmcp's words.
    // One the kit reads only as a regular file, passing over anything else, as launch-film reads the timeline beside a film
    // (BesideFile.regularOnly), is not refused for what it is, as the kit would pass over it.
    const besides = besideFiles(value, stats, param.beside);
    if (besides === undefined) throw new ArgumentError(unreadHowWords(name));
    for (const { file, onDisk, above } of besides) {
      // The folder a person keeps makersmcp to may itself have the name a kit looks one folder up from (BesideFile.folder), as one
      // named music has: with nothing there the kit reads nothing outside. A service's folder is held whether anything is there or not.
      if (above && context.confine === 'user' && nothingIsAt(file)) continue;
      held(name, file);
      if (onDisk) refuseNotOnDisk(name, file, baseDir);
      nextTo.push(file);
    }
    files.push(value);
    given.push([key, place, value]);
    if (place === null) inputs[key] = value;
    return value;
  };
  for (const [name, param] of Object.entries(tool.params)) {
    let value = call[name];
    if (leftOutValue(param, value)) continue;
    // A parameter of one value is read from the copy as the text String writes for it (readValue), the text the checks above
    // read, so the folder and the checks below read what the kit reads, a path resolved as the kit gets it.
    value = readValue(param, value);
    if (param.type === 'path' || param.type === 'url_or_path' || param.type === 'text_or_path') {
      value = fileValue(name, null, param, String(value));
    } else if (param.type === 'paths') {
      // Each file of a list is one a path takes. An empty item, which the schema refuses and a backend called without the handler
      // may give, would name the folder relative paths are read from.
      const one: ParamDefinition = { ...param, type: 'path' };
      value = (value as unknown[]).map((item, at) => {
        if (leftOutValue(one, item)) throw new ArgumentError(`${placeWords(name, at + 1)}: it is empty. Give the path of a file, or leave the item out.`);
        return fileValue(name, at + 1, one, String(item));
      });
    }
    values[name] = value;
  }

  // A kit whose input is params (a tool with stdin) gets one JSON object on its stdin and --params - alone on its command
  // line: the object holds what the command line would, each value as its flag would get it, under the member its flag names
  // without its dashes, a switch as true and a repeat's items as a list, so no value from outside stands on any command line.
  const object: Record<string, unknown> | undefined = tool.stdin ? Object.create(null) as Record<string, unknown> : undefined;
  // An address goes to the kit with the user name and the password the user's own setting gives for its site, where the call gives
  // neither (CommandContext.login): in that object alone, never on a command line, and never into `values`, which the folders are
  // named after and refusals are written from.
  const asGiven = (name: string): string => {
    const text = String(values[name]);
    const { type } = tool.params[name]!;
    return object && context.login !== undefined && (type === 'url' || type === 'url_or_path') && isUrl(text) ? context.login(text) : text;
  };
  const filled = (text: string) => {
    const match = /^\{(\w+)\}$/.exec(text);
    return match ? asGiven(match[1]!) : text;
  };
  const args = object ? [] : (tool.args ?? []).map(filled);
  if (object) {
    // A member of stdin is its text filled as an argument of args is, a number or integer parameter's value as the number the
    // call gave (jsonNumber), or true for a switch the tool always gives, like "analyze": true, which the kit reads as that switch
    // given. The parameters below come after it, so one whose flag names a member that is true here writes its value over that
    // true where the call has one, like the times of easysfxkit's look, and leaves it where the call has none.
    for (const [member, text] of Object.entries(tool.stdin!) as Array<[string, unknown]>) {
      // A definition no load checked, as one a service hands LocalBackend itself, may hold any value here: only true and a text go
      // in, as a kit file holds no other (validateKitDefinition), and any other starts nothing, so no object reaches the kit nested.
      if (text !== true && typeof text !== 'string') {
        throw new ArgumentError(`${tool.name}: stdin.${shownPath(member)} is neither a text nor true, as a kit file gives each member of stdin, so nothing was started.`);
      }
      const match = typeof text === 'string' ? /^\{(\w+)\}$/.exec(text) : null;
      object[member] = text === true ? true : (match ? jsonNumber(tool.params[match[1]!]!, call[match[1]!]) : undefined) ?? filled(text);
    }
  }

  for (const [name, param] of Object.entries(tool.params)) {
    const value = values[name];
    if (!param.flag || value === undefined) continue;
    const member = flagMember(param.flag);
    if (param.type === 'boolean') {
      if (value !== (param.when ?? true)) continue;
      if (object) object[member] = true;
      else args.push(param.flag);
    } else if (param.type === 'list') {
      const items = value as string[];
      if (!items.length) continue;
      if (object) object[member] = items.join(',');
      else args.push(param.flag, items.join(','));
    } else if (param.type === 'repeat' || param.type === 'paths') {
      // The files of a list are a list for one file too, in the order the call gives them, which may be the order of slides.
      const items = (value as string[]).map(item => String(item));
      if (object) {
        if (items.length) object[member] = items;
      } else {
        for (const item of items) args.push(param.flag, item);
      }
    } else if (object) {
      object[member] = jsonNumber(param, call[name]) ?? asGiven(name);
    } else {
      args.push(param.flag, String(value));
    }
  }

  let folder: string | undefined;
  let movable = false;
  // Where makersmcp chose the folder among the free names (out.free): its own name where that was taken, and where the folder
  // stands on a command line, so the call can be written without it (BuiltCommand.asked).
  let chosen = false;
  let chosenAt = 0;
  let skipped: SkippedFolder | undefined;
  if (tool.out) {
    const wantedDir = typeof outDir === 'string' && outDir ? outDir : undefined;
    const whole = fill(tool.out.name, tool, values);
    const named = whole === undefined ? undefined : whole + partOfName(tool.out, values);
    const other = named === undefined && tool.out.otherwise !== undefined
      ? fill(tool.out.otherwise, tool, values)
      : undefined;
    // A folder the kit saves in that the call does not give, its default or one it picks itself, and a file a run writes in
    // the folder (runFiles) are held to baseDir as a file the kit reads is (held): through a link outside, the kit would write
    // there. Such a refusal names out_dir where the call gives it or could, and else the parameter the folder is taken from,
    // like film for render_launch_film, which takes no out_dir.
    const asked = wantedDir !== undefined || (other === undefined && tool.out.flag)
      ? 'out_dir'
      : folderParam(other !== undefined ? tool.out.otherwise! : tool.out.name, tool, values);
    // The folder the kit picks itself and takes no flag for: one a file the call gives decides (out.otherwise), and that of a
    // tool with no flag for a folder, like render_launch_film beside its film. out_dir cannot move it, so a call that gives
    // another, or one that is not text, is told to leave it out: from a backend called without the handler, the job would else
    // name a folder the kit never writes in as its own, and be held against the running jobs by that folder.
    const own = other ?? (tool.out.flag ? undefined : named);
    const away = outDir !== undefined && outDir !== null && outDir !== '';
    if (own !== undefined) {
      folder = path.resolve(baseDir, own);
      // Any other out_dir is told to leave it out before it is held to baseDir, so under confine one outside is not told first
      // that it is outside, and then to leave it out.
      if (away && (wantedDir === undefined || resolvedPath(baseDir, wantedDir, linked) !== folder)) {
        throw new ArgumentError(`out_dir: with these arguments ${tool.name} saves in ${shownGivenPath(folder, baseDir)} and cannot save anywhere else. Leave out_dir out.`);
      }
      if (wantedDir === undefined) held(asked, folder);
      else resolve('out_dir', wantedDir);
    } else if (!tool.out.flag) {
      // A tool with no flag for a folder whose arguments do not say where the kit saves.
      if (away) throw new ArgumentError(`out_dir: ${tool.name} takes no out_dir. Leave out_dir out.`);
    } else if (wantedDir !== undefined || named !== undefined) {
      // The kit holds the folder's path it is handed to its bound (out.most) before any work, as it leaves room for what a run
      // makes there, so one past it, given or the default in baseDir, is refused here, from the path as the kit gets it, before
      // anything looks at it, and so is one with a name longer than a disk takes (nameTooLong): under confine too, where resolve
      // walks a path the call gives to its real path, so one through a link outside baseDir is told its bound, not that it is
      // outside.
      // For a tool that takes the next free name (out.free) the longest it may take is judged, so whether a call may start never
      // rests on how many folders are there.
      const next = Boolean(tool.out.free) && wantedDir === undefined;
      const first = wantedDir !== undefined ? resolvedPath(baseDir, wantedDir, linked) : path.resolve(baseDir, named!);
      const wanted = next ? `${first}-${MOST_FREE}` : first;
      const size = Buffer.byteLength(wanted, 'utf8');
      const instead = (shorter: TooLong['shorter']) => (wantedDir !== undefined ? undefined : shorterFolder(tool, values, shorter, context.confine === true));
      if (tool.out.most !== undefined && size > tool.out.most) {
        throw new ArgumentError(outPastWords(kitOf(tool, context.installed), tool, tool.out.most, size, instead('path'), next));
      }
      const tooLong = nameTooLong(wanted, baseDir);
      if (tooLong) throw new ArgumentError(outTooLongWords(tool, tooLong, instead(tooLong.shorter)));
      folder = wantedDir !== undefined ? resolve('out_dir', wantedDir) : first;
      // The folders beside the one makersmcp is kept to are outside, and a kit that looks into its folder's neighbours (out.readsBeside)
      // would read them. A service's jobs take no out_dir.
      if (tool.out.readsBeside && context.confine === 'user' && wantedDir !== undefined && realPath(folder) === base()) {
        throw new ArgumentError(`out_dir: ${shownGiven(wantedDir)} is all of ${baseDir}, the folder makersmcp is kept to while MAKERSMCP_CONFINE is on, and ${kitOf(tool, context.installed)} also looks into the folders beside the one it saves in: give a folder inside it, or leave out_dir out.`);
      }
      if (next) {
        const own = folder;
        folder = freeFolder(own, context.taken);
        if (folder === undefined) {
          const last = shownPath(`${path.basename(own)}-${MOST_FREE}`);
          throw new ArgumentError(`out_dir: ${shownPath(path.basename(own))} to ${last} are all taken in ${shownPath(path.dirname(own))}: give out_dir a new or an empty folder.`);
        }
        if (folder !== own) skipped = { folder: own, ...(context.taken?.(own) ? { busy: true as const } : {}) };
        chosen = true;
      }
      if (wantedDir === undefined) held(asked, folder);
      if (wantedDir === undefined && context.confine !== true && isLink(folder)) throw new ArgumentError(outLinkWords(tool, folder, baseDir));
      // A path longer than the system takes, and a name of a folder still to be made that its disk does not take, which the kit
      // would meet once its job had started, are asked of them here, once the folder is held to baseDir.
      const past = pastDisk(folder, baseDir);
      if (past) throw new ArgumentError(outTooLongWords(tool, past, instead(past.shorter)));
      refuseReplacing(tool, folder, values, files, baseDir, context.confine ? held : undefined, base, comesBack);
      chosenAt = args.length;
      if (object) object[flagMember(tool.out.flag)] = folder;
      else args.push(tool.out.flag, folder);
      movable = true;
    }
    if (folder !== undefined) {
      for (const name of tool.out.runFiles ?? []) held(asked, path.join(folder, name));
      refuseRunFiles(tool, folder, given, baseDir);
    }
  }

  // Each kit the tool runs gets the copy makersmcp has, by its script's path: a command line kit by the flag, and a kit whose input
  // is params by the member its flag names without its dashes, like "easybrandkit", which the validator holds apart from every
  // other member, so the path never stands on a command line either. One makersmcp has not, which the kit would look for itself,
  // stops the call (usedKitWords), unless the call gives a file by usesUnless, which needs none: then it is left out.
  const unusable = usedKitWords(kitOf(tool, context.installed), tool, context.installed, given, context.held);
  if (unusable !== undefined) throw new ArgumentError(unusable);
  for (const [flag, kit] of Object.entries(tool.uses ?? {})) {
    const other = context.installed.get(kit);
    if (!other) continue;
    if (object) object[flagMember(flag)] = other.script;
    else args.push(flag, other.script);
  }

  const reads = [...files];
  // A film.json may name many thousands of files, and one file many times, so each is looked for in a set, not in the
  // list, and so is each file the kit reads beside one.
  const listed = new Set(reads);
  const looked = new Set<string>();
  const onDiskLooked = new Set<string>();
  for (const [key, at, file] of given) {
    const param = tool.params[key];
    if (!param?.reads) continue;
    const name = placeWords(key, at);
    let named: Array<[string, string]>;
    try {
      named = namedIn(file, param, context.confine !== undefined && context.confine !== false);
    } catch (error) {
      if (error instanceof PastSizeError) throw new ArgumentError(`${name}: ${shownGivenPath(file, baseDir)} ${PAST_SIZE}`);
      if (error instanceof UnreadError) {
        throw new ArgumentError(`${name}: the system does not let makersmcp read ${shownGivenPath(file, baseDir)}, so makersmcp cannot tell whether the files it names are inside ${baseDir}, the only folder this server reads from.`);
      }
      if (error instanceof TooLargeError) {
        // Past the kit's own bound (readsMost), the kit would refuse the file too, and the refusal says so, with what it takes.
        if (param.readsMost === undefined) throw new ArgumentError(`${name}: ${shownGivenPath(file, baseDir)} ${TOO_LARGE_TO_NAME}`);
        throw new ArgumentError(`${name}: ${kitOf(tool, context.installed)} takes a file here only up to ${param.readsMost / (1024 * 1024)} MB, and would refuse ${shownGivenPath(file, baseDir)}, which is larger. ${param.description}`);
      }
      throw error;
    }
    // The files met at each place, as the files the kit reads beside one depend on its place.
    const met = new Map<string, Set<string>>();
    for (const [place, each] of named) {
      if (!listed.has(each)) {
        held(name, each);
        stated.set(each, refuseNotOnDisk(name, each, baseDir));
        listed.add(each);
        reads.push(each);
      }
      if (!met.has(place)) met.set(place, new Set());
      const atPlace = met.get(place)!;
      if (atPlace.has(each)) continue;
      atPlace.add(each);
      // The files the kit reads next to a file named at this place, like a cues.json beside the music a film.json names,
      // each looked at once, though the film.json names that music many times or names other music of its folder.
      const besides = besideFiles(each, stated.get(each), param.beside, place);
      if (besides === undefined) throw new ArgumentError(unreadNamedWords(name, shownGivenPath(each, baseDir)));
      for (const { file: beside, onDisk, above } of besides) {
        // As with those beside a file the call gives: nothing there above the folder a person keeps makersmcp to is no file outside it.
        if (above && context.confine === 'user' && nothingIsAt(beside)) continue;
        if (!looked.has(beside)) {
          looked.add(beside);
          held(name, beside);
          nextTo.push(beside);
        }
        // Looked at as a file on a disk once, where a kit reads it so; one the kit reads only as a regular file, as launch-film
        // reads the cues.json beside a film's music, is passed over as the kit passes over it (BesideFile.regularOnly).
        if (onDisk && !onDiskLooked.has(beside)) {
          onDiskLooked.add(beside);
          refuseNotOnDisk(name, beside, baseDir);
        }
      }
    }
  }
  for (const file of [...nextTo, ...comesBack]) {
    if (listed.has(file)) continue;
    listed.add(file);
    reads.push(file);
  }
  const rest = { folder, movable, inputs, given, ...(skipped !== undefined ? { skipped } : {}), reads };
  // The call without the folder makersmcp chose, by which an identical call is told while the first one's job runs.
  if (!object) return { args, ...rest, ...(chosen ? { asked: JSON.stringify(args.filter((_, at) => at !== chosenAt && at !== chosenAt + 1)) } : {}) };
  // JSON.stringify writes a line feed in a value as \n, so the object is one line. One past what the supervisor reads of it is
  // refused before anything starts, where every value alone passed the caps above: a value of control characters, each written
  // as an escape of six, can make a few of them that long.
  const line = JSON.stringify(object);
  const bytes = Buffer.byteLength(line);
  if (bytes > MOST_PARAMS_LINE_BYTES) throw new ArgumentError(paramsTooLongWords(bytes));
  if (!chosen) return { args: ['--params', '-'], stdin: line, ...rest };
  const { [flagMember(tool.out!.flag!)]: _folder, ...asked } = object;
  return { args: ['--params', '-'], stdin: line, ...rest, asked: JSON.stringify(asked) };
}

/**
 * The value a kit whose input is params gets for a number or integer parameter: the number the call gave, as a JSON number, where
 * it is finite. Such a kit takes a finite JSON number for each of its numbers, as that number, and holds it to its flag's bounds and
 * words (voiceoverfit 0.2.1's readObject), so a number under a millionth reaches it as that number and never as the text 1e-7,
 * which a kit's reader of a flag's value may refuse, as musicfit 0.2.3 refuses a duck so written. Undefined for any other value,
 * which goes in as the text its flag would get: a text a backend called without the handler gives, and a number that is not
 * finite, which JSON would write as null.
 */
function jsonNumber(param: ParamDefinition, value: unknown): number | undefined {
  return (param.type === 'integer' || param.type === 'number') && typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/**
 * Why a value of a call passes the bound the kit's own reader holds it to, in words that give that bound, or undefined: a text
 * of more bytes of UTF-8 than the kit file's most, as the call gives it, a list whose items joined with commas pass it, a repeat
 * with an item past it, and a list or a repeat of more items than its mostItems, or for a kit whose input is params than
 * MOST_ITEMS. The call is buildCommand's copy, whose lists the caps have held already (tooLongValue), or the arguments a handler
 * took, so counting their bytes reads at most a few MiB.
 */
export function pastBoundWords(tool: ToolDefinition, call: Record<string, unknown>, kit: string): string | undefined {
  const bytes = (value: unknown) => Buffer.byteLength(typeof value === 'string' ? value : String(value), 'utf8');
  const many = (count: number) => count.toLocaleString('en-US');
  for (const [name, param] of Object.entries(tool.params)) {
    const value = Object.hasOwn(call, name) ? call[name] : undefined;
    if (value === undefined || value === null) continue;
    if (takesItems(param)) {
      if (!Array.isArray(value)) continue;
      const most = param.mostItems ?? (tool.stdin !== undefined ? MOST_ITEMS : undefined);
      if (most !== undefined && value.length > most) return `${name}: ${kit} takes at most ${many(most)} items here, and was given ${many(value.length)}.`;
      if (param.most === undefined) continue;
      if (param.type !== 'list') {
        for (const [at, item] of value.entries()) {
          const size = bytes(item);
          if (size > param.most) return `${name}: ${kit} takes at most ${many(param.most)} bytes of each item here, and item ${many(at + 1)} has ${many(size)}.`;
        }
        continue;
      }
      let size = -1;
      for (const item of value) {
        size += bytes(item) + 1;
        if (size > param.most) return `${name}: ${kit} takes at most ${many(param.most)} bytes here, its items joined with commas, and was given more.`;
      }
    } else if (param.most !== undefined && typeof value !== 'boolean') {
      const size = bytes(value);
      if (size > param.most) return `${name}: ${kit} takes at most ${many(param.most)} bytes here, and was given ${many(size)}.`;
      const full = param.mostInFull ? pastInFull(value, param.most) : undefined;
      if (full !== undefined) {
        return `${name}: ${kit} takes at most ${many(param.most)} bytes here, and was given ${many(size)}, and ${many(full)} written in full as a web address, with its scheme and percent-encoding.`;
      }
    } else if (param.mostUnits !== undefined && typeof value !== 'boolean') {
      const units = unitsOf(param, value);
      if (units > param.mostUnits) {
        const counted = param.mostUnitsUnquoted ? ', without the white space and a quote mark at each end' : '';
        return `${name}: ${kit} takes at most ${many(param.mostUnits)} characters here, as UTF-16 counts them${counted}, and was given ${many(units)}.`;
      }
    }
  }
  return undefined;
}

/** The refusal of an address a kit takes for a file by its form (filePattern), which it cannot download. */
function fileNotAddressWords(name: string, text: string, param: ParamDefinition): string {
  return `${name}: the kit takes ${codeSpan(text)} for a file, not for an address, and cannot download one. ${param.description}`;
}

/**
 * The UTF-16 code units a kit counts in a value bounded by mostUnits, as JavaScript counts a text's length: of the text String
 * writes for it, and with mostUnitsUnquoted of the name the kit reads, its white space taken off both ends and then a quote mark
 * at its start and one at its end, as easycaptionkit reads a font's name (`.trim().replace(/^["']|["']$/g, "")`).
 */
export function unitsOf(param: ParamDefinition, value: unknown): number {
  const text = String(value);
  return (param.mostUnitsUnquoted ? text.trim().replace(/^["']|["']$/g, '') : text).length;
}

/**
 * The bytes of an address written in full where they pass `most`, else undefined: the address as launch-film writes it before it
 * holds it to its bound (its bin/launch-film.js normaliseUrl), its white space taken off both ends, https:// put before one that
 * starts with no http:// or https://, and the URL parser's href, each character a web address does not hold as it is
 * percent-encoded, three bytes for each of its bytes. Only an address the call gives as one is counted, a url the schema takes and
 * a url_or_path read as an address (isUrl), and never one whose host makersmcp does not parse (unreadHost), which buildCommand
 * refuses after, nor one launch-film reads as no address, as one whose host is not letters, digits, dots and hyphens with a dot
 * once the parser has written it in ASCII, which it refuses in other words.
 */
export function pastInFull(value: unknown, most: number): number | undefined {
  if (typeof value !== 'string' || !isUrl(value) || unreadHost(value) !== undefined) return undefined;
  let text = value.trim();
  if (!/^https?:\/\//i.test(text)) text = `https://${text}`;
  let full: URL;
  try {
    full = new URL(text);
  } catch {
    return undefined;
  }
  if (!/^[a-z0-9.-]+$/i.test(full.hostname) || !full.hostname.includes('.')) return undefined;
  const size = Buffer.byteLength(full.href, 'utf8');
  return size > most ? size : undefined;
}

/** Whether a call gives a file by one of these parameters, a list of files with one in it too. */
export function givesOneOf(params: readonly string[] | undefined, given: readonly GivenFile[]): boolean {
  return (params ?? []).some(param => given.some(([name]) => name === param));
}

/**
 * Why a tool that runs other kits (`uses`) cannot start, or undefined. makersmcp hands the kit each of them by the script it has
 * (`installed`), so one missing there, not installed, held back by its kit file's paramsSince (resolveKit) or named by no kit file
 * given, would drop out of the call, and the kit would look for one of its own, as launch-film looks on PATH or runs npx for an
 * easybrandkit: the words name that kit, why it cannot run here (`held`, the gate's with its version and the version it needs), and
 * the file that needs none. A call that gives a file by one of the tool's usesUnless runs none of them, as a plan given brand copies
 * that kit, so it starts: a parameter that also takes an address names its file form, as make_launch_stills given a film.json as
 * source makes the pictures from it, while given an address it runs easybrandkit. `inputs` are the files the call gives.
 */
export function usedKitWords(kit: string, tool: ToolDefinition, installed: Map<string, InstalledKit>, given: readonly GivenFile[], held?: (kit: string) => string | undefined): string | undefined {
  if (givesOneOf(tool.usesUnless, given)) return undefined;
  for (const used of new Set(Object.values(tool.uses ?? {}))) {
    if (installed.has(used)) continue;
    const reason = held?.(used);
    const why = reason !== undefined ? `, which cannot run here: ${reason}` : ', which is not one of the kits here';
    const files = (tool.usesUnless ?? []).map(param => (tool.params[param]?.type === 'path' || tool.params[param]?.type === 'paths' ? param : `a file as ${param}`));
    const unless = files.length ? ` Given ${inWords(files, 'or')}, ${kit} runs no ${used}.` : '';
    return `${tool.name} runs ${used}${why}.${unless}`;
  }
  return undefined;
}

/** What a call that gives no out_dir gives for a default folder with a shorter name or path: the parameter a refusal names, and the words (shorterFolder). */
interface Instead {
  param: string;
  give: string;
}

/**
 * What makes the default folder of `tool` one with a shorter name or path, as `shorter` says: an out_dir, which moves it. Under
 * confine, a service's flag, that service may list no out_dir, as a hosted one lists none (tools.ts), so there it is the parameter
 * the folder is named after: an address with a shorter host, or a file with a shorter name, or path for a folder beside that file.
 */
function shorterFolder(tool: ToolDefinition, values: Record<string, unknown>, shorter: TooLong['shorter'], confine: boolean): Instead {
  const template = tool.out!.name;
  const param = confine ? folderParam(template, tool, values) : 'out_dir';
  if (param === 'out_dir') return { param, give: `give out_dir a folder with a shorter ${shorter}` };
  if (isUrl(String(values[param]))) return { param, give: 'give an address with a shorter host' };
  return { param, give: `give a file with a shorter ${template.includes(`{dir:${param}}`) ? shorter : 'name'}` };
}

/**
 * The refusal of a call whose folder to save in, as makersmcp hands it to the kit, a whole path, passes the bytes the kit takes in
 * it (OutDefinition.most): out_dir given, or the default folder in baseDir, with what makes it a shorter one (shorterFolder).
 */
function outPastWords(kit: string, tool: ToolDefinition, most: number, size: number, instead?: Instead, upTo = false): string {
  const many = (count: number) => count.toLocaleString('en-US');
  const takes = `${kit} takes at most ${many(most)} bytes in the path of the folder it saves in`;
  return instead === undefined
    ? `out_dir: ${takes}, and was given one of ${many(size)} as a whole path.`
    : `${instead.param}: ${takes}, and the folder ${tool.name} saves in here has ${upTo ? 'up to ' : ''}${many(size)} as a whole path: ${instead.give}.`;
}

/**
 * The refusal of a call whose folder to save in has a name longer than a disk takes, or than its own does, or a whole path longer
 * than the system takes (nameTooLong and pastDisk): out_dir given, or the default folder, like launch-film-<host> for a host of 244
 * letters or musicfit-<name> for a track with a long one, with what makes it a shorter one (shorterFolder).
 */
function outTooLongWords(tool: ToolDefinition, { why, shorter }: TooLong, instead?: Instead): string {
  return instead === undefined
    ? `out_dir: the folder given ${why}. Give a folder with a shorter ${shorter}.`
    : `${instead.param}: the folder ${tool.name} saves in here ${why}: ${instead.give}.`;
}

/** The last number the next free name of a folder ends in (out.free): name, then name-2 to name-99. */
export const MOST_FREE = 99;

/**
 * The first of a folder's name and name-2 to name-99 (MOST_FREE) that a run may make its own (out.free): one where nothing is, or
 * a folder that is empty but for what a system leaves in one it shows (SYSTEM_FILES), that no run is about to fill (`taken`).
 * A file, a link, wherever it leads, and a folder with anything else in it stay as they are. A name the system says something else
 * of, as one too long for its disk, is taken as free, and the checks after this say what the system says. Undefined where none is.
 */
function freeFolder(own: string, taken?: (folder: string) => boolean): string | undefined {
  for (let number = 1; number <= MOST_FREE; number += 1) {
    const folder = number === 1 ? own : `${own}-${number}`;
    if (!holdsNothing(folder) || taken?.(folder)) continue;
    return folder;
  }
  return undefined;
}

/** Whether nothing is at a path, or an empty folder that is no link (freeFolder). */
function holdsNothing(folder: string): boolean {
  let stats: Stats;
  try {
    stats = lstatSync(folder);
  } catch {
    return true;
  }
  if (!stats.isDirectory()) return false;
  try {
    return readdirSync(folder, { withFileTypes: true }).every(entry => SYSTEM_FILES.has(entry.name) && entry.isFile());
  } catch {
    return false;
  }
}

/**
 * The refusal of a call that gives no out_dir where the folder makersmcp picks for the kit is a link. A project or an archive from
 * someone else can bring a link by that name, as check/ beside the film it holds, and the run would write, and replace files of the
 * same names, wherever the link leads, in a folder nobody named. The kit cannot tell, as makersmcp hands it the folder as one given.
 * An out_dir is the person's own choice, and what the kit says of a link there holds, and a link on the way to the folder is one the
 * call or the folder files go to is given by. Under confine a link that leads out of baseDir is refused as any path outside it is
 * (held), and for a service one that leads inside is taken.
 */
function outLinkWords(tool: ToolDefinition, folder: string, baseDir: string): string {
  return `out_dir: the folder ${tool.name} saves in here, ${shownGivenPath(folder, baseDir)}, is a link: give out_dir another folder, or the one the link leads to if the user means that one.`;
}

/** The refusal of a call whose values, as one line of JSON, pass what makersmcp hands a kit (MOST_PARAMS_LINE_BYTES). */
export function paramsTooLongWords(bytes: number): string {
  const mib = (n: number) => Math.ceil(n / (1024 * 1024));
  return `The call's values make ${mib(bytes)} MiB as the kit's parameters, more than the ${mib(MOST_PARAMS_LINE_BYTES)} MiB makersmcp hands a kit: give a long text as a file.`;
}

/** The name of the installed kit whose tool `tool` is, or the kit in words where none is. */
function kitOf(tool: ToolDefinition, installed: Map<string, InstalledKit>): string {
  for (const kit of installed.values()) {
    if (kit.definition.tools.some(entry => entry.name === tool.name)) return kit.definition.kit;
  }
  return 'the kit';
}

/**
 * Whether the path `file` ends in `ending`, a dot and then letters A to Z or digits 0 to 9
 * (ParamDefinition.fileEnding), in any letter case, as the kit tests the path it is given: by a regular
 * expression with the i flag, which for such an ending folds the letters A to Z alone.
 */
function endsIn(file: string, ending: string): boolean {
  return new RegExp(`\\${ending}$`, 'i').test(file);
}

/**
 * Refuses a text a text_or_path parameter `name` takes as it is when something at `named`, the
 * text's name in baseDir, where kits run, is what its kit `kit` reads there in place of the text
 * (ParamDefinition.readsFirst): a regular file for "file", anything the system finds for
 * "anything", its links followed as the kit follows them. A text given as a file is told to start
 * with ./, which the pattern takes as no text; where the kit takes a file there only by a name with
 * one ending (ParamDefinition.fileEnding), which no text the pattern takes has, ./ would not help,
 * so the refusal says to rename the entry or write the text another way, and for a regular file, to
 * give it a name with that ending. The refusal says what is there as lstat finds it, so a link is
 * told as a link. Nothing there, a link that leads nowhere, and a name the system cannot look at
 * start, as the kit takes the text then.
 */
function refuseNamedText(name: string, param: ParamDefinition, kit: string, text: string, named: string, baseDir: string): void {
  let stats: Stats | undefined;
  try {
    stats = statSync(named, { throwIfNoEntry: false });
  } catch {
    return;
  }
  if (stats === undefined || (param.readsFirst === 'file' && !stats.isFile())) return;
  const kind = isLink(named) ? 'a link'
    : stats.isDirectory() ? 'a folder'
      : stats.isFile() ? 'a file'
        : stats.isFIFO() ? 'a fifo'
          : stats.isSocket() ? 'a socket'
            : 'a device';
  const shown = shownGiven(text);
  const read = `${name}: ${kit} reads ${kind} named ${shown} in ${baseDir}, the folder kits run in, in place of the text ${shown}`;
  if (param.fileEnding === undefined) throw new ArgumentError(`${read}: give ${shownGiven(`./${text}`)} to use it, or rename it to use the text.`);
  const file = stats.isFile() ? ` To use the file, give it a name that ends in ${param.fileEnding}, as ${kit} takes a file here by no other name.` : '';
  throw new ArgumentError(`${read}: rename it, or write the text another way, to use the text.${file}`);
}

/**
 * The most makersmcp reads of a file to find the names in it where the kit file gives no readsMost, and of a kit's marker where
 * its kind gives no markerMost. launch-film's film.json gives readsMost, the 1 MiB launch-film itself reads of one, and its brand
 * marker markerMost, the 16 MiB launch-film reads of a brand.json.
 */
const MAX_NAMING_BYTES = 1024 * 1024;

/**
 * The most bytes of UTF-8 a path that a file a parameter's reads looks in names may take, 4096, the most a path takes on Linux
 * (PATH_MAX): no kit opens a longer one, so namedIn leaves it out, counted as the kit opens it, from the file's folder and with
 * its .. read, so a long name that leads to a short path still counts. A cues file of 16 MiB whose video.file was one long name
 * took a call 0.83 seconds and 269 MB, as the name went on through the checks of a named file, where it now goes no further.
 */
const MOST_PATH_BYTES = 4096;

/**
 * What a refusal says after the path of a JSON file a parameter's `reads` looks in, where the kit file
 * gives no readsMost, that is larger than MAX_NAMING_BYTES: makersmcp does not read it, so it could not
 * check the files it names before the job starts, for one that reads on past its size (PAST_SIZE) or
 * one a running job writes. One larger than a kit file's readsMost, like a film.json past launch-film's
 * own 1 MiB, is refused in words that say the kit takes none so large either (buildCommand).
 */
export const TOO_LARGE_TO_NAME = 'is larger than 1 MB, too large for makersmcp to read for the files it names.';

/** A JSON file a parameter's `reads` looks in that is larger than its readsMost, or MAX_NAMING_BYTES (namedIn). */
class TooLargeError extends Error {}

/** A JSON file a parameter's `reads` looks in that the system does not let makersmcp read under confine (namedIn). */
class UnreadError extends Error {}

/**
 * What a refusal says after the path of a file a call gives, one a file it gives names, or the
 * marker of a folder it gives, that gives more bytes than the size the system gives for it, as
 * /proc/self/pagemap says 0 and reads on for gigabytes: a kit that reads such a file whole may
 * never end.
 */
export const PAST_SIZE = 'reads on past the size the system gives for it, as files under /proc do: give a file saved on a disk instead.';

/** A file makersmcp read that gave more bytes than the size the system gave for it (readBounded, sameBytes). */
class PastSizeError extends Error {
  constructor(readonly file: string) {
    super(`${file} reads on past its size`);
  }
}

/**
 * What a refusal says after the path of a file a call gives, one a file it gives names, or the
 * marker of a folder it gives, that is there and, its links followed, is a device, a fifo or a
 * socket: a kit would read /dev/zero without end, and wait for good on a fifo no one writes to.
 */
export const NOT_ON_DISK = 'is a device, a fifo or a socket, not a file saved on a disk: give a file saved on a disk instead.';

/** A regular file opened to read, with the size the system gives for it. */
interface Opened {
  fd: number;
  size: number;
}

/**
 * `file` opened to read when it is a regular file, its links followed, or undefined when it is
 * not. It is looked at with stat first, or `stats` tells what a stat of it gave a moment before,
 * so a device, a fifo or a socket is never opened, and it is opened without waiting, so a fifo put
 * in its place in the meantime cannot hold the server either.
 */
function openRegular(file: string, stats: Stats = statSync(file)): Opened | undefined {
  if (!stats.isFile()) return undefined;
  const fd = openSync(file, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  let size: number | undefined;
  try {
    const stat = fstatSync(fd);
    if (stat.isFile()) size = stat.size;
  } finally {
    if (size === undefined) closeSync(fd);
  }
  return size === undefined ? undefined : { fd, size };
}

/** Reads up to `length` bytes of `fd` from `position` into the start of `buffer`, until the file gives no more, and says how many it gave. */
function readAt(fd: number, buffer: Buffer, length: number, position: number): number {
  let got = 0;
  for (let read = -1; read !== 0 && got < length; got += read) read = readSync(fd, buffer, got, length - got, position + got);
  return got;
}

/**
 * Whether a file opened to read gives more bytes than the size the system gives for it, as files
 * under /proc do: one read at that size returns some, and the size is still the same after it. It
 * asks for eight bytes, as /proc/self/pagemap reads only whole entries of eight.
 */
function readsOn(opened: Opened): boolean {
  return readSync(opened.fd, Buffer.alloc(8), 0, 8, opened.size) > 0 && !resized(opened);
}

/**
 * Whether the size the system gives for a file opened to read is no longer the one it gave when it
 * was opened: another program is still writing the file, which grew between that look and a read
 * that returned bytes past it. Such a file is taken as it was at that look, as one that does not
 * grow during it is, and never as one under /proc, whose size stays as it is.
 */
function resized(opened: Opened): boolean {
  return fstatSync(opened.fd).size !== opened.size;
}

/**
 * Whether `file` is a regular file that reads on past its size (readsOn), with `stats` as
 * openRegular takes them. One that cannot be opened or read there stays as it was.
 */
function readsPastSize(file: string, stats?: Stats): boolean {
  let opened: Opened | undefined;
  try {
    opened = openRegular(file, stats);
    return opened !== undefined && readsOn(opened);
  } catch {
    return false;
  } finally {
    if (opened !== undefined) closeSync(opened.fd);
  }
}

/**
 * Refuses a call that gives the kit, by the parameter `name`, a path that is there and, its links
 * followed, is a device, a fifo or a socket (NOT_ON_DISK), or a regular file that reads on past its
 * size (PAST_SIZE). The path is looked at with stat and only a regular file is opened, so a fifo
 * never holds the server. A folder, and a path that is not there or cannot be looked at, stay as
 * they were: the kit says what it makes of them. It gives what stat gave, undefined for a path
 * that is not there or cannot be looked at, so the files the kit reads beside one are found
 * without a second look (besideFiles). A path that is not there is told by stat's answer, not by
 * an error, as an error costs more and a film.json may name many thousands.
 */
function refuseNotOnDisk(name: string, file: string, baseDir: string): Stats | undefined {
  let stats: Stats | undefined;
  try {
    stats = statSync(file, { throwIfNoEntry: false });
  } catch {
    return undefined;
  }
  if (stats === undefined) return undefined;
  if (!stats.isFile() && !stats.isDirectory()) throw new ArgumentError(`${name}: ${shownGivenPath(file, baseDir)} ${NOT_ON_DISK}`);
  if (readsPastSize(file, stats)) throw new ArgumentError(`${name}: ${shownGivenPath(file, baseDir)} ${PAST_SIZE}`);
  return stats;
}

/**
 * The bytes of a regular file of at most `most` bytes (openRegular): null when it is no regular
 * file, undefined when it holds more. It reads at most the size the system gives for the file and
 * eight bytes more, so a file that says it holds less than it gives, as files under /proc do, is
 * never read whole, and throws PastSizeError when more come while that size stays the same. A file
 * another program is still writing, whose size grew meanwhile (resized), gives the bytes it held
 * at that size.
 */
function readBounded(file: string, most: number): Buffer | null | undefined {
  const opened = openRegular(file);
  if (opened === undefined) return null;
  try {
    if (opened.size > most) return undefined;
    const buffer = Buffer.alloc(opened.size + 8);
    const length = readAt(opened.fd, buffer, buffer.length, 0);
    if (length > opened.size && !resized(opened)) throw new PastSizeError(file);
    return buffer.subarray(0, Math.min(length, opened.size));
  } finally {
    closeSync(opened.fd);
  }
}

/**
 * The files a JSON file names at the places of a parameter's `reads`, like the image of each of a
 * film.json's clips at clips.image, each read from the file's folder the way launch-film reads them,
 * as plainPath folds it, and through lists or as one value as the parameter's readsOne says
 * (stringsAt, which reads the file in one pass without building it, after a UTF-8 byte order mark
 * where readsBom says the kit takes one off). Nothing when it is no regular file or is no JSON, which the
 * kit says itself (readBounded); TooLargeError when it is larger than the parameter's readsMost, or
 * MAX_NAMING_BYTES, as the files it names would go unchecked, and PastSizeError when it gives more
 * bytes than its size. One that cannot be read otherwise is left to the kit too, but for UnreadError
 * under `confined`, as the kit may run as a user who can read it, and the files it names would go
 * unchecked. A path longer than MOST_PATH_BYTES is left out, as no kit opens it. Each comes
 * with its place, for the files the kit reads next to it (besideFiles).
 */
function namedIn(file: string, param: ParamDefinition, confined = false): Array<[string, string]> {
  const places = param.reads ?? [];
  let bytes: Buffer | null | undefined;
  try {
    bytes = readBounded(file, param.readsMost ?? MAX_NAMING_BYTES);
  } catch (error) {
    if (error instanceof PastSizeError) throw error;
    // Gone since it was looked at, it names nothing.
    if (confined && !['ENOENT', 'ENOTDIR'].includes(codeOf(error))) throw new UnreadError(file);
    return [];
  }
  if (bytes === undefined) throw new TooLargeError(file);
  if (bytes === null) return [];
  const strings = stringsAt(bytes, places, param.readsOne === true, param.readsBom === true);
  if (strings === undefined) return [];
  const dir = path.dirname(file);
  const byName = new Set(param.readsName ?? []);
  const trimmed = new Set(param.readsNameTrimmed ?? []);
  return places.flatMap((place, i) => strings[i].flatMap((value): Array<[string, string]> => {
    let named: string;
    if (byName.has(place)) {
      // The kit takes such a value by its base name next to the file, trimmed first where it trims it, as voiceoverfit joins
      // path.basename of a steps.json's video.file to the steps.json's folder: . or .. there is a folder, which it never takes.
      const name = path.basename(trimmed.has(place) ? value.trim() : value);
      if (name === '' || name === '.' || name === '..') return [];
      named = path.join(dir, name);
    } else {
      named = path.resolve(dir, plainPath(value));
    }
    return Buffer.byteLength(named) > MOST_PATH_BYTES ? [] : [[place, named]];
  }));
}

/**
 * The files the kit reads next to `file` by a parameter's `beside` (BesideFile), each a path in the
 * folder `file` is in: those for `place` of the parameter's `reads`, or with no place, those for the
 * file given, each with whether it is to be looked at as a file on a disk (refuseNotOnDisk), which one
 * the kit reads only as a regular file, passing over anything else, is not (BesideFile.regularOnly),
 * and `above` for one a folder up.
 * Only a regular file has them, so a folder given, or a file named that is not there, has none, but for a
 * folder given with the name of an entry's `folder`, as the kit reads that entry for the files in it too:
 * `stats` is what stat gave for `file` (refuseNotOnDisk), undefined when it is not there.
 * Undefined when an `end` runs V8's stack out on the file's name, as makersmcp then cannot tell which
 * file the kit reads next to it, which the caller refuses.
 */
function besideFiles(file: string, stats: Stats | undefined, beside: BesideFile[] | undefined, place?: string): Array<{ file: string; onDisk: boolean; above?: boolean }> | undefined {
  const entries = (beside ?? []).filter(entry => entry.of === place);
  const isFile = stats?.isFile() === true;
  if (!entries.length || (!isFile && !stats?.isDirectory())) return [];
  const folder = isFile ? path.dirname(file) : file;
  const own = path.basename(file);
  const files: Array<{ file: string; onDisk: boolean; above?: boolean }> = [];
  for (const entry of entries) {
    if (entry.folder !== undefined) {
      // A name one folder up, which the kit reads only next to a folder of this name (BesideFile.folder).
      if (path.basename(folder) === entry.folder) files.push({ file: path.join(folder, entry.name), onDisk: entry.regularOnly !== true, above: true });
      continue;
    }
    if (!isFile) continue;
    const start = entry.end === undefined ? '' : endTakenOff(entry.end, own, entry.endOnly === true);
    if (start === undefined) return undefined;
    // A file the kit reads only next to one whose name the end matches (endOnly), and this one's does not.
    if (start === null) continue;
    files.push({ file: childOf(folder, `${start}${entry.name}`), onDisk: entry.regularOnly !== true });
  }
  return files;
}

/**
 * `name` with what `end`, a pattern of the kit's definition, matches at its end taken off, or undefined when it runs V8's stack
 * out. With `only`, null when `end` does not match there, as such a kit then reads no file next to it (BesideFile.endOnly).
 */
function endTakenOff(end: string, name: string, only = false): string | null | undefined {
  try {
    const pattern = nameEnd(end);
    if (only && !pattern.test(name)) return null;
    return name.replace(pattern, '');
  } catch (error) {
    if (error instanceof RangeError) return undefined;
    throw error;
  }
}

/**
 * Refuses a call that gives the kit one of the files a run writes in its folder (out.runFiles),
 * like a steps file saved as the demo's own steps.json: the kit would write over it once the
 * run ends well. A file is told by its identity on the disk, so
 * the same file by another path, in other letters on a disk that ignores case or through a
 * link, counts. Under confine buildCommand holds each of those files first (held), so one
 * through a link outside baseDir is refused before it is looked at here.
 */
function refuseRunFiles(tool: ToolDefinition, folder: string, given: readonly GivenFile[], baseDir: string): void {
  for (const name of tool.out?.runFiles ?? []) {
    const own = identity(path.join(folder, name));
    if (own === undefined) continue;
    for (const [param, place, file] of given) {
      if (identity(file) !== own) continue;
      throw new ArgumentError(`${placeWords(param, place)}: ${shownGivenPath(file, baseDir)} is the ${name} of ${shownGivenPath(folder, baseDir)}, where ${tool.name} saves, and a run there writes over that file. Give it another name or folder, or give another out_dir.`);
    }
  }
}

/**
 * What the refusal of a path there is nothing at says after its first sentence when the value has
 * white space at its start or end that a path keeps, as a name may end in one, and is a path or a
 * text the parameter takes without it, which the refusal would otherwise read as no file there.
 */
export const NOTHING_AT_PADDED = 'The value has white space or an invisible character at its start or end, which makersmcp keeps in a path, as a name may end in one: give the value without it.';

/** What the refusal of an address given with white space at its start or end, one the argument takes without it, says after its reason. */
export const ADDRESS_PADDED = 'The value has white space or an invisible character at its start or end, which no address has: give the address without it.';

/**
 * The sentence the refusal of a value that leads to nothing adds when the value has white space at
 * its start or end, as JavaScript's trim takes it off, and is one the parameter takes without it:
 * ADDRESS_PADDED for a link it takes for a site, and NOTHING_AT_PADDED for a text it takes as it is
 * or a path to a file or a folder that is there, looked for only inside baseDir under confine, and
 * for a parameter that tells a file by its name (filePattern) one whose path it matches, as
 * buildCommand refuses any other there for an address. Undefined for a value of white space alone.
 * Without the white space, a text on which the pattern runs V8's stack out counts as none the
 * parameter takes, as makersmcp cannot tell, and is looked for as a path, as any such text is;
 * one on which the filePattern runs it out refuses the call, as buildCommand refuses it (matcher).
 */
function paddedValue(name: string, param: ParamDefinition, text: string, context: CommandContext, asFile: ((text: string) => boolean) | undefined): string | undefined {
  const trimmed = text.trim();
  if (trimmed === text || trimmed === '') return undefined;
  if (param.type === 'text_or_path' ? takesText(param, trimmed) === true : !readsAsPath(name, param, trimmed)) {
    if (asFile?.(trimmed)) return undefined;
    return param.type === 'url_or_path' ? ADDRESS_PADDED : NOTHING_AT_PADDED;
  }
  const full = resolvedPath(context.baseDir, trimmed);
  const there = (!context.confine || isInside(context.baseDir, full) === true) && existsSync(full) && (!asFile || asFile(full));
  return there ? NOTHING_AT_PADDED : undefined;
}

/** The refusal of a value read as a path that leads to nothing, at `at`, the path as shownGivenPath writes it, with the value as shownGiven does. */
function nothingAt(name: string, param: ParamDefinition, at: string, text: string, padded: string | undefined): string {
  const then = padded ? ` ${padded}` : '';
  if (param.type === 'url_or_path') {
    return `${name}: there is nothing at ${at}.${then} A website's address starts with https://, like https://linear.app.`;
  }
  if (param.type === 'text_or_path') {
    return `${name}: there is nothing at ${at}, and "${shownGiven(text)}" is not text the kit takes.${then} ${param.description}`;
  }
  return padded ? `${name}: there is nothing at ${at}.${then}` : `${name}: there is nothing at ${at}`;
}

/**
 * Refuses a call that would have the kit lose a file in a folder of `folder` that it
 * makes again (out.replaces). Given a kit's folder in `from`, launch-film copies it as plain
 * files, every link followed, and the copy takes the folder's place once the run ends well.
 * Since 0.4.1 it refuses a kit or this folder with a link that leads out of it before it copies
 * anything, so what is said of such a link below asks no more of a call than the kit does.
 * Given the folder itself by its path, only what that copy leaves out goes (leftOut). Given
 * another, it must be neither that folder under another name, nor in it, nor around it,
 * and the folder then must hold nothing but a kit's own files and files the copy brings
 * back, which makersmcp compares byte for byte up to MOST_COMPARED_BYTES in one call, no
 * folder that two paths it looks through lead to, as each is looked through once
 * (notOwn), while a link the copy holds too, to the same path outside the folder, comes back
 * and is not looked through (sameEntry), and no file the call names, nor the marker of the kit
 * given, which the kit reads. Each file of the copy it finds equal to a file that is no link
 * and goes with the folder goes into `comesBack`, by the path it read it by (Copy.comesBack),
 * for the running jobs to be held against: the copy reads it only after the kit starts.
 * The same goes when it deletes the folder to make its own, on every call or for the
 * addresses in `addresses`; an address on which their pattern runs V8's stack out refuses the
 * call under the parameter that gives it (matcher).
 * For any other address the kit makes the folder again in such a copy, keeping what is not
 * a kit's, so only what the copy leaves out but for a kit's own file, a folder makersmcp
 * cannot read or one that holds more folders (MOST_FOLDERS) or deeper ones (MOST_DEPTH)
 * than it looks through, or a marker read for its version or lists that reads on past its
 * size stops it, and for a kind with `names` also a file with a name it writes in any
 * letter case or with a character that does not show, a link, a file, another disk or a
 * folder named otherwise where it keeps a folder of its own files, a marker makersmcp
 * cannot read, or a file or a link to one or to nothing in the folder's place; a name on
 * which `names` runs V8's stack out refuses the call under out_dir (namedLikeOwn).
 * Under confine, `held` holds to baseDir, as buildCommand holds a file the kit reads and the
 * folder it saves in, the folder the kit replaces, the folder copied, the marker it reads and
 * each link it would follow in them, before it stats, opens or lists through any of them, so a
 * folder it looks through that is no link lies inside: one outside, or through a link makersmcp
 * cannot follow, refuses the call in the words of such a path, under out_dir in the folder the
 * kit replaces and under the parameter that gives the folder copied elsewhere, or under out_dir
 * where the call gives no such folder, as from a website, so no answer depends on what a path
 * outside holds. The look in which a link of the folder copied is walked to where the system
 * leads it (Copy.places) holds each link it meets in baseDir so too, before it stats it
 * (LinkHold): one the system leads outside is refused in the words of a path outside, whatever
 * is there, and one whose target is not UTF-8 in the words of a link makersmcp cannot follow,
 * wherever it leads.
 */
function refuseReplacing(
  tool: ToolDefinition, folder: string, values: Record<string, unknown>, files: string[], baseDir: string,
  held: ((name: string, file: string, links?: boolean) => void) | undefined, base: () => string, comesBack: string[],
): void {
  const shown = (file: string) => shownGivenPath(file, baseDir);
  // A path in `folder`, which the call gave or made from what it gave: that folder as shown writes
  // it, and the names in it, the kit's own or found on the disk, as they are. A path in `copied`,
  // the folder the call gives to copy, is written whole as shown writes it, wherever that folder
  // lies, as it may lie in `folder` under a name the call gave.
  const writtenUnder = (copied?: string) => (file: string) => {
    const inCopied = copied !== undefined && (file === copied || file.startsWith(startBelow(copied)));
    return !inCopied && file.startsWith(startBelow(folder)) ? `${shown(folder)}${file.slice(folder.length)}` : shown(file);
  };
  const under = writtenUnder();
  // A file read there that gives more bytes than its size (readBounded), the marker of the folder the kit makes again or a
  // file of the one it copies, refuses the call, under out_dir or the parameter that gives the folder copied.
  const reading = (dir: string, from: string | undefined, look: () => string | undefined, written = under): string | undefined => {
    try {
      return look();
    } catch (error) {
      if (!(error instanceof PastSizeError)) throw error;
      throw new ArgumentError(`${from === undefined || error.file.startsWith(`${dir}${path.sep}`) ? 'out_dir' : from}: ${written(error.file)} ${PAST_SIZE}`);
    }
  };
  // The bytes compared with a folder the kit copies, counted once for the whole call.
  const compared = { bytes: 0 };
  // Under confine, baseDir as given and by its real path (baseForms), asked for once in the call, where the copy's look first asks.
  let forms: string[] | undefined;
  const ownForms = () => (forms ??= baseForms(baseDir, base()));
  for (const [name, kind] of Object.entries(tool.out?.replaces ?? {})) {
    const dir = path.join(folder, name);
    const given = kind.from === undefined ? undefined : values[kind.from];
    // The parameter that gives the folder copied, where the call gives one.
    const source = typeof given === 'string' ? kind.from : undefined;
    held?.('out_dir', dir);
    // A path in the folder the kit replaces is held under out_dir, and one in the folder copied or elsewhere under the
    // parameter that gives that folder; where the call gives none, as from a website, every such path is out_dir's.
    const param = (file: string) => (source === undefined || file === dir || file.startsWith(`${dir}${path.sep}`) ? 'out_dir' : source);
    // An entry or a marker the check would follow, in a folder held already, held when lstat finds a link there, each once.
    const asked = new Set<string>();
    const hold: Hold = held === undefined ? () => {} : file => {
      if (asked.has(file)) return;
      asked.add(file);
      held(param(file), file, true);
    };
    // A link the copy's look meets in baseDir, which its stat would follow, is held first; a folder above baseDir as given or by its
    // real path, as a link the host gives it through, is one of baseDir's own. Any other link outside baseDir is met only
    // where the look walks a path as the system does (Places.followed, for sameEntry), whose hold has read that link with lstat
    // and readlink: the look reads it so too and never stats it, so no stat of the look follows a link outside baseDir. A raw path
    // is held by its bytes read as UTF-8, which they are here, as the hold refuses a link whose target is not UTF-8 before the
    // look reads that target.
    if (held !== undefined) {
      hold.look = {
        link: (file, raw) => {
          const form = (folder: string) => (raw ? rawName(folder) : folder);
          if (ownForms().some(folder => liesIn(form(folder), file))) {
            hold(raw ? Buffer.from(file, 'latin1').toString('utf8') : file);
            return true;
          }
          return ownForms().some(folder => liesIn(file, form(folder)));
        },
      };
    }
    let how: string;
    let why: string | undefined;
    let then = 'Give another out_dir, or move those files first.';
    if (typeof given === 'string' && usedInPlace(given, dir)) {
      // The folder itself by its path: the kit copies it as it copies any kit, and the copy takes its place.
      how = `replaces the ${name} folder in ${shown(folder)} with a copy of it`;
      why = leftOut(dir, under, hold);
    } else if (typeof given === 'string') {
      // The folder the kit copies: the one given, or the folder of the file given.
      const copied = isFolder(given) ? given : path.dirname(given);
      const written = writtenUnder(copied);
      held?.(kind.from!, copied);
      how = `replaces the ${name} folder in ${shown(folder)} with a copy of ${shown(copied)}, deleting what is there`;
      const deleted = foldersDeleted(dir, written);
      const from = identity(copied);
      if (typeof deleted === 'string') {
        why = deleted;
      } else if (from !== undefined && from === identity(dir, false) && deleted.has(from)) {
        // Given by another path, it is told as that folder by the path makersmcp checks it by.
        why = `${shown(copied)} is that same folder under another name`;
        then = `Give ${kind.from} as ${written(dir)}${isFolder(given) ? '' : `${path.sep}${shownGiven(path.basename(given))}`} to use it where it is.`;
      } else if (from !== undefined && deleted.has(from)) {
        why = `${shown(copied)} is inside it`;
      } else if (within(dir, copied)) {
        why = `${written(dir)} is inside ${shown(copied)}, and a folder cannot be copied into itself`;
        then = `Give an out_dir outside ${shown(copied)}.`;
      } else {
        // Given a folder, the kit reads its marker, which may lead into this folder: launch-film reads it from its
        // copy, but a kit that deletes this folder before it copies would find it gone.
        const read = isFolder(given) ? [path.join(given, kind.marker)] : [];
        why = namedInside(dir, [...files, ...read], deleted, baseDir) ?? reading(dir, source, () => notAKitsOwn(dir, kind, written, hold, { folder: copied, deleted, compared, places: new Places(false, hold.look), hold, comesBack }), written);
      }
    } else if (kind.addresses && !addressesOf(tool, values).some(([key, address]) => matcher(key, kind.addresses!.pattern)(address))) {
      how = `makes the ${name} folder in ${shown(folder)} again, which replaces a kit's own files there and any file named like one in any letter case`;
      why = reading(dir, source, () => (kind.names === undefined ? copyLeavesOut(dir, kind, under, hold) : namedLikeOwn(dir, kind, under, hold)));
    } else {
      how = `replaces the ${name} folder in ${shown(folder)} with its own${kind.addresses ? ` for ${kind.addresses.about}` : ''}, deleting what is there`;
      const deleted = foldersDeleted(dir, under);
      why = typeof deleted === 'string' ? deleted : namedInside(dir, files, deleted, baseDir) ?? reading(dir, source, () => notAKitsOwn(dir, kind, under, hold));
    }
    if (why) throw new ArgumentError(`${tool.name} ${how}, and ${why}. ${then}`);
  }
}

/**
 * The addresses a call gives, each with the parameter that gives it, as given and as a URL
 * parser writes them, the way a kit reads them: with its host in lower case and / for \. One
 * whose host unreadHost refuses is given only as given, never parsed.
 */
export function addressesOf(tool: ToolDefinition, values: Record<string, unknown>): Array<[string, string]> {
  return Object.entries(tool.params)
    .filter(([, param]) => param.type === 'url' || param.type === 'url_or_path')
    .map(([key]): [string, unknown] => [key, values[key]])
    .filter((entry): entry is [string, string] => typeof entry[1] === 'string' && isUrl(entry[1]))
    .flatMap(([key, value]): Array<[string, string]> => {
      if (unreadHost(value) !== undefined) return [[key, value]];
      try {
        return [[key, value], [key, new URL(value).href]];
      } catch {
        return [[key, value]];
      }
    });
}

function isFolder(file: string): boolean {
  try {
    return statSync(file).isDirectory();
  } catch {
    return false;
  }
}

/**
 * A file or folder itself, as the system knows it: its disk and its number there. Every
 * path to one folder gives the same, in another letter case on a disk that ignores case,
 * through a link or through a mount, where the paths themselves differ. With `follow`
 * false, a link is itself and not what it leads to.
 */
function identity(file: PathLike, follow = true): string | undefined {
  try {
    const stats = follow ? statSync(file, { bigint: true }) : lstatSync(file, { bigint: true });
    return `${stats.dev}:${stats.ino}`;
  } catch {
    return undefined;
  }
}

/**
 * A folder by its real path, each link on its way followed (realPath), with the names still to be made after it: a link that leads
 * nowhere stays, as nothing is there to go on from. Where that is not the folder the system finds by `dir` itself (identity), as a
 * link in /proc to another process's folder can lead elsewhere than its text says, it is `dir` as it is. Every name on the way that is
 * no link stays as `dir` gives it, where the system's own realpath gives, on Windows, the disk behind a drive's letter, the long form
 * of a short name and the letters a name was made with.
 */
export function folderPath(dir: string): string {
  const there = nearestThere(dir);
  const real = realPath(there);
  return identity(real) === identity(there) ? path.join(real, relativePath(there, dir)) : dir;
}

/** A path and each folder above it, up to the root. */
function ancestors(file: string): string[] {
  const found = [file];
  for (let at = file, up = path.dirname(at); up !== at; at = up, up = path.dirname(at)) found.push(up);
  return found;
}

/**
 * Whether `file` or a folder above it is the one `target` names, by identity with `follow` as
 * identity takes it. A call may give a path of many thousands of names, so they are looked at from
 * the root down to the first that is not there, as nothing below it is: the calls on the file
 * system grow with the depth of the folders that are there, not with the length of the path. With
 * `follow` false, a link that leads nowhere is there itself.
 */
function leadsThrough(file: string, target: string, follow = true): boolean {
  const above = ancestors(file);
  for (let at = above.length - 1; at >= 0; at -= 1) {
    const id = identity(above[at]!, follow);
    if (id === undefined) return false;
    if (id === target) return true;
  }
  return false;
}

/**
 * Whether `file` is inside `folder` by identity: a folder above it, as its path gives them
 * with each link followed, as a copy that follows every link reaches it (leadsThrough), or
 * with its links resolved as placeOf finds them, is that folder.
 */
export function within(file: string, folder: string): boolean {
  const target = identity(folder);
  if (target === undefined) return false;
  const above = path.dirname(file);
  return leadsThrough(above, target) || placeOf(above).there.includes(target);
}

/**
 * Where a path leads, as the system tells one place from another: the folders on its way with its
 * links resolved (realPath) that are there, from the root down, each by identity, and the names
 * below the deepest of them as folded() writes them, as a disk that ignores letter case may take a
 * name written otherwise for that one. Every path to one place gives the same, through a link, a
 * mount or in other letters, as far as its folders are there and realPath walks it, or where that
 * walk stops at a link whose target is not UTF-8, as far as the system finds them (Places.through).
 * It takes a path that path.resolve or path.join gave. A place ends only where the system says a
 * path is not there or cannot be followed (endsAPlace): any other error of a look is thrown on.
 */
export interface Place {
  there: string[];
  below: string[];
}

export function placeOf(file: string): Place {
  const { real, stop } = walkDown(file);
  return (stop?.why === NOT_UTF8 ? new Places().through(stop.above, stop.names, stop.found) : undefined) ?? placeAlong(real);
}

/**
 * Whether `code`, the error of a look at a path (lstat or stat), says the path is not there as the system finds
 * it or cannot be followed, so that a place ends there (placeAlong, Met.look): a name that is not there or lies
 * past a file, more links than the system follows or a loop, a name or a path longer than it takes, a folder on
 * the way it may not search or a link it may not follow (EACCES, EPERM, and EINVAL, as Windows says of a reparse
 * point it cannot read), and a NUL, which no path holds (ERR_INVALID_ARG_VALUE, Node's own). Any other error, like
 * ENOMEM or EIO, says nothing of where the path leads: a place that ended there would leave out folders that are
 * on its way, so the look throws it on.
 */
function endsAPlace(code: string): boolean {
  return PLACE_ENDS.has(code);
}

const PLACE_ENDS = new Set(['ENOENT', 'ENOTDIR', 'ELOOP', 'ENAMETOOLONG', 'EACCES', 'EPERM', 'EINVAL', 'ERR_INVALID_ARG_VALUE']);

/** A folder's identity on a place's way, as identity gives it, or nothing where the system says it is not there or cannot be followed (endsAPlace). */
function placeIdentity(file: string): string | undefined {
  try {
    const stats = statSync(file, { bigint: true });
    return `${stats.dev}:${stats.ino}`;
  } catch (error) {
    if (endsAPlace(codeOf(error))) return undefined;
    throw error;
  }
}

/** The place of `real`, a path realPath gave: its folders from the root down by identity as far as they are there, and the names below. */
function placeAlong(real: string): Place {
  const root = path.parse(real).root;
  const names = real.slice(root.length).split(path.sep).filter(name => name !== '');
  const there: string[] = [];
  let at = root;
  for (let i = 0; ; i += 1) {
    const id = placeIdentity(at);
    if (id === undefined) break;
    there.push(id);
    if (i === names.length) break;
    at = path.join(at, names[i]!);
  }
  return { there, below: names.slice(Math.max(there.length - 1, 0)).map(folded) };
}

/** A name as its bytes in UTF-8 read one character a byte (latin1), as a node that is `raw` names a path (Met). */
function rawName(name: string): string {
  return Buffer.from(name, 'utf8').toString('latin1');
}

/**
 * Whether the place `inner` is `outer` or inside it (placeOf): a folder that is there holds what
 * has it on its way, and one that is not holds what has its names below the same folder.
 */
export function placeHolds(outer: Place, inner: Place): boolean {
  const deepest = outer.there.at(-1);
  if (deepest === undefined) return false;
  if (!outer.below.length) return inner.there.includes(deepest);
  return inner.there.at(-1) === deepest && outer.below.length <= inner.below.length && outer.below.every((name, i) => inner.below[i] === name);
}

/**
 * A path one look met (Places), as a node of the names below its root: whether it is there as stat
 * tells it, a link at its end followed, with its identity then (identity), whether it is a link
 * itself or a folder, where the system follows a link to (Places.follow), and, once a place ends at
 * it or at a path in it, the identities from the root down to it. A node that is `raw` names a path
 * by its bytes, one character a byte (latin1), as a walk by bytes meets it (Places.through), and a
 * link there leads where its target read as bytes leads (Places.rawLeads). A node that is `bare` is
 * looked at with lstat alone, so a link there is read but never followed by stat, and its identity is
 * the link's own (Places with `bare`). A link outside baseDir that the guard of a look under confine
 * gives false for is looked at so too (LinkHold).
 */
class Met {
  /** The first path met in it, and the others by name, as most folders on a way have one met. */
  private first?: Met;
  private others?: Map<string, Met>;
  /** Its identity, or null when it is not there; undefined until it is looked at. */
  id?: string | null;
  /** Why it is not there, as lstat tells it. */
  why?: string;
  /** Whether lstat finds a link here, and whether it finds a folder. */
  link = false;
  folder = false;
  /** For a link, the path the system follows it to, with the links followed for it, or why it leads nowhere. */
  leads?: Met | string;
  links = 0;
  /** For a link that leads nowhere because its target's walk stopped, where that walk got to (Places.follow), as stepReal keeps it. */
  reached?: Reached;
  /** The identities from the root down to it, once a place ends at it or at a path in it. */
  private ids?: string[];
  /** For a folder a walk stopped in at a link whose target is not UTF-8, the raw node of its path (Places.through). */
  twin?: Met;
  /** For a link of a raw node, its target as read once in the look (Places.targetOf), as bytes one character a byte, or null when it cannot be read. */
  target?: string | null;
  /** For a link whose target cannot be read, why, as readlink tells it. */
  unread?: string;

  /** A root by its path, or a path met in `up` by its name there. */
  constructor(readonly name: string, readonly up?: Met, readonly raw: boolean = up?.raw ?? false, readonly bare: boolean = up?.bare ?? false) {}

  /** The path `name` in this one. */
  named(name: string): Met {
    if (this.first === undefined) {
      this.first = new Met(name, this);
      return this.first;
    }
    if (name === this.first.name) return this.first;
    this.others ??= new Map();
    let met = this.others.get(name);
    if (met === undefined) {
      met = new Met(name, this);
      this.others.set(name, met);
    }
    return met;
  }

  /** Its path: the root's, then the names down to it. */
  fullPath(): string {
    const names: string[] = [];
    let met: Met = this;
    for (; met.up !== undefined; met = met.up) names.push(met.name);
    return `${met.name}${names.reverse().join(path.sep)}`;
  }

  /**
   * Looks at it by its path, as identity does: lstat, then stat for a link unless the node is bare. A link is
   * given to `hold` first, by its path, before stat follows it (Places with `guard`); where that throws, the node
   * stays as it was, not looked at, and the error goes on to the caller, and where it gives false, the link is
   * looked at as a bare node is, with lstat alone. So does an error of lstat or stat that says nothing of where
   * the path leads (endsAPlace), which a place does not end at.
   */
  look(hold?: (file: string) => boolean): void {
    const file = this.raw ? Buffer.from(this.fullPath(), 'latin1') : this.fullPath();
    this.id = null;
    // Not there as lstat or stat tells it, as when a folder on its way is a file or cannot be looked into,
    // its path is too long or goes through more links than the system follows, or it holds NUL.
    let stats: BigIntStats | undefined;
    try {
      stats = lstatSync(file, { bigint: true, throwIfNoEntry: false });
    } catch (error) {
      if (!endsAPlace(codeOf(error))) {
        this.id = undefined;
        throw error;
      }
      this.why = codeOf(error);
      return;
    }
    if (stats?.isSymbolicLink()) {
      let follow = !this.bare;
      if (follow && hold !== undefined) {
        this.id = undefined;
        follow = hold(this.fullPath());
        this.id = null;
      }
      if (follow) {
        try {
          stats = statSync(file, { bigint: true, throwIfNoEntry: false });
        } catch (error) {
          if (!endsAPlace(codeOf(error))) {
            this.id = undefined;
            throw error;
          }
          this.link = true;
          this.why = codeOf(error);
          return;
        }
      }
      this.link = true;
    } else {
      this.folder = stats?.isDirectory() ?? false;
    }
    if (stats) this.id = `${stats.dev}:${stats.ino}`;
    else this.why = 'ENOENT';
  }

  /**
   * The identities from the root down to it, each of them there, found from those kept for the
   * nearest path above it that has them, and kept here.
   */
  idsDown(): string[] {
    if (this.ids) return this.ids;
    const way: Met[] = [];
    let met: Met | undefined = this;
    for (; met !== undefined && met.ids === undefined; met = met.up) way.push(met);
    const ids = met === undefined ? [] : [...met.ids!];
    for (let at = way.length - 1; at >= 0; at -= 1) ids.push(way[at]!.id!);
    this.ids = ids;
    return ids;
  }
}

/**
 * Where a walk down a path is in a look (Places.step): the path met there, and the links followed. Where a step stopped at a
 * link whose target's walk stopped, `reached` is where that walk got to (Met.reached).
 */
interface MetWalk {
  met: Met;
  links: number;
  reached?: Reached;
}

/**
 * One look's places of the many paths a call names (placeOf), like the files a film.json names, and
 * of the running jobs' folders they are held against (jobs.ts). It walks each path as placeOf does:
 * from the root down as realPath walks it (stepReal), each link on the way read and its target walked
 * once in the look (follow), to the deepest of its folders that is there, then on by the names below
 * it, each looked at by its path as placeOf looks. Each path met is a node of the names below its
 * root, looked at once in the look, by lstat and by stat after it for a link, so the calls on the
 * file system grow with the paths and links met that are there, and by one or two for each path,
 * never with the paths times their depth, and a path of many thousands of names costs its length.
 * Where a walk reads a link and passes MOST_LINKS on its target's way only for the links it followed
 * before that link, nothing is kept of the link (follow), so a later walk that meets it may read it
 * again, and a walk down a path reads 40 links at most.
 * The identities from the root down are kept only for the deepest path there of a place, or for the
 * folder of a path that is there in full, and the places that end there share them, so what is kept
 * grows as the paths do. A walk that stops at a link whose target is not UTF-8 goes on by the bytes
 * of the names (through) and counts no links, so it may read more than 40 links: each path met so a
 * raw node is looked at once in the look, and each link there read by its bytes once in the look, so
 * the link the walk stopped at, which the walk down read before, is read a second time. Each place
 * is the one placeOf gives while nothing on the way changes.
 * The check of launch-film's copy has a look of its own, for where the system follows a link to a file
 * (followed) and the target of a link it compares (targetAt), each a node met the same way, and on Linux
 * and macOS that look reads each link once for both (targetOf). A look that is `bare` looks at each path
 * with lstat alone and follows a link only by reading it (Met), as buildCommand holds a path to baseDir
 * under confine, and walks a path as walkDown does (walkDown). Under confine the copy's look is given
 * `guard` (LinkHold), which holds each link the look meets in baseDir as the system follows it before
 * stat follows it (look), while a link it meets outside baseDir that is no folder above baseDir as given or
 * by its real path (baseForms) is looked at with lstat alone, and the look at the running jobs is given the
 * same rule without that hold (confinedLinks).
 */
export class Places {
  /** The paths met below each root, by the root. */
  private readonly roots = new Map<string, Met>();
  /** The paths a walk by bytes met (through) below each root, by the root. */
  private readonly rawRoots = new Map<string, Met>();

  constructor(private readonly bare = false, private readonly guard?: { link: LinkHold }) {}

  /** Looks at `met` (Met.look), under confine with each link given to the guard (LinkHold) first, which tells whether stat may follow it. */
  private look(met: Met): void {
    const guard = this.guard;
    met.look(guard === undefined ? undefined : file => guard.link(file, met.raw));
  }

  /**
   * The walk down `file`, a path that path.resolve or path.join gave, as walkDown takes it (stepReal), each
   * path met looked at once in the look (step): from the root, or from `from`, where such a walk down the
   * folder `file` is in ended, by the last name of `file` alone. Gives where the walk is at its end, and
   * where it stopped, if it stopped, with the real path of the folder above that name (fullPath) and,
   * where it stopped in a link's target, where that target's walk got to (WalkStop).
   */
  walkDown(file: string, from?: MetWalk): { walk: MetWalk; stop?: WalkStop } {
    if (from !== undefined) {
      const walk: MetWalk = { met: from.met, links: from.links };
      const name = path.basename(file);
      const why = this.step(walk, name);
      return why === undefined ? { walk } : { walk, stop: { at: file, why, above: walk.met.fullPath(), names: [name], found: 0, reached: walk.reached } };
    }
    const [root, names] = rootAndNames(file);
    const walk: MetWalk = { met: this.root(root), links: 0 };
    let found = 0;
    let why: string | undefined;
    while (found < names.length && (why = this.step(walk, names[found]!)) === undefined) found += 1;
    if (found === names.length) return { walk };
    const stop: WalkStop = { at: `${root}${names.slice(0, found + 1).join(path.sep)}`, why: why!, above: walk.met.fullPath(), names, found };
    if (walk.reached !== undefined) stop.reached = reachedPath(walk.reached, names, found);
    return { walk, stop };
  }

  /** The place of `file`, a path that path.resolve or path.join gave, as placeOf gives it. */
  of(file: string): Place {
    const [root, names] = rootAndNames(file);
    const top = this.root(root);
    if (top.id === null) return { there: [], below: names.map(folded) };
    const walk: MetWalk = { met: top, links: 0 };
    let found = 0;
    let why: string | undefined;
    while (found < names.length && (why = this.step(walk, names[found]!)) === undefined) found += 1;
    return (why === NOT_UTF8 ? this.through(walk.met, names, found) : undefined) ?? this.byPath(walk.met, names, found);
  }

  /**
   * The place of the names from `from` on below `above`, the real folder a walk down a path stopped in
   * at a link whose target is not UTF-8 (NOT_UTF8), the first of them, as the system follows that
   * link: each name is walked by its bytes (rawStep), so the link and every link past it is read as
   * bytes, once in the look and with no count of the links, and its target walked as the system walks
   * it, to the first name that is not there. The folders on the way are those of the place, each by
   * identity, and the names from there on are below. Nothing when the first name is not there, or on
   * Windows, where Node reads a path given as bytes as UTF-8, so the bytes of a name that is not UTF-8
   * name another file there.
   */
  through(above: Met | string, names: string[], from: number): Place | undefined {
    if (process.platform === 'win32') return undefined;
    let at = typeof above === 'string' ? this.rawAt(above) : (above.twin ??= this.rawAt(above.fullPath()));
    if (at === undefined) return undefined;
    let found = from;
    for (; found < names.length; found += 1) {
      const next = this.rawStep(at, rawName(names[found]!));
      if (next === undefined) break;
      at = next;
    }
    if (found === from) return undefined;
    // As placeAt does, a path that is there in full keeps no identities of its own.
    const there = found === names.length && at.up ? [...at.up.idsDown(), at.id!] : at.idsDown();
    return { there, below: names.slice(found).map(folded) };
  }

  /**
   * The node where the system follows `file`, a path that path.resolve or path.join gave: its names walked from
   * the root down as the system walks them, a link read as bytes on Linux and macOS (rawStep), by the one read
   * the look makes of it (targetOf), and as text on Windows (step), each node looked at once in the look. Nothing
   * when the system finds nothing there.
   */
  followed(file: string): Met | undefined {
    const [root, names] = rootAndNames(file);
    if (process.platform === 'win32') {
      const walk: MetWalk = { met: this.root(root), links: 0 };
      if (walk.met.id === null) return undefined;
      for (const name of names) if (this.step(walk, name) !== undefined) return undefined;
      return walk.met;
    }
    let at = this.rawRoot(rawName(root));
    for (const name of names) {
      if (at === undefined) return undefined;
      at = this.rawStep(at, rawName(name));
    }
    return at;
  }

  /**
   * The target of the link `file`, a path that path.resolve or path.join gave, as bytes one character a byte, as the
   * system reads it: the link by its name in the folder the system finds for the folder it is in (followed), by the
   * one read the look makes of it (targetOf), so a link that followed has read is not read again.
   * Nothing on Windows, where the look reads a target as text, or where the look cannot read it, as at a real path
   * longer than the system takes: the caller then reads it by its path.
   */
  targetAt(file: string): string | undefined {
    if (process.platform === 'win32') return undefined;
    const folder = this.followed(path.dirname(file));
    return folder === undefined ? undefined : this.targetOf(folder.named(rawName(path.basename(file))));
  }

  /**
   * The target of the raw link `link`, read once in the look by whichever of rawLeads and targetAt asks for it first, as
   * bytes one character a byte, or nothing when it cannot be read, with why in `unread`.
   */
  private targetOf(link: Met): string | undefined {
    if (link.target === undefined) {
      try {
        link.target = readlinkSync(Buffer.from(link.fullPath(), 'latin1'), { encoding: 'buffer' }).toString('latin1');
      } catch (error) {
        link.target = null;
        link.unread = codeOf(error);
      }
    }
    return link.target ?? undefined;
  }

  /** The raw node of `file`, a path of folders that are there, walked by its bytes from the root (rawStep), or nothing when it is not there. */
  private rawAt(file: string): Met | undefined {
    const root = path.parse(file).root;
    let at: Met | undefined = this.rawRoot(rawName(root));
    for (const name of file.slice(root.length).split(path.sep)) {
      if (at === undefined) break;
      if (name !== '') at = this.rawStep(at, rawName(name));
    }
    return at;
  }

  /** The raw node of a root, by its path, looked at once in the look, or nothing when it is not there. */
  private rawRoot(root: string): Met | undefined {
    let met = this.rawRoots.get(root);
    if (met === undefined) {
      met = new Met(root, undefined, true, this.bare);
      this.look(met);
      this.rawRoots.set(root, met);
    }
    return met.id === null ? undefined : met;
  }

  /**
   * One step of a walk by bytes from the folder `at` by `name`, read one character a byte, as the
   * system takes it: a . or an empty name stays where it is, a .. takes the folder above, and a link
   * leads where its target leads (rawLeads). Gives the path reached, a folder or a file and never a
   * link, or nothing when it is not there, as when a link leads nowhere or more links than the system
   * follows from that link's folder.
   */
  private rawStep(at: Met, name: string): Met | undefined {
    if (name === '' || name === '.' || name === '..') {
      if (!at.folder) return undefined;
      return name === '..' ? (at.up ?? at) : at;
    }
    const next = at.named(name);
    if (next.id === undefined) this.look(next);
    if (next.id === null) return undefined;
    return next.link ? this.rawLeads(next) : next;
  }

  /**
   * Where the raw node `link`, a link the system follows, leads: its target read as bytes, by the one
   * read the look makes of it (targetOf), which targetAt takes too, and walked from the
   * folder it is in (rawStep), once in the look. Nothing when it leads nowhere or back to itself, which
   * the system follows no further.
   */
  private rawLeads(link: Met): Met | undefined {
    if (link.leads === undefined) {
      const target = this.targetOf(link);
      if (target === undefined) {
        link.leads = link.unread!;
        return undefined;
      }
      // While its target is walked, a way back to it is a loop.
      link.leads = 'ELOOP';
      let at = target.startsWith(path.sep) ? this.rawRoot(path.sep) : link.up;
      for (const name of target.split(path.sep)) {
        if (at === undefined) break;
        at = this.rawStep(at, name);
      }
      link.leads = at ?? 'ENOENT';
    }
    return typeof link.leads === 'string' ? undefined : link.leads;
  }

  /**
   * One step of a walk down a path, as stepReal takes it, each path met looked at once in the look and each link followed as follow
   * says. Where it stops at a link whose target's walk stopped, `reached` is where that walk got to, as the look keeps it for the link.
   */
  private step(walk: MetWalk, name: string): string | undefined {
    walk.reached = undefined;
    if (name === '' || name === '.' || name === '..') {
      if (!walk.met.folder) return 'ENOTDIR';
      if (name === '..' && walk.met.up !== undefined) walk.met = walk.met.up;
      return undefined;
    }
    const next = walk.met.named(name);
    if (next.id === undefined) this.look(next);
    if (!next.link) {
      if (next.id === null) return next.why;
      walk.met = next;
      return undefined;
    }
    if (next.leads === undefined) {
      const count = this.follow(next, walk.links);
      if (count !== undefined) {
        walk.links = count;
        return 'ELOOP';
      }
    }
    if (next.leads === NOT_UTF8) {
      // Its way ends at a link whose target is not UTF-8 after the links it takes, which stepReal counts
      // before it reads that target, so a walk that has followed more before it stops for the count.
      walk.links += next.links;
      walk.reached = next.reached;
      return walk.links > MOST_LINKS ? 'ELOOP' : NOT_UTF8;
    }
    if (typeof next.leads === 'string') {
      walk.reached = next.reached;
      return next.leads;
    }
    walk.links += next.links;
    if (walk.links > MOST_LINKS) return 'ELOOP';
    walk.met = next.leads!;
    return undefined;
  }

  /**
   * Reads `link` and walks its target from the folder it is in, as stepReal does, after the `before`
   * links the walk that met it has followed. As the system does, it counts the link before it reads
   * it, and each link on the target's way, and reads on no further once the count passes MOST_LINKS,
   * so a chain of links each naming the next is followed 40 deep at most. Where the link leads, with
   * the links it takes itself, or why it leads nowhere is kept for the look, unless the walk stopped
   * only for the links followed before it: then nothing is kept, as a walk that meets it after fewer
   * may go on, and the count reached is given back. A target that is not UTF-8 is not walked, as
   * stepReal does not walk one (NOT_UTF8): a walk stops at the link, which is kept with the links its
   * way takes to there, as stepReal counts them before it stops, and its place goes on from the link
   * as the system follows it (through). Where the target's walk stops, where it got to is kept too
   * (reached), as stepReal gives it.
   */
  private follow(link: Met, before: number): number | undefined {
    if (before + 1 > MOST_LINKS) return before + 1;
    // While its target is walked, a way back to it is a loop, which the system follows no further.
    link.leads = 'ELOOP';
    let target: string | undefined;
    try {
      target = linkTarget(link.fullPath());
    } catch (error) {
      link.leads = codeOf(error);
      return undefined;
    }
    if (target === undefined) {
      link.leads = NOT_UTF8;
      link.links = 1;
      return undefined;
    }
    const walk: MetWalk = { met: link.up!, links: before + 1 };
    let names: string[];
    if (process.platform === 'win32') {
      let root: string;
      [root, names] = rootAndNames(path.resolve(link.up!.fullPath(), target));
      walk.met = this.root(root);
      if (walk.met.id === null) {
        link.leads = walk.met.why!;
        link.reached = { point: root, after: names };
        return undefined;
      }
    } else {
      if (target.startsWith(path.sep)) walk.met = this.root(path.sep);
      names = target.split(path.sep);
    }
    for (let at = 0; at < names.length; at += 1) {
      const why = this.step(walk, names[at]!);
      if (why === undefined) continue;
      // Only a stop for the count leaves it past MOST_LINKS: when the link's own share is past it too,
      // the link takes that many from any walk, else the links followed before it brought the count up.
      if (walk.links > MOST_LINKS && walk.links - before <= MOST_LINKS) {
        link.leads = undefined;
        return walk.links;
      }
      link.leads = why;
      link.reached = reachedPath(walk.reached ?? { point: path.join(walk.met.fullPath(), names[at]!), after: [] }, names, at);
      if (why === NOT_UTF8) link.links = walk.links - before;
      return undefined;
    }
    link.leads = walk.met;
    link.links = walk.links - before;
    return undefined;
  }

  /** The place of the names from `from` on below `met`, each looked at by its path as placeOf looks. */
  private byPath(met: Met, names: string[], from: number): Place {
    let found = from;
    for (; found < names.length; found += 1) {
      const next = met.named(names[found]!);
      if (next.id === undefined) this.look(next);
      if (next.id === null) break;
      met = next;
    }
    return placeAt(met, names, found);
  }

  /** The node of a root, by its path, looked at once in the look. */
  private root(root: string): Met {
    let met = this.roots.get(root);
    if (met === undefined) {
      met = new Met(root, undefined, false, this.bare);
      this.look(met);
      this.roots.set(root, met);
    }
    return met;
  }
}

/**
 * The place of a path whose first `found` names are there, the deepest of them `met`: a path that
 * is there in full takes the identities kept for the folder it is in and its own, and any other
 * those kept for `met`, which the places that end there share.
 */
function placeAt(met: Met, names: string[], found: number): Place {
  const there = found === names.length && met.up ? [...met.up.idsDown(), met.id!] : met.idsDown();
  return { there, below: names.slice(found).map(folded) };
}

/** The most folders a folder the kit deletes is searched through. */
const MOST_FOLDERS = 10000;

/**
 * The most levels below a folder the kit deletes or copies that it is searched through: the system
 * reads each path it is given from the root, so a deeper tree costs its folders times its depth.
 */
const MOST_DEPTH = 64;

/** Why `dir` is not looked through when it holds a folder more than MOST_DEPTH levels below it, in words, as `shown` writes it. */
function tooDeep(dir: string, shown: (file: string) => string): string {
  return `${shown(dir)} holds folders more than ${MOST_DEPTH} levels below it, too deep to look through`;
}

/** A folder found more than MOST_DEPTH levels below the folder notOwn looks through. */
class TooDeepError extends Error {}

/** Why `dir` is not looked through when it holds MOST_FOLDERS folders or more, in words, as `shown` writes it. */
function tooMany(dir: string, shown: (file: string) => string): string {
  return `${shown(dir)} holds ${MOST_FOLDERS} folders or more, too many to look through`;
}

/** The MOST_FOLDERS-th folder found below the folder notOwn looks through. */
class TooManyError extends Error {}

/** A folder notOwn has looked through already, met again as `entry` in the folder it looks through, a link or not. */
class TwiceError extends Error {
  constructor(readonly entry: string, readonly link: boolean) {
    super(`${entry} is a folder looked through already`);
  }
}

/**
 * The path of the entry `name` of the folder `parent`, a path path.join gave, as path.join gives it:
 * a walk carries each folder's path down this way instead of joining it again from the top.
 */
function childOf(parent: string, name: string): string {
  return parent.endsWith(path.sep) ? `${parent}${name}` : `${parent}${path.sep}${name}`;
}

/**
 * The folders that go when the kit deletes `dir` with all it holds, by identity: `dir`
 * and every folder in it, mounts too. Deleting a link deletes only the link, so none when
 * `dir` is one, or is not there, as when its path is longer than the system takes or holds a
 * name longer than its disk takes, on which the kit stops on its own (namedLikeOwn). When the
 * folders cannot all be told, why, in words, with each path as `shown` writes it: too many
 * (MOST_FOLDERS) or too deep (MOST_DEPTH) among them.
 */
function foldersDeleted(dir: string, shown: (file: string) => string): Set<string> | string {
  const found = new Set<string>();
  try {
    if (!lstatSync(dir).isDirectory()) return found;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code === 'ENOENT' || code === 'ENOTDIR' || code === 'ENAMETOOLONG' ? found : `${shown(dir)} cannot be read`;
  }
  // Each folder with how many levels below `dir` it is.
  const waiting: Array<[string, number]> = [[dir, 0]];
  for (let next = waiting.pop(); next !== undefined; next = waiting.pop()) {
    const [at, depth] = next;
    const id = identity(at, false);
    if (id === undefined) return `${shown(at)} cannot be read`;
    // A mount of a folder above it, met again.
    if (found.has(id)) continue;
    // With `dir` itself among those found, `at` is the MOST_FOLDERS-th folder in it.
    if (found.size === MOST_FOLDERS) return tooMany(dir, shown);
    if (depth > MOST_DEPTH) return tooDeep(dir, shown);
    found.add(id);
    try {
      for (const entry of readdirSync(at, { withFileTypes: true })) {
        if (entry.isDirectory()) waiting.push([childOf(at, entry.name), depth + 1]);
      }
    } catch {
      return `${shown(at)} cannot be read`;
    }
  }
  return found;
}

/**
 * A file the call names that goes, or is no longer where its path leads, once `dir` is
 * deleted and made again, in words: one whose path leads through `dir`, however it is
 * written (leadsThrough), or one that really is in a folder that goes (`deleted`). Deleting
 * a link deletes only the link, so then only the path counts.
 */
export function namedInside(dir: string, files: string[], deleted: Set<string>, baseDir: string): string | undefined {
  const self = identity(dir, false);
  const inside = files.find(file => {
    if (self !== undefined && leadsThrough(file, self, false)) return true;
    const real = realPath(file);
    const id = identity(isFolder(real) ? real : path.dirname(real));
    return id !== undefined && deleted.has(id);
  });
  return inside ? `${shownGivenPath(inside, baseDir)} is inside it` : undefined;
}

/**
 * Whether a folder the call gives, or a file in it, is `dir` itself by its path, links
 * unresolved, as launch-film before 0.3.0 compared them to use the folder where it was.
 * launch-film copies it all the same now, and the copy takes the folder's place.
 */
function usedInPlace(value: unknown, dir: string): boolean {
  if (typeof value !== 'string') return false;
  try {
    return (statSync(value).isDirectory() ? value : path.dirname(value)) === dir;
  } catch {
    return false;
  }
}

/** The folder a kit copies in place of the one it deletes. */
interface Copy {
  folder: string;
  /** The folders deleting the other one deletes, by identity. */
  deleted: Set<string>;
  /** The bytes of each side sameBytes has begun to compare in the call so far, shared by every folder it checks. */
  compared: { bytes: number };
  /** The look in which a link of that folder is walked to where the system leads it (sameEntry). */
  places: Places;
  /** Holds a path the check would follow to baseDir under confine (Hold). */
  hold: Hold;
  /**
   * Each file of the copy found equal byte for byte (sameEntry) to a file that is no link in one of
   * the folders of `deleted`, whose bytes go with them, or in a folder whose identity cannot be read,
   * which may go too, by the path the check read it by, through any link in the copy (notOwn).
   * The copy brings those bytes back only when it reads that file, after the kit starts, so
   * buildCommand holds the running jobs against it too (BuiltCommand.reads): a job that writes
   * where its path leads may change it before then.
   */
  comesBack: string[];
}

/**
 * Under confine, holds a path to baseDir before the check of a folder the kit replaces stats, opens
 * or lists through it, and refuses the call when it leads outside (refuseReplacing); else nothing.
 * Its `look` is the guard the copy's look is given under confine (LinkHold).
 */
interface Hold {
  (file: string): void;
  look?: { link: LinkHold };
}

/**
 * Whether a look under confine may stat the link at `file`, a path it meets, written by its bytes one character a byte when
 * `raw` (Met): where it gives false, the look reads the link with lstat alone, and reads its target and walks it as before
 * (Met.look). True for a link in baseDir, as given or by its real path (baseForms), and for a folder above either path, one of
 * baseDir's own, as a link the host gives baseDir through. The guard of the copy's look holds a link in baseDir as the
 * system follows it (Hold) before the look stats it, as that stat would follow one that leads outside there, so the call is
 * refused in the words of such a link. False for any other link outside baseDir, which only a walk as the system follows a path
 * meets (Places.followed), after the hold of that path has read the link.
 */
type LinkHold = (file: string, raw: boolean) => boolean;

/**
 * Under confine, the links the look at the running jobs (jobs.ts, WritingLook) may stat (LinkHold): one in `within`, the confined
 * folder, as given or by its real path (baseForms), and a folder above either path, as a link the host gives it through. Any other
 * link outside it, as one a link in it leads out through and back in, is read with lstat alone, so no stat of that look follows a
 * link outside the confined folder; its target is still read and walked, so each path's walk reaches the folders it reached. The
 * real path is asked for once, at the first link the look meets.
 */
export function confinedLinks(within: string): { link: LinkHold } {
  let forms: string[] | undefined;
  const ownForms = () => (forms ??= baseForms(within, realPath(within)));
  return {
    link: (file, raw) => ownForms().some(folder => {
      const form = raw ? rawName(folder) : folder;
      return liesIn(form, file) || liesIn(file, form);
    }),
  };
}

/**
 * The path by which launch-film's copy tells the folder `file` from the others it goes through: the one the system gives it, each
 * link on its way followed, as Node's realpathSync.native asks the system for it. The copy asks for it the same way since 0.4.1,
 * so nothing makersmcp says of the copy rests on a reading of its own. Nothing where the system gives none, as for a real path
 * longer than it takes, where the copy stops too, before the kit replaces anything.
 */
function copiedPath(file: string): string | undefined {
  try {
    return realpathSync.native(file);
  } catch {
    return undefined;
  }
}

/** The folders launch-film's copy goes through down to one it copies, the folder copied first, each by its path (copiedPath). */
type Trail = Array<string | undefined>;

/**
 * What in a folder the kit would delete is not a kit's own, in words, or what is in the
 * folder's place when that is no folder (noFolderAt). Nothing when the folder is not
 * there, is empty, or holds only its marker, its files and what the marker lists (kitMarker),
 * and nothing when its path is longer than the system takes or holds a name longer than its
 * disk takes, which leads to nothing and on which the kit stops on its own (namedLikeOwn).
 * With `copy`, the folder the kit copies in its place, a file that one holds too under the
 * same name, byte for byte as read through any link that does not lead into the folder,
 * comes back, and so does a link to the same folder (sameEntry), or to one whose files all
 * come back so (notOwn). A file of the copy that comes back so for a file that goes with the
 * folder is held against the running jobs as a file the kit reads (Copy.comesBack), since the
 * copy reads it only after the kit starts. When the files compared so would pass
 * MOST_COMPARED_BYTES in the call, it says that instead (tooMuchToCompare). Each path is
 * written as `shown` writes it. The refusal of a path `hold` holds goes on to the caller.
 */
function notAKitsOwn(dir: string, kind: ReplacedFolder, shown: (file: string) => string, hold: Hold, copy?: Copy): string | undefined {
  const unfit = noFolderAt(dir, shown);
  if (unfit) return unfit;
  try {
    if (readdirSync(dir, { withFileTypes: true }).every(entry => SYSTEM_FILES.has(entry.name) && entry.isFile())) return undefined;
  } catch (error) {
    // Not there: there is nothing to lose. A path too long, or with a name too long, leads to nothing either: a link whose
    // way holds such a name is told above as one to nothing (noFolderAt), so here it is the path itself.
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENAMETOOLONG') return undefined;
    return `${shown(dir)} cannot be read`;
  }
  // brand/ as a link to the same place as the kit given, a link too: the copy puts what both lead to there.
  if (copy !== undefined && sameEntry(dir, copy.folder, () => [], copy)) return undefined;

  const marker = kitMarker(dir, kind, shown, hold);
  let found: NotOwn;
  try {
    found = 'own' in marker ? notOwn(dir, marker.own, marker.listed, copy) : notOwn(dir, new Set(), new Set(), copy);
  } catch (error) {
    if (error instanceof PastSizeError || error instanceof ArgumentError) throw error;
    if (error instanceof TooDeepError) return tooDeep(dir, shown);
    if (error instanceof TooManyError) return tooMany(dir, shown);
    if (error instanceof TooMuchToCompareError) return tooMuchToCompare(dir, copy!.folder, shown);
    if (error instanceof TwiceError) {
      const what = error.link ? `${error.entry}, a link to a folder` : `${error.entry}/, a folder`;
      return `${shown(dir)} holds ${what} makersmcp has already looked through by another path, and it looks through each folder only once`;
    }
    // The folder the system could not read, as its error gives it, like one a link in `dir` leads to.
    const failed = (error as NodeJS.ErrnoException).path;
    return `${shown(typeof failed === 'string' ? failed : dir)} cannot be read`;
  }
  const { others, told } = found;
  if (!others.length && !told.length) return undefined;
  // A marker that is not a kit's is the reason, unless the copy brings it back.
  if ('problem' in marker && (marker.missing || copy === undefined || others.some(entry => entry === kind.marker || entry === `${kind.marker}/`))) {
    return marker.problem;
  }
  const which = [
    'own' in marker ? (kind.lists?.length ? `its ${kind.marker} does not list` : 'no kit made') : undefined,
    copy !== undefined ? 'the copy would not bring back' : undefined,
  ].filter(Boolean).join(' and ');
  // An entry in `told` is no kit's own whatever the marker lists, so its words say what it is instead.
  const like = 'own' in marker ? byFolded([...marker.own, ...marker.listed]) : new Map<string, string>();
  return [
    others.length ? `${shown(dir)} holds ${namesInWords(others.map(name => namedLike(name, like)))}, which ${which}` : undefined,
    told.length ? `${shown(dir)} holds ${namesInWords(told)}${copy !== undefined ? ', which the copy would not bring back' : ''}` : undefined,
  ].filter(Boolean).join(', and ');
}

/**
 * What is where the kit puts a folder, when that is no folder, in words: a file, or a link
 * to one or to nothing. The kit cannot put its folder in its place, which it finds only
 * once its run is done. A link whose way holds a name longer than its disk takes leads to
 * nothing too, as no disk holds anything by that name. Nothing when a folder or a link to
 * one is there, when nothing is, or when it cannot be looked at, which the caller tells.
 */
function noFolderAt(dir: string, shown: (file: string) => string): string | undefined {
  let link: boolean;
  try {
    link = lstatSync(dir).isSymbolicLink();
  } catch {
    return undefined;
  }
  try {
    if (statSync(dir).isDirectory()) return undefined;
  } catch (error) {
    // lstat found the path itself, so a name too long here is on the way the link leads: the system follows a link to a
    // real path of any length, and stops only at a name longer than a disk takes.
    const code = (error as NodeJS.ErrnoException).code;
    return code === 'ENOENT' || code === 'ENOTDIR' || code === 'ENAMETOOLONG' ? `${shown(dir)} is a link to nothing, not a folder` : undefined;
  }
  return `${shown(dir)} is ${link ? 'a link to a file' : 'a file'}, not a folder`;
}

type KitMarker = { own: Set<string>; listed: Set<string> } | { problem: string; missing: boolean; unread?: true };

/**
 * A kit's own files in a folder, by its marker, or why they cannot be told from it, with each
 * path as `shown` writes it: the folder holds no kit, or its marker cannot be read or is larger
 * than makersmcp reads (`unread`), which may still be a kit's and list any name; one that reads
 * on past its size throws PastSizeError (markerText). `own` holds the marker, `files` and each name
 * the marker lists that the kit gives a file (`names`, as the kit writes them), or, of a kind without
 * `names`, that does not start with a dot, as easybrandkit takes no other for an earlier kit's file
 * and so never replaces one, and `listed` every name the marker lists. A name on which `names` runs
 * V8's stack out refuses the call (namedBy). The marker is held (Hold) before it is looked at.
 */
function kitMarker(dir: string, kind: ReplacedFolder, shown: (file: string) => string, hold: Hold): KitMarker {
  const markerFile = listedMarker(dir, kind.marker);
  if (markerFile === undefined) return { problem: `${shown(dir)} already holds other files (no ${kind.marker} in it)`, missing: true };
  hold(markerFile);
  const unread: KitMarker = { problem: `${shown(markerFile)} cannot be read`, missing: false, unread: true };
  let listed: string[] = [];
  if (kind.version !== undefined || kind.lists?.length) {
    // Read up to the most the kit reads of one (markerMost), in one pass that builds only the version and at most one name past
    // MOST_MARKER_NAMES, so a marker of 16 MiB costs what its size does, where JSON.parse of 16 MiB of nested lists took 3 seconds
    // and 436 MB.
    const most = kind.markerMost ?? MAX_NAMING_BYTES;
    const bytes = markerBytes(markerFile, most);
    if (bytes === undefined) return unread;
    if (bytes === LARGE) return { problem: `${shown(markerFile)} is larger than ${most / (1024 * 1024)} MB, too large for makersmcp to read`, missing: false, unread: true };
    // Bytes that are no JSON, or no file at all, like a folder.
    const values = bytes === null ? undefined : markerValues(bytes, kind.lists ?? [], MOST_MARKER_NAMES);
    if (values === undefined) return { problem: `${shown(markerFile)} is not one a kit made`, missing: false };
    if (kind.version !== undefined && values.version !== kind.version) {
      return { problem: `${shown(markerFile)} is not one a kit made (no "version": ${kind.version} in it)`, missing: false };
    }
    // A marker that lists more names than a kit writes may list any name, as one past markerMost may: it is not looked through.
    if (values.listed.reduce((count, names) => count + names.length, 0) > MOST_MARKER_NAMES) {
      return { problem: `${shown(markerFile)} lists more than ${MOST_MARKER_NAMES.toLocaleString('en-US')} names, too many for makersmcp to read`, missing: false, unread: true };
    }
    // Each name as path.basename gives it, the way easybrandkit takes an earlier kit's files from its marker, as listedIn does.
    listed = values.listed.flat().map(value => path.basename(value)).filter(Boolean);
  } else if (!existsSync(markerFile)) {
    return unread;
  }
  const names = kind.names === undefined ? undefined : ownNames(kind.names, true);
  const ours = listed.filter(name => !name.startsWith('.') && (names === undefined || namedBy(names, name, () => shown(path.join(dir, name)))));
  return { own: new Set([kind.marker, ...(kind.files ?? []), ...ours]), listed: new Set(listed) };
}

/** Whether a kit's `names` hold a name: one on which the pattern runs V8's stack out may be one the kit writes, so the call is refused in makersmcp's words, with the file as `file` gives it. */
function namedBy(names: RegExp, name: string, file: () => string): boolean {
  try {
    return names.test(name);
  } catch (error) {
    if (error instanceof RangeError) throw new ArgumentError(unreadReplacedWords(file()));
    throw error;
  }
}

/**
 * The path of a folder's marker, or undefined when the folder holds none. A marker that is
 * there but cannot be looked at, like a link to nothing, is there all the same. In a folder
 * that can be listed but not searched, as at mode 600, no name in it can be looked at, so
 * the listing tells, and a name folded() takes for the marker's counts, as a disk that
 * ignores letter case may take it for that.
 */
function listedMarker(dir: string, marker: string): string | undefined {
  const file = path.join(dir, marker);
  try {
    lstatSync(file);
    return file;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return undefined;
  }
  try {
    const names = readdirSync(dir);
    const name = names.includes(marker) ? marker : names.find(entry => folded(entry) === folded(marker));
    return name === undefined ? undefined : path.join(dir, name);
  } catch {
    // Not listed either: it may hold one.
    return file;
  }
}

/**
 * The most names a marker's lists may give in all, 10,000: a kit lists a few dozen, as easybrandkit 0.4.5 keeps 6 logos and bounds
 * most of its lists in a kit of a few kilobytes (launch-film's src/brand.js says so of it). A marker of 16 MiB can list a million short
 * names, which took a call 5 seconds and 475 MB to tell from the folder's files, so one that lists more counts as one makersmcp cannot
 * read, which may list any name (kitMarker), and the one pass builds no more of them than one past the bound (markerValues).
 */
const MOST_MARKER_NAMES = 10000;

/** markerBytes' answer for a marker larger than the most makersmcp reads of it. */
const LARGE = Symbol('large');

/**
 * The bytes of a marker, null when it is no regular file, like a folder or a fifo, which no kit
 * makes, undefined when it cannot be read, and LARGE when it is larger than `most`, the most the kit
 * reads of one (ReplacedFolder.markerMost) or MAX_NAMING_BYTES. Only a regular file is opened
 * (openRegular), so a fifo cannot hold the server, and a marker that gives more bytes than its size
 * throws PastSizeError (readBounded).
 */
function markerBytes(file: string, most: number): Buffer | null | undefined | typeof LARGE {
  let bytes: Buffer | null | undefined;
  try {
    bytes = readBounded(file, most);
  } catch (error) {
    if (error instanceof PastSizeError) throw error;
    // Windows opens no folder.
    return (error as NodeJS.ErrnoException).code === 'EISDIR' ? null : undefined;
  }
  return bytes === undefined ? LARGE : bytes;
}


// The code points Unicode lets a name hold without showing them, like U+200B, the soft
// hyphen or a variation selector. A Linux disk that ignores letter case leaves them out of
// a name, all but the few Unicode added after its tables, and macOS's HFS+ some of them.
const UNSEEN = /\p{Default_Ignorable_Code_Point}/gu;

/**
 * A name the way a disk that ignores letter case compares it, as near as can be told:
 * without the code points such disks leave out, its accents in one form, and in small
 * letters as Unicode folds them, so ß, ẞ and ss are one, and the Kelvin sign is k. Where
 * the disks differ it folds the most, since a name it takes for another only stops a tool.
 */
export function folded(name: string): string {
  return name.replace(UNSEEN, '').normalize('NFD').toLowerCase().toUpperCase().toLowerCase().normalize('NFC');
}

/**
 * How `name`, which folded() takes for `written`, is written otherwise, in words: in other
 * letters, with code points folded() leaves out, which do not show, or both.
 */
function writtenOtherwise(name: string, written: string): string {
  const plain = name.replace(UNSEEN, '');
  const unseen = [...name].length - [...plain].length;
  return [
    plain === written ? undefined : 'in other letters',
    unseen === 0 ? undefined : unseen === 1 ? 'with a character that does not show' : 'with characters that do not show',
  ].filter(Boolean).join(' and ');
}

/**
 * A name found in a kit's folder, a folder's with / after it, with how it is written otherwise
 * than a name of `names` that folded() takes it for (writtenOtherwise), as in "logo-01.png (named
 * like logo-01.png with a character that does not show)", so it does not read as that name; as
 * it is when it is one of them or like none.
 */
function namedLike(found: string, names: Map<string, string>): string {
  const name = found.endsWith('/') ? found.slice(0, -1) : found;
  const like = names.get(folded(name));
  return like === undefined || like === name ? found : `${found} (named like ${like} ${writtenOtherwise(name, like)})`;
}

/** The names a marker makes a kit's own or lists, by folded(), each as the marker writes it, the first of any two that fold alike. */
function byFolded(names: Iterable<string>): Map<string, string> {
  const map = new Map<string, string>();
  for (const name of names) if (!map.has(folded(name))) map.set(folded(name), name);
  return map;
}

/**
 * In a folder the kit makes again where it is: what of it the kit would replace or
 * delete that is not a kit's own, in words. The kit writes and deletes its files by name,
 * and on a disk that ignores letter case a name in other letters, or with a character the
 * disk leaves out, is the same file, so a name counts as folded() gives it here, and only
 * one written the way the kit writes it is a kit's own. Where the kit keeps a folder of its
 * files, like pages, a file leaves it no room, and a link or another disk mounted there is
 * no place for them: launch-film makes the folder again in a copy that follows every link
 * and takes the folder's place, so its files would go into a plain copy of what the link or
 * the disk holds, and a kit that works where the folder is would write through it. A folder
 * by that name in other letters holds none of its own.
 * A file, or a link to one or to nothing, in the folder's place stops the kit too, and so
 * does what the copy leaves out (leftOut), but for a kit's own file, which the kit replaces:
 * a name the marker lists that starts with a dot, or that the kit gives none of its files, is
 * none (kitMarker). In a folder that holds no kit only what the copy leaves out does: such a
 * kit makes no kit among other files, but takes the copy for an empty folder when the copy
 * leaves out all the folder holds. A folder or a marker that cannot be read may hold or list
 * any name. A path longer than the
 * system takes, or with a name longer than its disk takes, is nothing there: the kit stops on
 * it on its own, as it gets the same path. A link there whose way holds such a name is a link
 * to nothing (noFolderAt), as the kit gets a path it takes and finds no folder only once its
 * run is done. A name on which `names` runs V8's stack out refuses
 * the call under out_dir, as makersmcp cannot tell whether the kit replaces that file
 * (unreadReplacedWords). Each path is written as `shown` writes it, and the marker and each
 * link the copy would follow held first (Hold).
 */
function namedLikeOwn(dir: string, kind: ReplacedFolder, shown: (file: string) => string, hold: Hold): string | undefined {
  try {
    if (!readdirSync(dir).length) return undefined;
  } catch (error) {
    // Nothing there, or no folder (noFolderAt). A path longer than the system takes, or with a name longer than its disk
    // takes, as launch-film-<host> is for a host of 244 letters where a name holds 255 bytes at most, leads to nothing either:
    // the kit, given the same path, stops on it on its own before it replaces anything. A link there whose way holds such a
    // name is told as a link to nothing (noFolderAt): the kit gets a path it takes, reads past it and stops only at the end of
    // its run, where it puts the folder. One that cannot be read may hold a name the kit writes.
    const code = (error as NodeJS.ErrnoException).code;
    return code === 'ENOENT' || code === 'ENOTDIR' || code === 'ENAMETOOLONG' ? noFolderAt(dir, shown) : `${shown(dir)} cannot be read`;
  }
  const marker = kitMarker(dir, kind, shown, hold);
  if (!('own' in marker)) return marker.unread ? marker.problem : leftOut(dir, shown, hold);
  const own = marker.own;
  const written = new Set([...own].map(folded));
  // The folders the kit's own files are in, like pages for pages/home.md, as the kit writes them.
  const places = new Map([...own].flatMap(file => file.split('/').slice(0, -1)
    .map((_, i, parts) => parts.slice(0, i + 1).join('/'))).map(place => [folded(place), place]));
  const names = ownNames(kind.names);
  const found: string[] = [];
  let elsewhere: string | undefined;
  // The entries told of here already, which leftOut passes over, as it does a kit's own file that is no folder.
  const told = new Set<string>();
  const walk = (relative: string) => {
    const listed = new Set<string>();
    for (const entry of readdirSync(path.join(dir, relative), { withFileTypes: true }).sort(byName)) {
      const name = relative ? `${relative}/${entry.name}` : entry.name;
      const full = path.join(dir, name);
      // An entry its name does not lead to is no file the kit writes by that name: leftOut tells of it.
      if (misnamed(full, entry.name, listed)) continue;
      const key = folded(name);
      const place = places.get(key);
      if (place === name && entry.isDirectory()) {
        // A disk mounted there is another place, as a link is. One mounted from the same disk looks like any folder.
        if (lstatSync(full).dev === statSync(path.join(dir, relative)).dev) {
          walk(name);
        } else {
          elsewhere ??= `${shown(full)} is another disk mounted where the kit keeps its ${place} folder`;
          told.add(name);
        }
      } else if (place !== undefined) {
        // Written otherwise, it is that folder only on a disk that ignores letter case.
        const like = `named like the kit's ${place} folder ${writtenOtherwise(name, place)}, which a disk that ignores letter case takes for that one`;
        const what = entry.isSymbolicLink() ? 'a link' : 'a file';
        elsewhere ??= place === name
          ? `${shown(full)} is ${what} where the kit keeps its ${place} folder`
          : `${shown(full)} is ${entry.isDirectory() ? '' : `${what} `}${like}`;
        told.add(name);
      } else if (written.has(key) || (!relative && namedBy(names, folded(entry.name), () => shown(full)))) {
        if (!own.has(name) || entry.isDirectory()) {
          found.push(entry.isDirectory() ? `${name}/` : name);
          told.add(name);
        }
      }
    }
  };
  try {
    walk('');
  } catch (error) {
    if (error instanceof ArgumentError) throw error;
    // The folder the system could not read, as its error gives it, like a pages folder in `dir`.
    const failed = (error as NodeJS.ErrnoException).path;
    return `${shown(typeof failed === 'string' ? failed : dir)} cannot be read`;
  }
  const like = byFolded(own);
  // One the marker lists all the same is named like a file of the kit's, and not as the kit writes it.
  const [listed, others] = [found.filter(name => marker.listed.has(name)), found.filter(name => !marker.listed.has(name))];
  const why = [
    others.length ? `${shown(dir)} holds ${namesInWords(others.map(name => namedLike(name, like)))}, which its ${kind.marker} does not list` : undefined,
    listed.length ? `${shown(dir)} holds ${namesInWords(listed.map(name => `${name} (${UNNAMED})`))}` : undefined,
    elsewhere, leftOut(dir, shown, hold, told, own),
  ];
  return why.filter(Boolean).join(', and ') || undefined;
}

/**
 * In a folder a kit of a kind without `names` makes again where it is: what the copy leaves
 * out, but for a kit's own file, or why the folder cannot be looked through (leftOut), in
 * words. Nothing when nothing is there, or a file, or a link to one or to nothing, is in the
 * folder's place, or when its path is longer than the system takes or holds a name longer than
 * its disk takes, which leads to nothing and on which the kit stops on its own (namedLikeOwn).
 * A place that cannot be looked at, in an out_dir that cannot be searched or as a link to
 * itself, may be a folder that holds anything, so it is told as one that cannot be read. The
 * marker and each link the copy would follow are held first (Hold).
 */
function copyLeavesOut(dir: string, kind: ReplacedFolder, shown: (file: string) => string, hold: Hold): string | undefined {
  try {
    if (!statSync(dir).isDirectory()) return undefined;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code === 'ENOENT' || code === 'ENOTDIR' || code === 'ENAMETOOLONG' ? undefined : `${shown(dir)} cannot be read`;
  }
  const marker = kitMarker(dir, kind, shown, hold);
  return leftOut(dir, shown, hold, undefined, 'own' in marker ? marker.own : undefined);
}

/** The names launch-film's runs keep for their own work, which its copy of a folder leaves out. */
const RUN_NAME = /^\.launch-film-/;

/**
 * Whether the name a folder lists for an entry leads to some other entry or to none, so that
 * launch-film's copy, which opens each entry by its name, leaves it out. Node lists a name
 * that is not valid Unicode, like one whose bytes are no UTF-8 on Linux, with U+FFFD for
 * what it cannot read, so only such a name is looked at: it leads to nothing, or to the entry
 * really named so, which the listing then holds twice. `listed` holds the names of the folder
 * met so far.
 */
function misnamed(file: string, name: string, listed: Set<string>): boolean {
  if (!name.includes('\ufffd')) return false;
  if (listed.has(name)) return true;
  listed.add(name);
  try {
    lstatSync(file);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT';
  }
}

/** What misnamed() finds, in words. */
const MISNAMED = 'a name that is not valid Unicode';

/** A name a marker lists that starts with a dot, in words (kitMarker). */
const DOTTED = 'a name that starts with a dot, which no kit takes for its own even when listed';

/** A name a marker lists that is none of the names the kit gives its files, in words (kitMarker). */
const UNNAMED = 'a name the kit gives none of its files, so not its own even when listed';

/** A link the copy leaves out as one to a folder of its trail, in words (leftOutAs). */
const LINK_BACK = 'a link the copy reads as one to a folder that holds it';

/**
 * What `file` is, in words, when launch-film's copy of a folder that holds it leaves it out,
 * or undefined when the copy keeps it: a link that leads nowhere, a folder or a link to one
 * that the copy reads as a folder of `trail`, the folders the copy goes through down to the
 * one `file` is in, a pipe, a socket or a device, or a link to one, and a name of RUN_NAME.
 * The copy keeps every other file and folder, through any link, but for one its name does
 * not lead to (misnamed). One that cannot be looked at stops the copy, and the run with it,
 * before anything is replaced. A folder, a plain one too, is compared with the trail by the path
 * the system gives it (copiedPath), as the copy compares every folder it goes through (eachPlain),
 * not by identity, as another mount of a folder has its identity under another path, and two
 * folders whose names are not UTF-8 may have one path as Node reads it. So a plain folder below a
 * link may be one of the trail, like the folder copied itself, met again through a link in it to
 * the folder above it; it is in no words of makersmcp's, as only the entry above it that would
 * not come back is named (notOwn).
 */
function leftOutAs(file: string, trail: Trail): string | undefined {
  if (RUN_NAME.test(path.basename(file))) return 'a name launch-film keeps for its runs';
  let link = false;
  let stats;
  try {
    link = lstatSync(file).isSymbolicLink();
    stats = statSync(file);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return link && (code === 'ENOENT' || code === 'ELOOP') ? 'a link that leads nowhere' : undefined;
  }
  if (stats.isFile()) return undefined;
  if (stats.isDirectory()) {
    const real = copiedPath(file);
    return real !== undefined && trail.includes(real) ? LINK_BACK : undefined;
  }
  const what = stats.isFIFO() ? 'a pipe' : stats.isSocket() ? 'a socket' : 'a device';
  return link ? `a link to ${what}` : what;
}

/**
 * What in a folder launch-film's copy of it leaves out (leftOutAs, misnamed), in words, or why
 * the folder cannot be looked through. The copy takes the folder's place, so that goes with
 * it: every folder in it is looked through, a disk mounted there too, but no link, since
 * what a link leads to stays where it is. `told` holds
 * paths in the folder that the caller tells of, and `kept` the paths of a kit's own files,
 * like pages/home.md, which the kit replaces: an entry by such a path is left to the kit
 * unless it is a folder, which is no file of the kit's and is looked through as any other.
 * An entry either names only as Node lists it (misnamed) is told of here. The folder is
 * written as `shown` writes it, and the names in it as they are. One that holds too many
 * folders (MOST_FOLDERS), or one too deep (MOST_DEPTH), is not looked through. Where the
 * system gives no path for the folder itself (copiedPath), the copy cannot start, so nothing is
 * told. A link is held (Hold) before it is followed to tell what it leads to.
 */
function leftOut(dir: string, shown: (file: string) => string, hold: Hold, told = new Set<string>(), kept = new Set<string>()): string | undefined {
  const found: string[] = [];
  const seen = new Set<string>();
  const root = copiedPath(dir);
  // The copy starts from the path the system gives the folder, so where it gives none the copy is not made, and the run stops before it replaces anything.
  if (root === undefined) return undefined;
  // Each folder by its name in `dir`, its path, and the folders the copy goes through down to it, its own last: a plain folder's
  // path is that of the folder it is in and its name.
  const waiting: [string, string, string[]][] = [['', dir, [root]]];
  for (let next = waiting.pop(); next !== undefined; next = waiting.pop()) {
    const [relative, at, trail] = next;
    const id = identity(at);
    // A mount of a folder above it, met again.
    if (id !== undefined && seen.has(id)) continue;
    // With `dir` itself among those seen, `at` is the MOST_FOLDERS-th folder in it.
    if (seen.size === MOST_FOLDERS) return tooMany(dir, shown);
    if (trail.length > MOST_DEPTH + 1) return tooDeep(dir, shown);
    if (id !== undefined) seen.add(id);
    let entries: Dirent[];
    try {
      entries = readdirSync(at, { withFileTypes: true });
    } catch {
      return `${shown(at)} cannot be read`;
    }
    const listed = new Set<string>();
    for (const entry of entries) {
      const name = relative ? `${relative}/${entry.name}` : entry.name;
      const full = childOf(at, entry.name);
      // An entry its name does not lead to is not the file of that name, which `told` or `kept` may hold.
      if (misnamed(full, entry.name, listed)) {
        found.push(`${name} (${MISNAMED})`);
      } else if (told.has(name) || (kept.has(name) && !entry.isDirectory())) {
        continue;
      } else if (entry.isDirectory() && !RUN_NAME.test(entry.name)) {
        // No folder reached by plain folders alone is one the copy went through down to it.
        waiting.push([name, full, [...trail, childOf(trail[trail.length - 1]!, entry.name)]]);
      } else if (!entry.isFile() || RUN_NAME.test(entry.name)) {
        if (entry.isSymbolicLink() && !RUN_NAME.test(entry.name)) hold(full);
        const what = leftOutAs(full, trail);
        if (what) found.push(`${name} (${what})`);
      }
    }
  }
  return found.length ? `${shown(dir)} holds ${namesInWords(found.sort())}, which the copy the kit puts in the folder's place leaves out` : undefined;
}

/**
 * The identity of the folder `link` leads to, or of the folder that holds the file it leads to,
 * as the system follows it: a folder's by stat, and a file's folder as the link's path is walked
 * in the look of `places` (Places.followed), each folder on it looked at once in the look and the
 * link read as bytes, so a target that is not UTF-8 is followed too. It throws when the system
 * finds nothing there.
 */
function folderLedTo(link: string, places: Places): string | undefined {
  const stats = statSync(link, { bigint: true });
  if (stats.isDirectory()) return `${stats.dev}:${stats.ino}`;
  return places.followed(link)?.up?.id ?? undefined;
}

/**
 * Whether `copy`, copied where `file` is, makes it again. The copy follows every link and
 * makes a plain copy of what it leads to, so each of the two is taken for what it leads to:
 * the same file byte for byte, or for a folder, a link to the same place when both are
 * links, while notOwn looks through a link here to any other folder. A link the copy
 * leaves out (leftOutAs, with `trail` the folders the copy goes through down to the one
 * `copy` is in) makes nothing again, and nor does one into a folder of `deleted`, which a
 * kit that deletes the folder before it copies would find gone, found where the system
 * follows it (folderLedTo). Two links lead to the same path when their
 * targets, each from the folder its link is in, do byte for byte, as the system reads them,
 * the copy's by the one read the look of `places` makes of it (Places.targetAt).
 * The two are compared by their bytes, never by identity: one file under two names goes
 * with the folder deleted, and notOwn leaves out a folder of the copy that goes too. Two files
 * that would take the bytes compared in the call past MOST_COMPARED_BYTES throw
 * TooMuchToCompareError (sameBytes). Each of the two is held (Hold) before anything follows
 * it, and the refusal of a path held so goes on to the caller.
 */
function sameEntry(file: string, copy: string, trail: () => Trail, { deleted, compared, places, hold }: Copy): boolean {
  hold(file);
  hold(copy);
  try {
    if (lstatSync(copy).isSymbolicLink()) {
      if (leftOutAs(copy, trail()) !== undefined) return false;
      const where = folderLedTo(copy, places);
      if (where === undefined || deleted.has(where)) return false;
    }
    const a = statSync(file);
    const b = statSync(copy);
    if (a.isFile() || b.isFile()) return a.isFile() && b.isFile() && a.size === b.size && sameBytes(file, copy, a.size, compared);
    // Each target from its link's folder with one character a byte (latin1), so a target that is not UTF-8 keeps its bytes, the
    // copy's by the one read the copy's look makes of it (Places.targetAt), where that look reads it.
    const target = (link: string, read?: string) => path.resolve(Buffer.from(path.dirname(link)).toString('latin1'), read ?? readlinkSync(link, { encoding: 'latin1' }));
    return lstatSync(file).isSymbolicLink() && lstatSync(copy).isSymbolicLink() && target(file) === target(copy, places.targetAt(copy));
  } catch (error) {
    if (error instanceof PastSizeError || error instanceof TooMuchToCompareError || error instanceof ArgumentError) throw error;
    return false;
  }
}

/** The most sameBytes reads of each file at once. */
const PIECE_BYTES = 1024 * 1024;

/**
 * The most bytes of each side sameBytes compares in one call, by the size of each pair of files it
 * begins: equal files are read to their end, and a file of zeros that takes no room on the disk, or
 * many names of one file, can give terabytes to read while the server answers nothing else.
 */
const MOST_COMPARED_BYTES = 256 * 1024 * 1024;

/** Why `dir` is not compared with `copied`, the folder the kit copies, when more than MOST_COMPARED_BYTES of its files would be, in words, each path as `shown` writes it. */
function tooMuchToCompare(dir: string, copied: string, shown: (file: string) => string): string {
  return `${shown(dir)} holds more than ${MOST_COMPARED_BYTES / (1024 * 1024)} MB of files that ${shown(copied)} holds too under the same names and sizes, too much to compare byte for byte`;
}

/** Two files sameBytes would compare past MOST_COMPARED_BYTES in the call. */
class TooMuchToCompareError extends Error {}

/**
 * Whether two files of `size` bytes each hold the same bytes, compared a piece of at most
 * PIECE_BYTES of each at a time, so two large pictures take no more memory than two pieces. Each
 * is opened as readBounded opens a file (openRegular), and one that reads on past its size throws
 * PastSizeError (readsOn) before any piece is compared. Their size is added to `compared` before
 * any piece is read, and when that would take it past MOST_COMPARED_BYTES it throws
 * TooMuchToCompareError instead, so the bytes read stay within it whatever sizes the files give.
 */
function sameBytes(file: string, copy: string, size: number, compared: { bytes: number }): boolean {
  const opened: Opened[] = [];
  try {
    for (const each of [file, copy]) {
      const one = openRegular(each);
      if (one === undefined) return false;
      opened.push(one);
      if (readsOn(one)) throw new PastSizeError(each);
      if (one.size !== size) return false;
    }
    if (compared.bytes + size > MOST_COMPARED_BYTES) throw new TooMuchToCompareError();
    compared.bytes += size;
    const [a, b] = opened as [Opened, Opened];
    const ours = Buffer.alloc(Math.min(size, PIECE_BYTES));
    const theirs = Buffer.alloc(ours.length);
    for (let at = 0; at < size; at += ours.length) {
      const length = Math.min(ours.length, size - at);
      if (readAt(a.fd, ours, length, at) !== length || readAt(b.fd, theirs, length, at) !== length) return false;
      if (!ours.subarray(0, length).equals(theirs.subarray(0, length))) return false;
    }
    return true;
  } finally {
    for (const { fd } of opened) closeSync(fd);
  }
}

/**
 * The names a marker lists at a place like logos[].file, the file of each of its logos, read
 * the way easybrandkit's kitFiles reads an earlier kit: a step marked [], like logos[], as a
 * list item by item or as one value, as [].concat takes it; the marker itself and every other
 * step, like card in card.file, as one object, so a list there names nothing; and the value at
 * the place itself as a string, so a list, an object or a number there names nothing either. A
 * file only such a value names is no kit's own, so it is not lost with the folder. By name
 * only, the last part of each path as path.basename gives it, the way kitFiles takes it, so a
 * marker cannot name a file elsewhere, and on Linux and macOS a backslash is part of a name.
 * Of these, kitFiles takes only the names a kit gives its files, as kitMarker does.
 */
export function listedIn(marker: unknown, where: string): string[] {
  let found: unknown[] = [marker];
  for (const step of where.split('.')) {
    const listed = step.endsWith('[]');
    const key = listed ? step.slice(0, -2) : step;
    found = found.flatMap(value => {
      if (value === null || typeof value !== 'object' || Array.isArray(value) || !Object.hasOwn(value, key)) return [];
      const at = (value as Record<string, unknown>)[key];
      return listed && Array.isArray(at) ? at : [at];
    });
  }
  return found
    .filter((value): value is string => typeof value === 'string')
    .map(value => path.basename(value))
    .filter(Boolean);
}

const byName = (a: Dirent, b: Dirent) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

/** What notOwn() finds: in `others` the entries that are not a kit's own, and in `told` those that never are, each with what it is. */
interface NotOwn {
  others: string[];
  told: string[];
}

/**
 * The entries of a folder that are not among its own files (`own`), like notes.md or drafts/,
 * in name order. Links are entries like files: deleting one leaves what it points to.
 * With `copy`, an entry the copy of that folder makes again is not among them either:
 * one it holds under the very same name (sameEntry), in a folder of it that is not deleted
 * too, a folder of it or a link to one the copy keeps being looked through as a folder, and
 * a link here to a folder too, as what it leads to, which the copy's plain folder then holds.
 * A file that comes back so in place of one that is no link, in a folder of `copy.deleted`,
 * whose bytes go with it, or in one whose identity cannot be read, is added to
 * `copy.comesBack` by its path in the copy (Copy.comesBack); a link, or a file in a folder that
 * stays, like one a link here leads to, loses nothing.
 * A folder of the kit's own files, like pages, is looked through whether the copy keeps it or
 * not, and against the copy's folder only where the copy keeps it (leftOutAs), so where the
 * copy leaves it out only the kit's own files in it are not among them.
 * A name of RUN_NAME, which the copy leaves out, and an entry its name does not lead to
 * (misnamed) never come back. Such an entry, and one whose name the marker lists (`listed`)
 * but no kit takes for its own, as it starts with a dot or is none of the kind's `names`, are in
 * `told` with what they are.
 * A folder more than MOST_DEPTH levels below `dir`, through a link too, throws TooDeepError,
 * and the MOST_FOLDERS-th folder looked through below it, through links too, TooManyError. A
 * folder met again, through a link or as a folder, throws TwiceError: each is looked through
 * once, as links that lead to one folder by many paths would have it read and compared again
 * for each, twice as often at each level of links that lead to the next folder in pairs. Each
 * folder of the copy and each link either side is held (Hold) before anything follows it.
 */
function notOwn(dir: string, own: Set<string>, listed: Set<string>, copy?: Copy): NotOwn {
  const found: NotOwn = { others: [], told: [] };
  // Whether a path the copy comparison follows is a folder, held first.
  const followed = (file: string) => {
    copy!.hold(file);
    return isFolder(file);
  };
  // The folders looked through so far, by identity, and how many, `dir` among them.
  const walked = new Set<string>();
  let entered = 0;
  // The names in each folder of the copy, by identity, read once: links in the copy may lead many folders here to one folder there.
  const copied = new Map<string, Set<string> | undefined>();
  // The folders the kit's own files are in, like pages for pages/home.md, found once for every folder looked through.
  const ownFolders = new Set([...own].flatMap(file => file.split('/').slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join('/'))));
  // at and copyAt: the paths of this folder and of the one by its name in the copy, each carried down from the one above it.
  // trail: the folders the copy goes through down to the one at copyAt (Trail), each asked for once and only where one is compared.
  // link: whether this folder is met through a link.
  const walk = (relative: string, at: string, copyAt: string | undefined, trail: () => Trail, depth: number, link = false) => {
    if (depth > MOST_DEPTH) throw new TooDeepError();
    // With `dir` itself among those entered, `at` is the MOST_FOLDERS-th folder in it.
    if (entered === MOST_FOLDERS) throw new TooManyError();
    entered += 1;
    const id = identity(at);
    if (id !== undefined) {
      if (walked.has(id)) throw new TwiceError(relative, link);
      walked.add(id);
    }
    const entries = readdirSync(at, { withFileTypes: true }).sort(byName);
    if (copyAt !== undefined) copy!.hold(copyAt);
    const there = copyAt === undefined ? undefined : namesIn(copyAt, copy!.deleted, copied);
    const met = new Set<string>();
    for (const entry of entries) {
      if (SYSTEM_FILES.has(entry.name) && entry.isFile()) continue;
      const name = relative ? `${relative}/${entry.name}` : entry.name;
      const full = childOf(at, entry.name);
      const inCopy = copyAt === undefined ? undefined : childOf(copyAt, entry.name);
      const back = there?.has(entry.name) && !RUN_NAME.test(entry.name) ? inCopy : undefined;
      // A folder of the copy there, which it keeps.
      const kept = () => back !== undefined && followed(back) && leftOutAs(back, trail()) === undefined;
      const inner = once((): Trail => [...trail(), copiedPath(inCopy!)]);
      if (misnamed(full, entry.name, met)) {
        found.told.push(`${entry.isDirectory() ? `${name}/` : name} (${MISNAMED})`);
      } else if (entry.isDirectory()) {
        // An own folder the copy leaves out is looked through with no copy, so only the kit's own files in it are excused.
        const keeps = kept();
        if (ownFolders.has(name) || keeps) walk(name, full, keeps ? inCopy : undefined, inner, depth + 1);
        else found.others.push(`${name}/`);
      } else if (own.has(name)) {
        continue;
      } else if (back !== undefined && sameEntry(full, back, trail, copy!)) {
        // A file that is no link, in a folder that goes with `dir` or may, as one whose identity cannot be read, comes back
        // only when the copy reads it (Copy.comesBack).
        if (entry.isFile() && (id === undefined || copy!.deleted.has(id))) copy!.comesBack.push(back);
        continue;
      } else if (entry.isSymbolicLink() && back !== undefined && followed(full) && kept()) {
        walk(name, full, inCopy, inner, depth + 1, true);
      } else if (!relative && listed.has(name)) {
        found.told.push(`${name} (${name.startsWith('.') ? DOTTED : UNNAMED})`);
      } else {
        found.others.push(name);
      }
    }
  };
  walk('', dir, copy?.folder, once((): Trail => [copiedPath(copy!.folder)]), 0);
  return found;
}

/** f's value, found at the first call only. */
function once<T>(f: () => T): () => T {
  let value: { is: T } | undefined;
  return () => (value ??= { is: f() }).is;
}

/**
 * The names in a folder of the copy, as they are written, or none when that folder is not
 * there, or goes too with the folder deleted, like one mounted from it. A folder is read once:
 * `read` keeps what each gave by its identity, so one that many links lead to costs one read.
 */
function namesIn(folder: string, deleted: Set<string>, read: Map<string, Set<string> | undefined>): Set<string> | undefined {
  const id = identity(folder);
  if (id === undefined || deleted.has(id)) return undefined;
  if (read.has(id)) return read.get(id);
  let names: Set<string> | undefined;
  try {
    names = new Set(readdirSync(folder));
  } catch {
    names = undefined;
  }
  read.set(id, names);
  return names;
}

/** A few names in words: a, a and b, or a, b, c and 2 more. */
function namesInWords(names: string[]): string {
  if (names.length > 4) return `${names.slice(0, 3).join(', ')} and ${names.length - 3} more`;
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0]!;
}

// The characters of PATH_ESCAPED (quoted.ts): every control, DEL and the line and paragraph
// separators among them, the bidi controls, the tag characters and a lone half of a surrogate pair,
// each a line break or a character that turns a line or does not show. makersmcp's own lines, like
// the Folder and Next lines and its refusals, write each in a path as its escape, so a path they
// give with one would not lead to the file: a folder named after a file, like
// musicfit-{stem:track}, takes _ for each of them in the file's name, and on the user's own machine
// a call that gives a path holding one starts nothing (unprintablePath). A zero width joiner or
// non joiner and a soft hyphen are taken here, as file names in some languages hold them; out_dir
// reads the ends of each folder name the job would make on its own (invisibleEnds).

/** What unprintablePath says a path holds, by the kind of character of PATH_ESCAPED `char` is. */
function pathHolds(char: string): string {
  if (/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/.test(char)) return 'the path holds a bidi control';
  if (/[\u{e0000}-\u{e007f}]/u.test(char)) return 'the path holds a tag character';
  if (/^\p{Cs}$/u.test(char)) return 'the path holds a lone half of a surrogate pair';
  return 'the path holds a line break or a control character';
}

/**
 * The sentence that refuses a call on the user's own machine whose path, a file's or out_dir,
 * holds a character of PATH_ESCAPED, which makersmcp's own lines, like the Folder and Next lines
 * and its refusals, would write as its escape; undefined for a call that gives no such path, in a list of files too. A
 * link, or the text a parameter takes as it is, is no path, so it is not looked at here.
 * Such a value need not name a file, as cuts given on two lines or a link with a line break in it
 * do not, and a name need not hold the character, as one at the value's end shows: so the
 * sentence asks for the value without it, and for a file or a folder renamed only where its name
 * holds it, with the parameter's own description where it takes a text, as nothingAt gives it.
 * It offers another out_dir only to a call that can take one (takesOutDir).
 */
export function unprintablePath(tool: ToolDefinition, input: Record<string, unknown>): string | undefined {
  const paths: Array<[string, number | null, string]> = [];
  for (const [name, param] of Object.entries(tool.params)) {
    const value = input[name];
    if (typeof value === 'string' && readsAsPath(name, param, value)) paths.push([name, null, value]);
    if (param.type !== 'paths' || !Array.isArray(value)) continue;
    for (const [at, item] of value.entries()) if (typeof item === 'string') paths.push([name, at + 1, item]);
  }
  if (tool.out?.flag && typeof input.out_dir === 'string') paths.push(['out_dir', null, input.out_dir]);
  for (const [key, place, value] of paths) {
    const [char] = PATH_ESCAPED.exec(value) ?? [];
    if (char === undefined) continue;
    const code = `U+${char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`;
    const name = placeWords(key, place);
    const said = `${name}: ${pathHolds(char)} (${code}), which makersmcp's own lines write as its escape, so a path they give would not lead there: `;
    if (key === 'out_dir') return `${said}${takesOutDir(tool, input) ? 'give another out_dir, or leave it out' : 'leave out_dir out'}.`;
    const param = tool.params[key]!;
    const about = param.type === 'text_or_path' ? ` ${param.description}` : '';
    return `${said}give ${name} without it, and if the name of the file or of a folder on its path holds it, ask the user to rename that one or copy the file to a path without it.${about}`;
  }
  return undefined;
}

/** What a backend called without the handler is refused with when it gives a call that takes out_dir (takesOutDir) an out_dir that is not text, like a list or an object. */
export const OUT_DIR_NOT_TEXT = 'out_dir is not text: give the folder as text, or leave out_dir out for the default folder.';

/** What a call on the user's own machine whose out_dir has white space or an invisible character at its start or end is refused with. */
export const OUT_DIR_PADDED = 'out_dir has white space or an invisible character at its start or end: give the folder without it.';

/** What a call on the user's own machine whose out_dir is BLANK is refused with. */
export const OUT_DIR_BLANK = 'out_dir has only white space or characters that do not show: give the folder, or leave out_dir out for the default folder.';

/** What a call on the user's own machine whose out_dir has a folder name that is BLANK is refused with. */
export const OUT_DIR_BLANK_NAME = 'out_dir has a folder name of only white space or characters that do not show: give the folder, or leave out_dir out for the default folder.';

/** What a call on the user's own machine whose out_dir has a folder name with white space or an invisible character at its start or end is refused with. */
export const OUT_DIR_PADDED_NAME = 'out_dir has a folder name with white space or an invisible character at its start or end: give the folder without it.';

/** What a call on the user's own machine whose out_dir has a folder name of one or two dots and characters of BLANK is refused with. */
export const OUT_DIR_DOT_NAME = 'out_dir has a folder name of one or two dots with white space or characters that do not show: give the folder, or leave out_dir out for the default folder.';

/**
 * A text of white space, as JavaScript's trim takes it off, format characters (Unicode Cf) and
 * characters that do not show alone: the code points Unicode lets a text hold without showing them
 * (as UNSEEN), like a Hangul filler or a variation selector, and the characters a font draws as
 * empty space though Unicode marks none of them white space, a format character or default
 * ignorable: the braille pattern blank, the musical null notehead, the Khitan small script filler
 * and the Egyptian hieroglyph full and half blank. The prepended concatenation marks, like U+0600
 * and U+06DD, are format characters that draw a glyph, so they are left out.
 */
const BLANK = /^(?:(?![\u0600-\u0605\u06dd\u070f\u0890\u0891\u08e2\u{110bd}\u{110cd}])[\s\p{Cf}\p{Default_Ignorable_Code_Point}\u2800\u{1d159}\u{13441}\u{13442}\u{16fe4}])+$/u;

/** Splits a folder name into graphemes, the characters a reader sees one at a time. */
const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** One variation selector, which picks the look of the character before it, as in an emoji or a Japanese name. */
const VARIATION_SELECTOR = /^[\ufe00-\ufe0f\u{e0100}-\u{e01ef}\u180b-\u180d\u180f]$/u;

/** The tag characters of a flag, as in the flags of England, Scotland and Wales, which follow U+1F3F4. */
const FLAG_TAGS = /^[\u{e0020}-\u{e007e}]+\u{e007f}$/u;

/**
 * The characters of BLANK at the end of a name, after its last character that is not of BLANK, read
 * one at a time from the end, so a long name costs no more than its end. codePointAt reads a
 * character outside the first plane, two code units, from the first of them.
 */
function tailOf(name: string): string {
  let at = name.length;
  while (at > 0) {
    const from = at > 1 && name.codePointAt(at - 2)! > 0xffff ? at - 2 : at - 1;
    if (!BLANK.test(name.slice(from, at))) break;
    at = from;
  }
  return name.slice(at);
}

/**
 * Whether a folder name that is not BLANK alone reads, or may read, as the name without its start,
 * or without its end. Its start is invisible when its first character is of BLANK, white space as
 * JavaScript's trim takes it off among them, like a zero width space before made, even where that
 * character falls in one grapheme, as Intl.Segmenter splits a name, with characters that show, as
 * U+115F does with a Hangul syllable after it and U+1160 with a final consonant: no name needs such
 * a character first. Its end is invisible when it has white space there, or its last grapheme holds
 * nothing but characters of BLANK, like made then a zero width space or a Hangul filler, and also
 * when the characters of BLANK after its last character that is not of BLANK (tailOf) are any but
 * one variation selector, which picks the look of that character, as in an emoji or a Japanese
 * name, or the tag characters of a flag right after U+1F3F4, as in the flags of England,
 * Scotland and Wales, even where they fall in the grapheme of that character: a zero width joiner
 * or non joiner there joins nothing, and a combining grapheme joiner, a Hangul filler after a
 * syllable, a second variation selector or a tag character of no flag draws nothing. A joiner there
 * makes an invisible end even after a virama or most Arabic letters, where it asks for another form
 * of the letter before it, as whether a line shows that form depends on the letter and the font;
 * the Malayalam chillus and the Bengali khanda ta have letters of their own (U+0D54 to U+0D56,
 * U+0D7A to U+0D7F and U+09CE).
 */
export function invisibleEnds(name: string): { start: boolean; end: boolean } {
  if (name === '' || BLANK.test(name)) return { start: false, end: false };
  const tail = tailOf(name);
  const tailShows = tail === '' || VARIATION_SELECTOR.test(tail)
    || (FLAG_TAGS.test(tail) && name.codePointAt(name.length - tail.length - 2) === 0x1f3f4);
  // Segmenting costs more than the rest, so it is left to a tail that may end a name, which must
  // still not be a grapheme of its own.
  return {
    start: BLANK.test([...name.slice(0, 2)][0]!),
    end: !tailShows || (tail !== '' && BLANK.test(GRAPHEMES.segment(name).containing(name.length - 1)!.segment)),
  };
}

/**
 * OUT_DIR_BLANK for a call that takes out_dir (takesOutDir) and gives one of white space and
 * characters that do not show alone (BLANK) that names a folder the job would make (madeNames),
 * else undefined: no line a person reads shows that folder's name. A folder of that name that is
 * there is taken as it is while the backend says where it saves (baseDir); without it, the name is
 * read (madeNames). A call that takes no out_dir gets buildCommand's answer. takesOutDir is asked
 * before BLANK reads the text: the out_dir of a call that takes none is not held to the cap
 * (tooLongValue), and BLANK ran V8's stack out on about 8.4 million spaces with V8's regexp
 * optimizations and about 4.2 million without, in Node 22.22.1 and 24.22.1.
 */
export function blankOutDir(tool: ToolDefinition, input: Record<string, unknown>, baseDir?: string): string | undefined {
  const given = input.out_dir;
  return typeof given === 'string' && takesOutDir(tool, input) && BLANK.test(given) && madeNames(given, baseDir).length > 0
    ? OUT_DIR_BLANK : undefined;
}

/**
 * OUT_DIR_PADDED for a call that takes out_dir (takesOutDir) and gives one that starts with the
 * name of a folder the job would make (madeNames) while it has white space at its start, as
 * JavaScript's trim takes it off, and is not white space alone, or while that name has an invisible
 * start (invisibleEnds), or likewise ends with such a name, else undefined: such a folder reads as
 * the one without it in every line a person reads, and the job would make it beside the one meant.
 * A call that takes no out_dir gets buildCommand's answer. Only the name that starts the out_dir and
 * the one that ends it are read here, each once (outDirFolders reads every name).
 */
export function paddedOutDir(tool: ToolDefinition, input: Record<string, unknown>, baseDir?: string): string | undefined {
  const given = input.out_dir;
  if (typeof given !== 'string' || !takesOutDir(tool, input)) return undefined;
  const spaced = given.trim() !== '';
  return madeNames(given, baseDir).some(({ name, starts, ends }) => {
    if (!starts && !ends) return false;
    const invisible = invisibleEnds(name);
    return (starts && ((spaced && given.trimStart() !== given) || invisible.start))
      || (ends && ((spaced && given.trimEnd() !== given) || invisible.end));
  }) ? OUT_DIR_PADDED : undefined;
}

/** Whether a folder name is one or two dots once the characters of BLANK in it are left out, and holds one. */
function isDotName(name: string): boolean {
  const shown = [...name].filter(char => !BLANK.test(char)).join('');
  return (shown === '.' || shown === '..') && shown !== name;
}

/**
 * The folder names a path gives: its parts between slashes, and on Windows, which reads a
 * backslash as a slash, between backslashes too, the empty ones left out.
 */
export function folderNames(given: string, windows = process.platform === 'win32'): string[] {
  return given.split(windows ? /[\\/]/ : '/').filter(name => name !== '');
}

/**
 * Whether a path leads to one folder from any folder it is read from: an absolute one, and on
 * Windows one with its drive or share too, as Windows reads a root alone on the drive of the
 * folder it is read from.
 */
export function namesOneFolder(given: string, windows = process.platform === 'win32'): boolean {
  const { isAbsolute, parse } = windows ? path.win32 : path.posix;
  return isAbsolute(given) && (!windows || parse(given).root.length > 1);
}

/**
 * The names of the folders the job would make for an out_dir, each with whether the text starts
 * or ends with it. buildCommand resolves out_dir from the root, from the home folder after a ~,
 * else from baseDir, and the job makes each folder of that path that is not there yet. So a folder
 * that is there is taken as it is, whatever its name, the one the job saves in too, as a person may
 * name a folder with a space first to sort it first; a name a later .. takes back names no folder
 * of that path; and the folder relative paths are read from and those above it, which makersmcp
 * sets, are never read. While baseDir is not known, a relative name's folder is not known either,
 * nor that of a name after a HOME or a root that does not lead to one folder from any folder, like a
 * relative HOME (namesOneFolder), and the name is read. An out_dir may hold many thousands of names,
 * so the walk keeps the names alone, not a path for each, and looks at the disk only down to the
 * first folder not there, as none below it is there, so its time and memory grow in proportion to
 * the length of out_dir.
 */
function madeNames(given: string, baseDir: string | undefined): Array<{ name: string; starts: boolean; ends: boolean }> {
  const home = expandHome(given) !== given;
  const rest = home ? given.slice(2) : given;
  const root = home ? '' : path.parse(rest).root;
  const parts = folderNames(rest.slice(root.length));
  // The text ends with its last name unless a slash, or on Windows a backslash, follows it.
  const last = (process.platform === 'win32' ? /[\\/]$/ : /\/$/).test(given) ? -1 : parts.length - 1;
  // The folder the names kept go in: a .. with no name left to take back moves it up. HOME may hold a . or
  // a .. or be relative, so it is resolved from baseDir, as buildCommand resolves it, and so is a root. While
  // baseDir is not known, such a start is known only when it leads to one folder from any (namesOneFolder);
  // else the walk starts from no folder, and every name is read.
  const start = home ? os.homedir() : root !== '' ? root : undefined;
  let from = start === undefined ? baseDir
    : baseDir !== undefined ? path.resolve(baseDir, start) : namesOneFolder(start) ? path.resolve(start) : undefined;
  const kept: Array<{ name: string; index: number }> = [];
  parts.forEach((name, index) => {
    if (name === '..') {
      if (kept.length > 0) kept.pop();
      else if (from !== undefined) from = path.dirname(from);
    } else if (name !== '.') {
      kept.push({ name, index });
    }
  });
  const along = (at: string) => baseDir !== undefined
    && (at === baseDir || baseDir.startsWith(at.endsWith(path.sep) ? at : `${at}${path.sep}`));
  // The folders along baseDir and those there come first on the path; the job makes the rest.
  let first = from === undefined ? 0 : kept.length;
  for (let index = 0, folder = from; folder !== undefined && index < kept.length; index += 1) {
    folder = path.join(folder, kept[index]!.name);
    if (!along(folder) && !existsSync(folder)) {
      first = index;
      break;
    }
  }
  return kept.slice(first)
    .map(({ name, index }) => ({ name, starts: index === 0 && root === '' && !home, ends: index === last }));
}

/**
 * OUT_DIR_BLANK_NAME for a call that takes out_dir (takesOutDir) and gives one where the name of a
 * folder the job would make (madeNames) is BLANK, like a Hangul filler then a slash,
 * OUT_DIR_PADDED_NAME for one where such a name has an invisible start or end (invisibleEnds), like
 * made and a space then a slash, and OUT_DIR_DOT_NAME for one where such a name is a dot name
 * (isDotName), like a dot, a zero width space and a dot, else undefined. blankOutDir reads the text
 * as a whole and paddedOutDir only its ends, and such a name can be anywhere in it: a BLANK name
 * gives a folder no line shows, a padded one a folder beside the one meant, and a dot name one a
 * line may read as the folder it is in or the one above. A call that takes no out_dir gets
 * buildCommand's answer.
 */
export function outDirFolders(tool: ToolDefinition, input: Record<string, unknown>, baseDir?: string): string | undefined {
  const given = input.out_dir;
  if (typeof given !== 'string' || !takesOutDir(tool, input)) return undefined;
  const made = madeNames(given, baseDir).map(({ name }) => name);
  const padded = (name: string) => {
    const { start, end } = invisibleEnds(name);
    return start || end;
  };
  return made.some(name => BLANK.test(name)) ? OUT_DIR_BLANK_NAME
    : made.some(padded) ? OUT_DIR_PADDED_NAME
      : made.some(isDotName) ? OUT_DIR_DOT_NAME : undefined;
}

/**
 * The cap's refusal (tooLongValue) of a list given for a parameter of one value, which takesOutDir writes as the text the kit
 * gets (readValue) where whether the call takes out_dir rests on its values (out.otherwise), else undefined. buildCommand asks
 * it before it asks takesOutDir of an out_dir that is not text, so no list is joined before the cap has counted it, and such a
 * call is told what the cap tells before what the out_dir check would tell.
 */
function writtenTooLong(tool: ToolDefinition, input: Record<string, unknown>): string | undefined {
  if (!tool.out?.flag || tool.out.otherwise === undefined) return undefined;
  const lists: Record<string, unknown> = {};
  for (const [name, param] of Object.entries(tool.params)) {
    if (!takesItems(param) && param.type !== 'boolean' && Array.isArray(input[name])) lists[name] = input[name];
  }
  return tooLongValue(tool, lists);
}

/**
 * Whether out_dir can give a call another folder, as buildCommand decides it: the tool takes a
 * folder (out.flag), and the kit does not pick its own from a file the call gives (out.otherwise),
 * as make_launch_stills given a film.json saves next to it and nowhere else. The values are read as
 * buildCommand reads them, those it leaves out left out (leftOutValue) and that of a parameter of
 * one value as the text String writes for it (readValue), so a film.json a backend called without the
 * handler gives as a list of one path is a file here too. buildCommand resolves a path from baseDir
 * first, which changes nothing fill asks: whether the value is text, and for a parameter that is
 * not a path, whether it is an address.
 */
function takesOutDir(tool: ToolDefinition, input: Record<string, unknown>): boolean {
  const out = tool.out;
  if (!out?.flag) return false;
  if (out.otherwise === undefined) return true;
  const values: Record<string, unknown> = {};
  for (const [name, param] of Object.entries(tool.params)) {
    const value = input[name];
    if (!leftOutValue(param, value)) values[name] = readValue(param, value);
  }
  return fill(out.name, tool, values) !== undefined || fill(out.otherwise, tool, values) === undefined;
}

/**
 * The parameter a folder's template takes the folder from, by its first part that names one: the parameter itself for
 * {dir:param}, {stem:param} and {param}, and for {host} the address the host is read from, as fill reads it; out_dir when
 * none does.
 */
function folderParam(template: string, tool: ToolDefinition, values: Record<string, unknown>): string {
  for (const [, fn, name] of template.matchAll(/\{(?:(dir|stem):)?(\w+)\}/g)) {
    if (!fn && name === 'host') {
      const address = Object.entries(tool.params)
        .find(([key, param]) => (param.type === 'url' || param.type === 'url_or_path') && typeof values[key] === 'string' && hostOf(values[key] as string) !== undefined);
      if (address) return address[0];
    } else if (tool.params[name] !== undefined) {
      return name;
    }
  }
  return 'out_dir';
}

/**
 * Fills {host}, {dir:param}, {stem:param} and {param}, or gives undefined. A path's value is never
 * an address here: buildCommand resolves it from baseDir, and takesOutDir, which reads it as given,
 * asks what buildCommand would fill.
 */
function fill(template: string, tool: ToolDefinition, values: Record<string, unknown>): string | undefined {
  let ok = true;
  const filled = template.replace(/\{(?:(dir|stem):)?(\w+)\}/g, (_, fn: string | undefined, name: string) => {
    if (!fn && name === 'host') {
      const host = Object.entries(tool.params)
        .filter(([, param]) => param.type === 'url' || param.type === 'url_or_path')
        .map(([key]) => values[key])
        .filter((value): value is string => typeof value === 'string')
        .map(hostOf)
        .find(part => part !== undefined);
      if (host === undefined) ok = false;
      return host ?? '';
    }
    const value = values[name];
    if (typeof value !== 'string' || (fn && tool.params[name]?.type !== 'path' && isUrl(value))) {
      ok = false;
      return '';
    }
    if (fn === 'dir') return path.dirname(value);
    // A folder's name has no ending to leave out: a check of reframekit-talk-12s-27.5s is named after all of it.
    if (fn === 'stem') return path.basename(value, isFolder(value) ? '' : path.extname(value)).replace(PATH_ESCAPED_ALL, '_');
    return value;
  });
  return ok ? filled : undefined;
}

/** A time as a kit reads one: seconds like 30 or 30.5s, or a player's time like 1:05 or 1:02:05.5. */
const TIME = /^(?:(?:(\d+):)?(\d+):)?(\d+(?:\.\d+)?)(s?)$/i;

/**
 * What a folder's name ends with for the part of a file a run is of (OutDefinition.part), as reframekit names one itself:
 * -12m30s-13m15s, -0s-20.5s for a part that has no beginning given and -1m-end for one that has no end. A side the call does not give
 * is that of the plan it gives (partOf), as the kit takes it from there. A `part` of one parameter says where it begins alone:
 * -12m30s. Nothing for the whole file, nor for a time that is none, which the kit refuses before it saves anything.
 */
function partOfName({ part, partOf }: OutDefinition, values: Record<string, unknown>): string {
  if (part === undefined) return '';
  const given = part.map(name => (values[name] === undefined ? undefined : timeGiven(String(values[name]).trim()) ?? NaN));
  const planned = part.length === 2 && partOf !== undefined && given.includes(undefined) ? partPlanned(values[partOf], part) : [];
  const [from = 0, to = Infinity] = given.map((time, i) => time ?? planned[i]);
  if (Number.isNaN(from + to) || (from === 0 && to === Infinity)) return '';
  return `-${timeInName(from)}${part.length === 1 ? '' : `-${to === Infinity ? 'end' : timeInName(to)}`}`;
}
/** The seconds of a time given as text, to the millisecond a kit keeps, or undefined where it is no time. */
function timeGiven(value: string): number | undefined {
  const [, hours, minutes, seconds, unit] = TIME.exec(value) ?? [];
  if (seconds === undefined || (minutes !== undefined && unit)) return undefined;
  return toMillisecond(Number(hours ?? 0) * 3600 + Number(minutes ?? 0) * 60 + Number(seconds));
}
const toMillisecond = (seconds: number): number => Math.round(seconds * 1000) / 1000;
function timeInName(time: number): string {
  const [h, m, s] = [Math.floor(time / 3600), Math.floor((time % 3600) / 60), toMillisecond(time % 60)];
  return `${h ? `${h}h` : ''}${m ? `${m}m` : ''}${s || !(h || m) ? `${s}s` : ''}`;
}

/** The most bytes of a plan read for its part: a plan of an hour of video with 220 shots has 838 KB. */
const MOST_PLAN_BYTES = 16 * 1024 * 1024;
/**
 * The part a plan was made for, by the two numbers its file holds under the names of `part`, as a crop.json says from and to: each
 * undefined where it holds none, and the end where it is that of the whole file, the plan's duration. None for a file that cannot be
 * read or is no plan, which the kit says itself, and for one past MOST_PLAN_BYTES.
 */
function partPlanned(file: unknown, part: readonly [string, string]): Array<number | undefined> {
  if (typeof file !== 'string') return [];
  let bytes: Buffer | null | undefined;
  try {
    bytes = readBounded(file, MOST_PLAN_BYTES);
  } catch {
    return [];
  }
  if (!bytes) return [];
  const [from, to, duration = Infinity] = numbersAt(bytes, [...part, 'duration']);
  const time = (seconds: number | undefined) => (seconds !== undefined && seconds >= 0 ? toMillisecond(seconds) : undefined);
  // Two times closer than this are one to the kit, which keeps them to the millisecond.
  return [time(from), to !== undefined && to < duration - 0.0015 ? time(to) : undefined];
}

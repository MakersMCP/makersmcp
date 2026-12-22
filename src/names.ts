// How long a path and a name in it may be, in makersmcp's words, where Node says ENAMETOOLONG or no more than that nothing is there.
//
// Linux takes a path of 4,095 bytes, PATH_MAX counting the NUL that ends one, and macOS one of 1,023. How long a name may be is for the
// disk it is on to say: most of Linux's take 255 bytes, eCryptfs 143, and NTFS 255 characters as UTF-16 counts them, on Linux too, so a
// folder named with 99 Japanese letters, 297 bytes, is one on a Windows disk and none on ext4. A name of more than 255 such characters
// is refused by its form, as the kits refuse it, before anything looks at it (nameTooLong), and what not every system or disk takes is
// asked of its own before a job starts, the whole path and then each name (pastDisk). Only a name still to be made or looked for is
// held so: a folder that is there has names its disk took, the one makersmcp starts in among them.
import { existsSync, lstatSync } from 'node:fs';
import path from 'node:path';

/** The most bytes of a path Linux takes. */
export const PATH_MOST = 4095;
/** The most characters of a name makersmcp and the kits take, as UTF-16 counts them, NTFS's most, and the most bytes most of Linux's disks take. */
export const NAME_MOST = 255;
/** The bytes of a whole path, macOS's most, and of a name, eCryptfs's most, within which no system and no disk is asked. */
export const PATH_LEAST = 1023;
const NAME_LEAST = 143;

/** What is too long in a path: why, in words that follow what the path is called, and whether its whole path or a name in it is to be shorter. */
export interface TooLong {
  why: string;
  shorter: 'path' | 'name';
}

const many = (count: number) => count.toLocaleString('en-US');
const bytesOf = (text: string) => Buffer.byteLength(text, 'utf8');

/** Whether `file`, a whole path, is longer than any path Linux takes, by its form alone. */
export function pathTooLong(file: string): TooLong | undefined {
  const bytes = bytesOf(file);
  return bytes > PATH_MOST ? { why: `is ${many(bytes)} bytes as a whole path, longer than the ${many(PATH_MOST)} a path may have`, shorter: 'path' } : undefined;
}

/** The names of `file`, a whole path, past those it shares with the folder `along` from the root down, in order. */
function namesPast(file: string, along: string): string[] {
  const names = file.split(path.sep);
  const shared = along.split(path.sep);
  let at = 0;
  while (at < names.length && names[at] === shared[at]) at += 1;
  return names.slice(at).filter(name => name !== '');
}

/**
 * The nearest folder on the way to `file` that the system finds, `file` itself where it is there. It is looked for from the root
 * down to the first that is not there, as nothing below it can be, so a path of many thousands of names costs a call for each folder
 * that is there, not one for each name.
 */
export function nearestThere(file: string): string {
  let at = path.parse(file).root;
  for (const name of namesPast(file, at)) {
    const next = path.join(at, name);
    if (!existsSync(next)) break;
    at = next;
  }
  return at;
}

/**
 * Whether `file`, a whole path, holds a name longer than a disk takes, by its form alone. The names it shares with `along`, the folder makersmcp
 * starts in or the nearest one that is there, are not the call's and are not held.
 */
export function nameTooLong(file: string, along: string): TooLong | undefined {
  const long = namesPast(file, along).find(name => name.length > NAME_MOST);
  return long === undefined ? undefined : { why: `holds a name of ${many(long.length)} characters, as UTF-16 counts them, more than the ${NAME_MOST} a disk takes in one name`, shorter: 'name' };
}

/** Whether the system says a path is too long for it, or a name in it for its disk. */
function tooLongAt(file: string): boolean {
  try {
    lstatSync(file, { throwIfNoEntry: false });
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENAMETOOLONG';
  }
}

/**
 * Whether the system takes no path as long as `file`, or the disk it would be on no name in it, as they say themselves: lstat
 * answers ENAMETOOLONG where a mkdir or an open would, with nothing made. It answers the same for both, so the whole path is asked
 * first, as a path as long but of names of one dot, which stand for the nearest folder that is there, and a long path is never told
 * as a name too long. Then each name of `file` that is not there yet and that not every disk takes (NAME_LEAST) is asked for right
 * under that folder, as lstat of the whole path stops at the first folder that is not there and looks at no name after it. The names
 * `file` shares with `along` are not the call's and are not held (nameTooLong). What a kit makes in a folder it saves in is not
 * counted: the kit asks about its own names before any work, and its bound of the folder (out.most) leaves more than they take.
 */
export function pastDisk(file: string, along: string): TooLong | undefined {
  const long = (names: string[]) => names.filter(name => bytesOf(name) > NAME_LEAST);
  const own = long(namesPast(file, along));
  const bytes = bytesOf(file);
  if (!own.length && bytes <= PATH_LEAST) return undefined;
  const there = nearestThere(file);
  const more = bytes - bytesOf(there);
  if (bytes > PATH_LEAST && tooLongAt(`${there}${`${path.sep}.`.repeat(more >> 1)}${path.sep.repeat(more % 2)}`)) {
    return { why: `is ${many(bytes)} bytes as a whole path, longer than the system takes`, shorter: 'path' };
  }
  const missing = long(namesPast(file, there));
  // Both are the last names of the path, so the fewer of them are those of the call that are not there.
  const name = (missing.length < own.length ? missing : own).find(each => tooLongAt(path.join(there, each)));
  return name === undefined ? undefined : { why: `holds a name of ${many(bytesOf(name))} bytes, longer than its disk takes in one name`, shorter: 'name' };
}

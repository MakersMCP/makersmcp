// How long a path and a name in it may be, in makersmcp's words, where Node says ENAMETOOLONG or no more than that nothing is there.
//
// Linux takes a path of 4,095 bytes, PATH_MAX counting the NUL that ends one. How long a name may be is for the disk it is on to say:
// most of Linux's take 255 bytes, eCryptfs 143, and NTFS 255 characters as UTF-16 counts them, on Linux too, so a folder named with
// 99 Japanese letters, 297 bytes, is one on a Windows disk and none on ext4. No disk takes more than 255 such characters, so a name
// past them is refused by its form, before anything looks at it (nameTooLong), and one within them that not every disk takes is asked
// of its own before a job starts (nameNotTaken). Only a name still to be made or looked for is held so: a folder that is there has
// names its disk took, the one makersmcp starts in among them.
import { existsSync, lstatSync } from 'node:fs';
import path from 'node:path';

/** The most bytes of a path Linux takes. */
export const PATH_MOST = 4095;
/** The most characters of a name any disk takes, as UTF-16 counts them, and the most bytes most of Linux's take. */
export const NAME_MOST = 255;
/** The most bytes of a name every disk takes, eCryptfs's most: a name within them is asked of none. */
const NAME_LEAST = 143;

const many = (count: number) => count.toLocaleString('en-US');
const bytesOf = (text: string) => Buffer.byteLength(text, 'utf8');

/** Why no file can be at `file`, a whole path, for its length, in words that follow what it is called, or nothing. */
export function pathTooLong(file: string): string | undefined {
  const bytes = bytesOf(file);
  return bytes > PATH_MOST ? `is ${many(bytes)} bytes as a whole path, longer than the ${many(PATH_MOST)} a path may have` : undefined;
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
 * Why no disk takes a name of `file`, a whole path, by its form alone, in words that follow what the path is called, or nothing. The
 * names `file` shares with `along`, the folder makersmcp starts in or the nearest one that is there, are not the call's and are not
 * held.
 */
export function nameTooLong(file: string, along: string): string | undefined {
  const long = namesPast(file, along).find(name => name.length > NAME_MOST);
  return long === undefined ? undefined : `holds a name of ${many(long.length)} characters, as UTF-16 counts them, more than the ${NAME_MOST} any disk takes in one name`;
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
 * Whether the disk of the folder `there` takes no name as long as `name`. lstat asks it, with nothing made: the system answers
 * ENAMETOOLONG where a mkdir would. It answers so too where the path is what it does not take, as macOS takes none of 1,024 bytes, and
 * then a path as long of names of one dot, `there` itself, gets the same answer: the name is not why.
 */
function notTaken(there: string, name: string): boolean {
  const at = path.join(there, name);
  return tooLongAt(at) && !tooLongAt(`${there}${`${path.sep}.`.repeat(Math.ceil((bytesOf(at) - bytesOf(there)) / 2))}`);
}

/**
 * Why the disk `file`, a whole path, would be on takes no file or folder of a name in it, in words that follow what the path is
 * called, or nothing. Each name of `file` that is not there yet and that not every disk takes (NAME_LEAST) is asked for right under
 * the nearest folder that is there, as lstat of the whole path stops at the first folder that is not and looks at no name after it.
 * The names `file` shares with `along` are not the call's and are not held (nameTooLong).
 */
export function nameNotTaken(file: string, along: string): string | undefined {
  const long = (names: string[]) => names.filter(name => bytesOf(name) > NAME_LEAST);
  const own = long(namesPast(file, along));
  if (!own.length) return undefined;
  const there = nearestThere(file);
  const missing = long(namesPast(file, there));
  // Both are the last names of the path, so the fewer of them are those of the call that are not there.
  const name = (missing.length < own.length ? missing : own).find(each => notTaken(there, each));
  return name === undefined ? undefined : `holds a name of ${many(bytesOf(name))} bytes, longer than its disk takes in one name`;
}

import { randomUUID } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readdirSync, readSync, realpathSync, type BigIntStats, type Stats } from 'node:fs';
import path from 'node:path';
import { ArgumentError, MissingFileError, buildCommand, expandHome, folderPath, givesOneOf, kitGets, relativePath, type BuiltCommand, type GivenFile } from './args.js';
import { kitRefusal, type JudgementOptions } from './judge.js';
import {
  NotStartedError,
  type AvailableKit,
  type JobDoc,
  type JobFile,
  type JobView,
  type KitBackend,
  type SetupOptions,
  type StartRequest,
  type UnavailableKit,
  type WaitOptions,
} from './backend.js';
import { FolderBusyError, JobManager, launcherProblem, within, type Job } from './jobs.js';
import { docFile, docNames, isInstalled, resolveKit, type DocEntry, type InstalledKit, type KitDefinition, type MissingKit, type PictureEntry, type ToolDefinition } from './kits.js';
import { addLogin, LOGIN_KITS, LOGIN_SETTING, LoginError, siteLogins } from './logins.js';
import { folderLengthProblem, kitEnvironment, PROGRAM_PLACES, settingProblems, settingsRead, setupReport } from './setup.js';
import { nearestThere, PATH_MOST } from './names.js';
import { askedPictures, COPIES_MS, makeCopies, noneShown, pictureEntries, picturesRoom, READ_MOST, type AskedPicture, type Shown } from './pictures.js';
import { shownPath } from './quoted.js';

/** The most files a job lists in `files`. */
export const MAX_FILES = 200;
// Entries looked at in one listing, so a folder that holds a whole project stays quick.
export const MAX_ENTRIES = 20_000;
// Some file systems keep the time a file changed to the second, or to two.
const MTIME_SLACK_MS = 2000;
const MAX_DOC_CHARS = 40_000;
// The most of a doc that is read: more bytes than MAX_DOC_CHARS characters take, so a longer doc is still cut.
const MAX_DOC_BYTES = 4 * MAX_DOC_CHARS;
// Windows has neither: there a doc is checked for a link before it is opened.
const NOFOLLOW = constants.O_NOFOLLOW ?? 0;
const NONBLOCK = constants.O_NONBLOCK ?? 0;
const HEAD_LINES = 5;
const TAIL_LINES = 30;

/** Never listed: hidden files and folders, like .git and a kit's .work- folders, and node_modules. */
function skipped(name: string): boolean {
  return name.startsWith('.') || name === 'node_modules';
}

/** Whether `target` is `root` or inside it, as both are written. */
function contains(root: string, target: string): boolean {
  const relative = relativePath(root, target);
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

/**
 * A folder with its links resolved as the system resolves them, by its own realpath, or nothing
 * when it is not there: realpathSync reads a .. in a link's target by its text, where the system
 * takes the folder above the one the target reached. Any other error is thrown, as it does not say
 * that nothing is there: the system follows a link into folders whose own path is longer than it
 * takes, and gives no path for them (ENAMETOOLONG).
 */
function resolved(folder: string): string | undefined {
  try {
    return realpathSync.native(folder);
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === 'ENOENT' || code === 'ENOTDIR') return undefined;
    throw error;
  }
}

/** Why the system would not make a folder, in makersmcp's own words, by the error's code, never its raw message. */
function cannotMake(error: unknown): string {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  if (code === 'EACCES' || code === 'EPERM') return 'makersmcp may not make a folder there';
  if (code === 'EROFS') return 'the disk it is on takes no writes';
  if (code === 'ENOSPC' || code === 'EDQUOT') return 'the disk has no room left';
  if (code === 'ENOTDIR' || code === 'EEXIST') return 'a file stands where it or a folder above it would be';
  if (code === 'ENAMETOOLONG') return 'its path, or a name in it, is longer than the system takes';
  return `the system would not make it${typeof code === 'string' && /^E[A-Z]+$/.test(code) ? ` (${code})` : ''}`;
}

/**
 * Makes `dir`, with each folder above it that is not there. The first of them is made by itself: where the system answers ENOENT for a
 * folder in one that is there, as it does in /proc, Node's recursive mkdir asks for the one above, is told that it is there, and asks
 * again for good.
 */
function makeFolder(dir: string): void {
  const there = nearestThere(dir);
  if (there !== dir) {
    try {
      mkdirSync(path.join(there, relativePath(there, dir).split(path.sep)[0]!));
    } catch (error) {
      // One another process made meanwhile, or a link that leads nowhere, is left to the call below.
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
  mkdirSync(dir, { recursive: true });
}

/**
 * Makes the folder the kits save in (makeFolder), or `made`, the one above it, alone. Why it cannot be made is said in makersmcp's own
 * words, never the system's raw ones.
 */
function makeBase(baseDir: string, made = baseDir): void {
  try {
    makeFolder(made);
  } catch (error) {
    throw new NotStartedError(
      `Cannot make ${shownPath(baseDir)}, the folder the kits save in: ${cannotMake(error)}. Set --out or MAKERSMCP_OUT to a folder you can write to.`,
    );
  }
}

/** What a folder reader could not read of what a kit saved: how many entries, and the first, with why, and whether that was the way its links lead (resolved). */
export interface Unread {
  count: number;
  first?: { path: string; code: string | undefined; followed?: boolean };
}

/** Notes an entry the reader could not read, but for one gone since its folder was read, as a lock file or a work file is. */
function noteUnread(unread: Unread | undefined, full: string, error: unknown, followed = false): void {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  if (!unread || code === 'ENOENT') return;
  unread.count += 1;
  unread.first ??= { path: full, code, ...(followed ? { followed } : {}) };
}

/**
 * What a result says of the entries makersmcp could not read in a folder a kit saved in, in its own words, or nothing: how many,
 * the first by its path, and why, a path past the bytes a path may have among the reasons, as a folder a kit saved in at 4,087
 * bytes or more holds such files.
 */
export function unreadWords(unread: Unread | undefined): string | undefined {
  if (!unread?.count || !unread.first) return undefined;
  const { path: first, code, followed } = unread.first;
  const bytes = Buffer.byteLength(first, 'utf8');
  const long = (than: string) => `its path is ${bytes.toLocaleString('en-US')} bytes, longer than the ${than}`;
  const why = bytes > PATH_MOST ? long(`${PATH_MOST.toLocaleString('en-US')} a path may have`)
    : code === 'ENAMETOOLONG' ? (followed ? 'its path, each link on it followed, is longer than the system takes' : long('system takes'))
      : code === 'EACCES' || code === 'EPERM' ? 'makersmcp may not read it' : `the system would not read it${code ? ` (${code})` : ''}`;
  const many = unread.count === 1 ? 'an entry' : `${unread.count.toLocaleString('en-US')} entries`;
  return `makersmcp could not read ${many} of what the kit saved, so the files above may not be all of them: ${shownPath(first)}, as ${why}.`;
}

/**
 * Visits each file in a folder, a folder's own files in name order before the files in its
 * subfolders, with its path relative to the folder and what the disk says of it, until
 * `visit` returns false. Hidden files and node_modules are left out, and so are links, and
 * no folder is entered through one. With `within`, for a folder a kit wrote under confine,
 * a folder that leads out of `within`, like one a kit swapped for a link, is not looked
 * in: given such a folder, it visits nothing. One of which the system does not say where it
 * leads (resolved) is not looked in either, and noted as unread. Gives whether it looked at
 * every entry, which it does not when there are more than MAX_ENTRIES: it stops at the one
 * past them.
 */
function eachFile(folder: string, within: string | undefined, visit: (relative: string, stat: Stats) => boolean, unread?: Unread): boolean {
  // Where a folder leads as the system says, or nothing where it is not there or the system does not say, which is noted.
  const leads = (dir: string): string | undefined => {
    try {
      return resolved(dir);
    } catch (error) {
      noteUnread(unread, dir, error, true);
      return undefined;
    }
  };
  const root = within === undefined ? undefined : leads(within);
  if (within !== undefined && root === undefined) return true;
  const queue = [folder];
  let seen = 0;
  while (queue.length) {
    const dir = queue.shift()!;
    if (root !== undefined) {
      const real = leads(dir);
      if (real === undefined || !contains(root, real)) continue;
    }
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch (error) {
      // A folder that cannot be read, as one past the bytes a path may have, is noted (unreadWords); one gone is not.
      noteUnread(unread, dir, error);
      continue;
    }
    const sorted = entries.filter(entry => !skipped(entry.name)).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of sorted) {
      if (++seen > MAX_ENTRIES) return false;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        queue.push(full);
        continue;
      }
      if (!entry.isFile()) continue;
      let stat;
      try {
        // Not stat: a file swapped for a link since the folder was read is a link here, and left out.
        stat = lstatSync(full);
      } catch (error) {
        // Gone since the folder was read, like a lock file or a kit's work file, or not to be read, as a file whose path is
        // longer than a path may have, which is noted (unreadWords).
        noteUnread(unread, full, error);
        continue;
      }
      if (stat.isFile() && !visit(relativePath(folder, full), stat)) return true;
    }
  }
  return true;
}

/**
 * What a file is as the disk tells it, its number on the disk, its size and the times it
 * was written and changed, to tell whether a job wrote it.
 */
function stampOf(stat: Stats): string {
  return `${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
}

/** The files a folder holds as a job starts, by their path in it, to tell the files the job saves or changes there. */
export interface FolderStamps {
  stamps: Map<string, string>;
  /** Whether every file was stamped: not when the folder holds more than MAX_ENTRIES entries. */
  complete: boolean;
}

/** What each file in a folder is now, as listFiles looks at them. */
export function folderStamps(folder: string, within?: string): FolderStamps {
  const stamps = new Map<string, string>();
  const complete = eachFile(folder, within, (relative, stat) => {
    stamps.set(relative, stampOf(stat));
    return true;
  });
  return { stamps, complete };
}

/**
 * The files in a folder, relative to it, at most MAX_FILES: a folder's own files in name
 * order before the files in its subfolders. With `before`, the folder's files as a job
 * started (folderStamps), only the files that are new or that changed since, which are the
 * files the job saved, whatever the folder held before; a file with no stamp in a folder
 * too large to stamp whole counts only when it changed after `since`, the job's start.
 * With `since` alone, only the files changed from then on. Links are left out, and no
 * folder is entered through one. With `within`, for a folder a kit wrote under confine, a
 * folder that leads out of `within`, like one a kit swapped for a link, is not looked in:
 * given such a folder, it lists nothing.
 */
export function listFiles(folder: string, since?: number, within?: string, before?: FolderStamps, unread?: Unread): JobFile[] {
  const files: JobFile[] = [];
  const old = (stat: Stats) => since !== undefined && stat.mtimeMs < since - MTIME_SLACK_MS;
  eachFile(folder, within, (relative, stat) => {
    const was = before?.stamps.get(relative);
    const unchanged = before === undefined ? old(stat) : was !== undefined ? was === stampOf(stat) : !before.complete && old(stat);
    if (!unchanged) files.push({ path: relative, bytes: stat.size });
    return files.length < MAX_FILES;
  }, unread);
  return files;
}

/**
 * Whether the file opened, `opened`, is `file` as reached from `within` through folders
 * and no link: each step on the way a folder itself, and the file at the end that very
 * file, which still has one name. A folder on the way swapped for a link fails the first
 * check while it is one, and the second once it is swapped back. A look by the name gives
 * no disk (0) where Node 22.12 to 22.16, 24.0 and 24.1 run on Windows 11, and one at the
 * open file does: there the file's number tells alone.
 */
function reachedFrom(within: string, file: string, fd: number, opened: BigIntStats): boolean {
  if (!contains(within, file)) return false;
  const steps = relativePath(within, file).split(path.sep);
  let at = within;
  for (const [i, step] of steps.entries()) {
    at = path.join(at, step);
    const stat = lstatSync(at, { bigint: true });
    if (i < steps.length - 1 ? !stat.isDirectory() : stat.ino !== opened.ino || (stat.dev !== opened.dev && stat.dev !== 0n)) return false;
  }
  return fstatSync(fd, { bigint: true }).nlink === 1n;
}

/**
 * What a file a kit saved holds, its first `most` bytes or, with `whole`, nothing where it has more, or nothing when it is not a
 * file to read. A kit wrote the folder, and it may run as another user than this process: the file is opened without following a
 * link, which could lead to a file only this process's user may read, and without waiting on a fifo, which would hold this
 * process. It is read only when it is a regular file with one name, since a second name, a hard link, makes it a file of
 * elsewhere too, and with `within` only when it is reached from there through folders and no link.
 */
function readSaved(file: string, within: string | undefined, most: number, whole = false): Uint8Array<ArrayBuffer> | undefined {
  let fd: number;
  try {
    if (!NOFOLLOW && lstatSync(file).isSymbolicLink()) return undefined;
    fd = openSync(file, constants.O_RDONLY | NOFOLLOW | NONBLOCK);
  } catch {
    return undefined;
  }
  try {
    const stat = fstatSync(fd, { bigint: true });
    if (!stat.isFile() || stat.nlink !== 1n) return undefined;
    if (within !== undefined && !reachedFrom(within, file, fd, stat)) return undefined;
    if (whole && stat.size > most) return undefined;
    const bytes = new Uint8Array(Number(stat.size < most ? stat.size : most));
    let length = 0;
    while (length < bytes.length) {
      const read = readSync(fd, bytes, length, bytes.length - length, length);
      if (read === 0) break;
      length += read;
    }
    return bytes.subarray(0, length);
  } catch {
    return undefined;
  } finally {
    closeSync(fd);
  }
}

/** A doc's text, as far as a doc is read, or nothing when it is not a file to read (readSaved). */
function readDoc(file: string, within?: string): string | undefined {
  const bytes = readSaved(file, within, MAX_DOC_BYTES);
  return bytes && Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('utf8');
}

/**
 * The kit's notes in a folder, by name or as a tool's docs entries, cut at MAX_DOC_CHARS
 * each, the most one result shows of all its docs together (results.ts shares that among
 * them). A doc that is not a regular file with one name, like a link, a fifo or a hard
 * link, is left out as a missing one is, and so is one not reached from `within` through
 * folders, when that is given (readDoc), and an entry that names no file the way a kit
 * file names one (docFile).
 */
export function readDocs(folder: string, entries: Array<string | DocEntry> = [], within?: string): JobDoc[] {
  const docs: JobDoc[] = [];
  for (const entry of Array.isArray(entries) ? entries : []) {
    const name = docFile(entry);
    if (name === undefined) continue;
    const file = path.join(folder, name);
    const text = readDoc(file, within);
    if (text === undefined) continue;
    docs.push(text.length > MAX_DOC_CHARS
      ? { name, text: text.slice(0, MAX_DOC_CHARS), more: file }
      : { name, text });
  }
  return docs;
}

function tail(text: string, lines = TAIL_LINES): string {
  return text.trim().split(/\r?\n/).slice(-lines).join('\n');
}

/**
 * What a failed kit said on stderr, for the agent. An argument error (exit code 2) gives
 * its reason first and the kit's usage after it: the reason is kept, the usage is not.
 * A long log keeps its first lines and its last ones, where an error usually is. The blank
 * lines at its start and end go in one cut, as a kit may print many thousands of them.
 */
export function failureText(stderr: string, exitCode: number | null): string {
  let lines = stderr.split(/\r?\n/);
  if (exitCode === 2) {
    const usage = lines.findIndex(line => /^Usage:/.test(line));
    if (usage > 0 && lines.slice(0, usage).some(line => line.trim())) lines = lines.slice(0, usage);
  }
  let start = 0;
  let end = lines.length;
  while (start < end && !lines[start]!.trim()) start += 1;
  while (end > start && !lines[end - 1]!.trim()) end -= 1;
  lines = lines.slice(start, end);
  if (lines.length > HEAD_LINES + TAIL_LINES + 1) {
    const cut = lines.length - HEAD_LINES - TAIL_LINES;
    lines = [...lines.slice(0, HEAD_LINES), `(${cut} more lines)`, ...lines.slice(-TAIL_LINES)];
  }
  return lines.join('\n');
}

/**
 * The settings a tool's run reads its programs from: those of the programs it runs (its needs,
 * else its kit's), and those of each kit it runs, like easybrandkit for a plan of launch-film,
 * unless the call gives a file by one of the tool's usesUnless, like a plan given brand, which
 * copies that brand kit and runs no easybrandkit. `given` are the files the call gives
 * (buildCommand).
 */
function toolSettings(kit: KitDefinition, tool: ToolDefinition, installed: Map<string, InstalledKit>, given: readonly GivenFile[]): string[][] {
  const lists = settingsRead(kit.kit, tool.needs ?? kit.needs);
  if (givesOneOf(tool.usesUnless, given)) return lists;
  for (const used of Object.values(tool.uses ?? {})) {
    const other = installed.get(used)?.definition;
    if (other) lists.push(...settingsRead(other.kit, other.needs));
  }
  return lists;
}

/**
 * Whether a running job was started by a call identical to this one: the same tool, run with the same arguments and, for a
 * kit whose input is params, the same line on its stdin, as every call of such a kit has the same arguments, --params -.
 */
function sameCall(job: Job, tool: ToolDefinition, command: Pick<BuiltCommand, 'args' | 'stdin'> | undefined): boolean {
  const { spec } = job;
  if (command === undefined || spec.tool !== tool.name || spec.stdin !== command.stdin) return false;
  const { args } = command;
  return spec.args.length === args.length && spec.args.every((arg, i) => arg === args[i]);
}

/** The refusal of a call that an identical call's running job answers. */
function sameCallRefusal({ job, message }: FolderBusyError, tool: ToolDefinition): NotStartedError {
  return new NotStartedError(
    `${message}. That is the job an identical call started ${job.elapsedSeconds} s ago: wait for it with wait_for_job (job_id ${job.id}), and do not call ${tool.name} again for it.`,
    job.id,
  );
}

/**
 * A call refused while a running job writes in a folder it would save in or read from. A job
 * an identical call started (`command`, its arguments and stdin as the kit would get them) is
 * this call's own, so it is told to wait for that one, and never offered another out_dir, which
 * would start the same work twice. Otherwise another out_dir helps only a call that can take one
 * (`movable`), and only when it reads no file that job may still change: not one whose folder
 * follows a file it gave, nor a check of a film a render is still making.
 */
function busyRefusal(error: FolderBusyError, tool: ToolDefinition, movable: boolean, command?: Pick<BuiltCommand, 'args' | 'stdin'>): NotStartedError {
  const { job } = error;
  if (sameCall(job, tool, command)) return sameCallRefusal(error, tool);
  const then = movable && !error.reads
    ? `Wait for it with wait_for_job (job_id ${job.id}), or give another out_dir.`
    : `Wait for it with wait_for_job (job_id ${job.id}), then call ${tool.name} again.`;
  return new NotStartedError(`${error.message}. ${then}`, job.id);
}

/** What a job that ended done or was canceled saved in its folder, and a done one's notes there, as they were when it ended. */
interface Saved {
  files: JobFile[];
  docs: JobDoc[];
  /** What makersmcp could not read of them (unreadWords). */
  unread?: string;
}

const SAVED = new WeakMap<Job, Saved>();

/**
 * Keeps, as the job ends done, the files it saved or changed in its folder against what the
 * folder held as it started (`before`), and its docs, so every later view of it gives that
 * job's own result, even after a later job saved in that folder or in one inside it. A canceled
 * job's files are kept too: a kit puts them in place at its end, and the stop may come after
 * that. Not a canceled job's of a launcher, whose kit may still be ending (Job.cancel). With `pictures`,
 * those the call's answer shows are read then too, and their copies are begun.
 */
function keepSaved(job: Job, before: FolderStamps | undefined, pictures: readonly PictureEntry[]): void {
  const keep = () => {
    const { spec } = job;
    const done = job.status === 'done';
    if (!spec.folder || !(done || (job.status === 'canceled' && !spec.launcher))) return;
    try {
      const unread: Unread = { count: 0 };
      const files = listFiles(spec.folder, job.startedAt, spec.within, before, unread);
      const words = unreadWords(unread);
      SAVED.set(job, { files, docs: done ? readDocs(spec.folder, spec.docs, spec.within) : [], ...(words ? { unread: words } : {}) });
      if (done && pictures.length) keepPictures(job, spec.folder, askedPictures(pictures, files));
    } catch {
      // A view then lists the folder as it is (viewJob).
    }
  };
  if (job.status === 'running') job.once('end', keep);
  else keep();
}

/** The copies of a done job's pictures, as far as they are made, and when no more are made. */
interface Copies {
  shown: Shown;
  made: Promise<void>;
}

const COPIES = new WeakMap<Job, Copies>();

/** Reads the pictures a job's answer shows, before a later run can write over them, and has their copies made (makeCopies). */
function keepPictures(job: Job, folder: string, asked: AskedPicture[]): void {
  if (!asked.length) return;
  let room = picturesRoom();
  const read = asked.map(entry => {
    const bytes = entry.copied ? readSaved(path.join(folder, entry.file), job.spec.within, Math.min(READ_MOST, room), true) : undefined;
    room -= bytes?.length ?? 0;
    return { ...entry, ...(bytes ? { bytes } : {}) };
  });
  // A worker thread starts in no folder that is gone, as the judge of a call does not.
  leaveGoneFolder(job.spec.cwd);
  const copies: Copies = { shown: noneShown(asked), made: Promise.resolve() };
  copies.made = makeCopies(read).then(shown => {
    copies.shown = shown;
  });
  COPIES.set(job, copies);
}

/** The view of a job with the copies of its pictures, waited for until `until`, a time as Date.now() gives it, or the call's end. */
async function withPictures(job: Job, view: JobView, until: number, signal?: AbortSignal): Promise<JobView> {
  const copies = view.status === 'done' ? COPIES.get(job) : undefined;
  if (!copies) return view;
  let over: () => void;
  const late = new Promise<void>(resolve => {
    over = resolve;
  });
  const timer = setTimeout(over!, Math.max(0, until - Date.now()));
  signal?.addEventListener('abort', over!, { once: true });
  if (signal?.aborted) over!();
  await Promise.race([copies.made, late]);
  clearTimeout(timer);
  signal?.removeEventListener('abort', over!);
  const { pictures, left } = copies.shown;
  return { ...view, ...(pictures.length ? { pictures: [...pictures] } : {}), ...(left.length ? { left: [...left] } : {}) };
}

/** A job of this machine as the tools show it. */
export function viewJob(job: Job): JobView {
  const { spec } = job;
  const view: JobView = {
    id: job.id,
    kit: spec.kit,
    tool: spec.tool,
    title: spec.title,
    status: job.status,
    ...(spec.check ? { check: true } : {}),
    exitCode: job.exitCode,
    elapsedSeconds: job.elapsedSeconds,
    ...(spec.folder ? { folder: spec.folder } : {}),
    ...(spec.inputs && Object.keys(spec.inputs).length ? { inputs: spec.inputs } : {}),
    ...(spec.given?.length ? { given: spec.given } : {}),
    ...(spec.skipped !== undefined ? { skipped: spec.skipped } : {}),
    // A failed kit's last line is often the end of its usage text: the failure says what went wrong.
    ...(job.lastLine && job.status !== 'failed' ? { lastLine: job.lastLine } : {}),
  };
  if (job.status === 'failed') {
    view.failure = [failureText(job.stderr, job.exitCode), tail(job.stdout, 10)].filter(Boolean).join('\n\n');
  }
  const kept = job.status === 'canceled' ? SAVED.get(job) : undefined;
  if (kept) {
    view.files = [...kept.files];
    if (kept.unread) view.unread = kept.unread;
  }
  if (job.status === 'done') {
    // What the kit said at the end: its summary on stdout, or its last lines when it writes only to stderr.
    view.summary = job.stdout.trim() || tail(job.stderr, 12);
    if (spec.folder) {
      // As the job ended, when LocalBackend started it; a job started elsewhere lists its folder as it is.
      const saved = SAVED.get(job);
      const unread: Unread = { count: 0 };
      view.files = saved ? [...saved.files] : listFiles(spec.folder, job.startedAt, spec.within, undefined, unread);
      view.docs = saved ? [...saved.docs] : readDocs(spec.folder, spec.docs, spec.within);
      const words = saved ? saved.unread : unreadWords(unread);
      if (words) view.unread = words;
    }
  }
  return view;
}

export interface LocalBackendOptions {
  /** Where kits save, and what relative paths are read from. A leading ~ is the home folder. */
  baseDir: string;
  /** A kit's folder to use instead of its installed package, like { musicfit: '../musicfit' }. A leading ~ is the home folder. */
  kitPaths?: Record<string, string>;
  /**
   * The environment kits run with. Default: this process's. A service can keep its own secrets
   * from them. Each kit gets the Chrome, ffmpeg and ffprobe a setting in it names under every
   * name a kit reads them by, and a relative temp folder as a whole path from the folder this
   * process runs in (setup.ts kitEnvironment).
   */
  env?: NodeJS.ProcessEnv;
  /**
   * Refuse every file and folder outside baseDir, like an out_dir or a file elsewhere: true
   * for a service that brings each job's inputs into the job's own baseDir, 'user' where the
   * user of this machine keeps makersmcp to one folder (--confine), whose refusals then say how
   * the call goes on. A job then also returns only docs and files a kit left inside baseDir
   * (listFiles, readDocs).
   */
  confine?: boolean | 'user';
  /**
   * A command that starts each kit's supervisor in place of node, for a service whose
   * kits run as another user, like ['sudo', '-n', '-u', '<kit user>', '--', '<wrapper>', 'run']
   * (JobSpec.launcher). A cancel then ends the supervisor's stdin, since no signal reaches
   * another user's process, and Job.pid is the process group the launcher's own clean-up
   * keeps while the job runs.
   */
  launcher?: string[];
}

/**
 * Goes to `dir`, the folder the kits start in, or the nearest above it that is there, where the folder this process runs in is gone,
 * as an agent's project is once it is removed, or removed and cloned again, while makersmcp runs, or where the system gives no path of
 * it. Node starts no worker thread in a process whose own folder it cannot name, and a kit judges a call in one (kitRefusal), so every
 * call would be refused until makersmcp is started again. Nothing is read from such a folder.
 */
function leaveGoneFolder(dir: string): void {
  try {
    // Node keeps the path it read until the next chdir, so this asks the system again, as a worker thread does as it starts.
    process.chdir('.');
    process.cwd();
  } catch {
    try {
      process.chdir(nearestThere(dir));
    } catch {
      // In a worker thread, which cannot change its process's folder.
    }
  }
}

/** Runs kits on this machine, each job a process of its own, saving into baseDir. */
export class LocalBackend implements KitBackend {
  readonly where = 'local';
  readonly place = 'on this machine';
  /** The folder the kits save in (folder), as it is while the server is made: its texts name it so. */
  readonly baseDir: string;
  /** That folder as the options give it, a whole path. */
  private readonly given: string;
  /** Its own: its jobs are in its own JobManager, which no other backend reaches. */
  readonly identity = `local:${randomUUID()}`;
  readonly jobs = new JobManager();
  private readonly kitPaths?: Record<string, string>;
  private readonly env?: NodeJS.ProcessEnv;
  private readonly confine: boolean | 'user';
  private readonly launcher?: string[];
  /** What each judgement of a call may take (kitRefusal): makersmcp's own bounds, but where a test gives others. */
  private readonly judgement: JudgementOptions = {};
  /** How many times close() was called, by which start() tells that it was while a kit judged its call. */
  private closes = 0;
  private kits: Array<InstalledKit | MissingKit> = [];
  private readonly installed = new Map<string, InstalledKit>();
  /**
   * The folders of the calls that have theirs and whose jobs do not run yet, while the kit judges them, so no other call takes the
   * same free name (out.free). A call's is here from the step that chose it to the call's end, by its job or its refusal.
   */
  private readonly starting = new Set<{ folder: string }>();

  constructor(options: LocalBackendOptions) {
    this.given = path.resolve(expandHome(options.baseDir));
    this.kitPaths = options.kitPaths;
    this.env = options.env;
    this.confine = options.confine ?? false;
    this.baseDir = this.folder();
    if (options.launcher !== undefined) {
      const problem = launcherProblem(options.launcher);
      if (problem) throw new TypeError(problem);
      this.launcher = [...options.launcher];
    }
  }

  /**
   * The folder the kits save in by its real path (folderPath), read again for each job, as the folder, or the disk a link leads to,
   * may come later: a kit writes to no folder through a link that leads out of a folder one of its files is in, as a project can bring
   * one, and cannot tell ~/makersmcp, a person's own link to another disk, from such a link where the call's video is in the home
   * folder. A service's (confine true) is as the service gives it, as every file a kit gets is in it, so no link above it leads out of a
   * folder one of them is in, and the service holds the results against that path.
   */
  private folder(): string {
    return this.confine === true ? this.given : folderPath(this.given);
  }

  available(definitions: KitDefinition[]): Array<AvailableKit | UnavailableKit> {
    this.kits = definitions.map(definition => resolveKit(definition, this.kitPaths));
    this.installed.clear();
    for (const kit of this.kits) if (isInstalled(kit)) this.installed.set(kit.definition.kit, kit);
    return this.kits;
  }

  async start(request: StartRequest): Promise<JobView> {
    const held = { folder: '' };
    try {
      return await this.startHeld(request, held);
    } finally {
      this.starting.delete(held);
    }
  }

  /**
   * Whether a folder a call would take as a free one is another call's or a running job's, or has one of theirs in it, though it may
   * be empty or not there yet. A folder inside a running job's is left to that job's own refusal, as every free name there is too.
   */
  private takenFolder(folder: string, confined?: string): boolean {
    for (const other of this.starting) if (within(folder, other.folder)) return true;
    const job = this.jobs.writing(folder, confined);
    return job !== undefined && within(folder, job.spec.folder!);
  }

  /** Refuses a call whose folder makersmcp chose (BuiltCommand.asked) while the job of an identical one runs, whose folder has another name. */
  private refuseAsked(tool: ToolDefinition, { asked }: BuiltCommand): void {
    if (asked === undefined) return;
    const job = this.jobs.list().find(({ status, spec }) => status === 'running' && spec.tool === tool.name && spec.asked === asked);
    if (job) throw sameCallRefusal(new FolderBusyError(job), tool);
  }

  /** start, with the call's folder kept in `mine` among those of the calls whose jobs do not run yet (starting). */
  private async startHeld({ kit, tool, input, pictures }: StartRequest, mine: { folder: string }): Promise<JobView> {
    const installed = this.installed.get(kit.definition.kit);
    if (!installed) {
      // A kit that is there but cannot run, as one older than its kit file's paramsSince, says why in check_setup's words.
      const held = this.kits.find(entry => entry.definition.kit === kit.definition.kit);
      throw new NotStartedError(held && !isInstalled(held) ? `${kit.definition.kit} cannot run here: ${held.reason}.` : `${kit.definition.kit} is not installed here.`);
    }

    // The folder the kits save in leaves room in it for a folder of a name's most within the bytes a path may have, and has no name
    // its disk does not take. It is held before the call, as every kit starts in it whatever the call gives, so neither makersmcp
    // nor the kit tells a name of it as one of the folder the call saves in, which an out_dir would move.
    const baseDir = this.folder();
    const length = folderLengthProblem(baseDir);
    if (length) throw new NotStartedError(`Files go to ${shownPath(baseDir)}. ${length}`);

    // Kept to its folder by the user, makersmcp holds each path of the call to it by where the disk says it leads, so each folder above
    // it is there first. The folder itself is made with the first job, so a call that is refused leaves none. A service makes the folder
    // of each job itself.
    if (this.confine === 'user') makeBase(baseDir, path.dirname(baseDir));

    let command;
    try {
      // A kit the tool runs that cannot run here stops the call in buildCommand, with the reason resolveKit gives (usedKitWords).
      const held = (used: string) => {
        const found = this.kits.find(entry => entry.definition.kit === used);
        return found && !isInstalled(found) ? found.reason : undefined;
      };
      command = buildCommand(tool, input, {
        baseDir, ...(baseDir !== this.given ? { linked: this.given } : {}), installed: this.installed, confine: this.confine, held,
        taken: folder => this.takenFolder(folder, this.confine ? baseDir : undefined),
        // Read anew for each call that opens an address, as MAKERSMCP_REFUSE_ADDRESSES is by the kits (logins.ts).
        ...(LOGIN_KITS.has(installed.definition.kit) ? { login: (address: string) => addLogin(address, siteLogins((this.env ?? process.env)[LOGIN_SETTING])) } : {}),
      });
    } catch (error) {
      // A file that is not there yet, or no longer, in a running job's folder: that job may still
      // write it, as a render writes its film.mp4, or have cleared it to write it again, as a
      // demo clears its demo.yaml. The call waits for that job, as for a file of it that is there.
      const busy = error instanceof MissingFileError ? this.jobs.writing(error.file, this.confine ? baseDir : undefined) : undefined;
      if (busy) throw busyRefusal(new FolderBusyError(busy, (error as MissingFileError).file, true), tool, false);
      if (error instanceof ArgumentError || error instanceof LoginError) throw new NotStartedError(error.message);
      throw error;
    }

    // An identical call is told of the job that runs before this one's folder is held, and again right before its job would start, as
    // the first of two calls at once may start its job while the kit judges the second.
    this.refuseAsked(tool, command);
    if (command.folder !== undefined) {
      mine.folder = command.folder;
      this.starting.add(mine);
    }

    // The installed kit judges the call before any job starts, by its own build(readObject()) in a worker thread (kitRefusal),
    // which judges a kit whose kit file says so, run from its own package, as a checkout of it is, never a stand-in in its place.
    // Where that ran out of its time alone, the call goes on, as the kit's own run judges it again before any work.
    if (command.stdin !== undefined && installed.script) {
      leaveGoneFolder(baseDir);
      const { closes } = this;
      const refusal = await kitRefusal(installed.script, installed.definition, tool, JSON.parse(command.stdin) as Record<string, unknown>, this.judgement);
      if (refusal !== undefined) throw new NotStartedError(refusal);
      // A server on this backend closed meanwhile, which stops its jobs (close): one this call started now would run on after them. A
      // call that comes later starts its job, as another server may still be on this backend.
      if (this.closes !== closes) {
        throw new NotStartedError(`makersmcp stopped its jobs, as a server of it closed, while ${installed.definition.kit} checked these parameters, so nothing was started: try the call again.`);
      }
    }

    // The Chrome and ffmpeg a setting names, under each name a kit reads them by. A setting this
    // run reads a program from that names no program file, like a folder, would stop the kit, some
    // only after they cleared their folder: the tool does not start, with check_setup's line for it.
    // The kits start in baseDir, from whose drive Windows reads a program setting from a drive's root (src/program.ts).
    const env = kitEnvironment(this.env ?? process.env, PROGRAM_PLACES, baseDir);
    // A brand.json names files as a film.json does, a brand's logos, which no parameter's reads tells makersmcp of. launch-film
    // holds what either names to that document's own folder itself while this is set. A service sets it for its kits on its own.
    if (this.confine === 'user') env['LAUNCH_FILM_CONFINE'] = '1';
    const problems = settingProblems(env, toolSettings(installed.definition, tool, this.installed, command.given), baseDir);
    if (problems.length) throw new NotStartedError(problems.join(' '));

    // Every kit runs in baseDir, and on a first run, like ~/makersmcp, it is not there yet.
    makeBase(baseDir);

    const within = this.confine ? baseDir : undefined;
    // What the folder holds before the kit starts, so the job lists only the files it saves or changes.
    const before = command.folder ? folderStamps(command.folder, within) : undefined;
    this.refuseAsked(tool, command);
    let job: Job;
    try {
      job = this.jobs.start({
        kit: installed.definition.kit,
        tool: tool.name,
        title: tool.title,
        script: installed.script,
        args: command.args,
        ...(command.stdin !== undefined ? { stdin: command.stdin } : {}),
        cwd: baseDir,
        folder: command.folder,
        docs: docNames(tool),
        check: tool.check,
        report: tool.report,
        env,
        ...(this.launcher ? { launcher: this.launcher } : {}),
        ...(within !== undefined ? { within } : {}),
        inputs: command.inputs,
        given: command.given,
        ...(command.asked !== undefined ? { asked: command.asked } : {}),
        ...(command.skipped !== undefined ? { skipped: command.skipped } : {}),
        reads: command.reads,
      });
    } catch (error) {
      if (error instanceof FolderBusyError) throw busyRefusal(error, tool, command.movable, command);
      throw error;
    }
    keepSaved(job, before, pictures ? pictureEntries(tool, name => tool.params[name] !== undefined && kitGets(tool.params[name], input[name])) : []);
    return viewJob(job);
  }

  async wait(id: string, seconds: number, options: WaitOptions = {}): Promise<JobView | undefined> {
    const job = this.jobs.get(id);
    if (!job) return undefined;
    const { onLine, signal } = options;
    const until = Date.now() + seconds * 1000 + COPIES_MS;
    if (onLine) job.on('line', onLine);
    try {
      await job.wait(seconds * 1000, signal);
    } finally {
      if (onLine) job.off('line', onLine);
    }
    const view = viewJob(job);
    return options.pictures ? withPictures(job, view, until, signal) : view;
  }

  async cancel(id: string): Promise<JobView | undefined> {
    const job = this.jobs.get(id);
    if (!job) return undefined;
    await job.cancel();
    return viewJob(job);
  }

  async list(): Promise<JobView[]> {
    return this.jobs.list().reverse().map(viewJob);
  }

  setupReport({ version, enabled }: SetupOptions): string {
    return setupReport({ version, baseDir: this.folder(), kits: this.kits, enabled, kept: this.confine === 'user', ...(this.env ? { env: this.env } : {}) });
  }

  close(): void {
    this.closes += 1;
    void this.jobs.closeAll();
  }
}

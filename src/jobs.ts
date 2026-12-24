import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as util from 'node:util';
import { confinedLinks, placeHolds, placeOf, Places, relativePath, shownGivenPath, type GivenFile, type Place, type SkippedFolder } from './args.js';
import { launcherProgram, treeKillCommand } from './started.js';

export type JobStatus = 'running' | 'done' | 'failed' | 'canceled';

export interface JobSpec {
  kit: string;
  tool: string;
  title: string;
  script: string;
  args: string[];
  /**
   * For a kit whose input is params: the call as one line of JSON (BuiltCommand.stdin), written on the supervisor's stdin
   * once it is started, which the supervisor reads and hands the kit on the kit's own stdin. That pipe is never ended
   * here, as it stays the line the supervisor stops the kit by once this process is gone.
   */
  stdin?: string;
  cwd: string;
  folder?: string;
  docs?: string[];
  check?: boolean;
  /** For a check: what it writes once it has run, "stdout" or a file in the folder (ToolDefinition.report). */
  report?: string;
  /** The kit's environment. Default: this process's. With a launcher, what the launcher gets. */
  env?: NodeJS.ProcessEnv;
  /**
   * A command that starts the kit's supervisor in place of node, like
   * ['sudo', '-n', '-u', '<kit user>', '--', '<wrapper>', 'run'] for a kit that runs as
   * another user. It gets the kit's script and arguments after its own words, and has to
   * exec this package's dist/supervise.js with them in place of itself, so that its process
   * is the supervisor: the one whose stdin, exit status and process group are the job's.
   * No signal of this process reaches another user's, so a cancel ends that stdin instead,
   * and the supervisor stops the kit's group itself.
   */
  launcher?: string[];
  /**
   * Under confine: the folder the docs a job returns and the files it lists must be in,
   * whatever the kit left in its own folder (viewJob), and outside which the look at the
   * running jobs as the job starts reads a link with lstat alone (WritingLook).
   */
  within?: string;
  /** The files the call gave the kit, by parameter, for the job's view (JobView.inputs). */
  inputs?: Record<string, string>;
  /** Every file the call gave the kit, those of its lists too (BuiltCommand.given), for the job's view (JobView.given). */
  given?: GivenFile[];
  /** For a job whose folder makersmcp chose among the free names: the call without it (BuiltCommand.asked), to tell an identical call by. */
  asked?: string;
  /** With `asked`: the folder of the tool's own name, where that one was taken (JobView.skipped). */
  skipped?: SkippedFolder;
  /**
   * The files and folders the kit reads (BuiltCommand.reads), those the call gives, those a file
   * it gives names, those the kit reads in a folder given or beside such a file, there or not, and
   * each file of a folder it copies that the copy alone brings back in place of a file the kit
   * deletes: the job does not start while another writes in a folder that holds one of them,
   * since that job may still change it.
   */
  reads?: string[];
}

const STDOUT_LIMIT = 256 * 1024;
const STDERR_LIMIT = 64 * 1024;
/** How many ended jobs are kept, the newest, besides those still running. */
export const KEEP_FINISHED = 50;
const KILL_AFTER_MS = 5000;

// Every kit runs under this script, in a process group of its own: see supervise.ts.
const SUPERVISOR = fileURLToPath(new URL('./supervise.js', import.meta.url));

/** Why a launcher cannot start a supervisor, or nothing when it can. */
export function launcherProblem(launcher: unknown): string | undefined {
  if (Array.isArray(launcher) && launcher.length > 0 && launcher.every(word => typeof word === 'string' && word !== '')) {
    return undefined;
  }
  return 'A launcher is the command that starts the supervisor and its arguments, like ["sudo", "-n", "-u", "<kit user>", "--", "<wrapper>", "run"]';
}

/** Whether `inner` is `outer` or a folder inside it, as both are written. */
function writtenWithin(outer: string, inner: string): boolean {
  const relative = relativePath(outer, inner);
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

/** A name in the running jobs' folders as written (WrittenIndex): the first job whose folder ends here, and the first whose folder ends here or below. */
interface WrittenNode {
  next?: Map<string, WrittenNode>;
  here: number;
  below: number;
}

/**
 * The running jobs' folders as written, as names below their roots, so that the first job, in list
 * order, whose folder holds a path or lies inside it, as writtenWithin tells them, comes out of one
 * walk down the path's names, whatever the number of jobs. The names are those relativePath compares
 * for every path resolve gives, from the root or, on Windows, from a drive, a share or a device: the
 * path resolved, cut at its separators, and on Windows lowered, as path.win32.relative lowers them.
 * `paths` is path.posix or path.win32, as the system reads paths.
 */
export class WrittenIndex {
  private readonly top: WrittenNode = { here: Infinity, below: Infinity };

  constructor(folders: readonly string[], private readonly paths: path.PlatformPath = path) {
    folders.forEach((folder, job) => {
      let node = this.top;
      node.below = Math.min(node.below, job);
      for (const name of this.names(folder)) {
        node.next ??= new Map();
        let next = node.next.get(name);
        if (next === undefined) {
          next = { here: Infinity, below: Infinity };
          node.next.set(name, next);
        }
        next.below = Math.min(next.below, job);
        node = next;
      }
      node.here = Math.min(node.here, job);
    });
  }

  /** The position in the list of the first folder that holds `file` or lies inside it, or Infinity. */
  first(file: string): number {
    let first = this.top.here;
    let node: WrittenNode | undefined = this.top;
    for (const name of this.names(file)) {
      node = node.next?.get(name);
      if (node === undefined) return first;
      first = Math.min(first, node.here);
    }
    return Math.min(first, node.below);
  }

  private names(file: string): string[] {
    const resolved = this.paths.resolve(file);
    return (this.paths.sep === '\\' ? resolved.toLowerCase() : resolved).split(this.paths.sep).filter(name => name !== '');
  }
}

/** A name below the deepest folder of the running jobs' places (PlaceIndex): the first job whose place's names end here, and the first whose names end here or below. */
interface PlaceNode {
  next?: Map<string, PlaceNode>;
  here: number;
  below: number;
}

/**
 * The running jobs' places as placeOf gives them, so that the first job, in list order, with a place
 * that holds a path's place or lies inside it, as placeHolds tells them either way, comes out of one
 * look at each identity of the path's place and one walk down its names below, whatever the number of
 * jobs. placeHolds has a place with no names below hold each place with its deepest identity on the
 * way, and one with names below hold each place with the same deepest identity whose names below begin
 * with its own: so the jobs' places are kept by their deepest identity (holding, or named with their
 * names below) and by each identity on their way (along, for a path's place with no names below).
 */
export class PlaceIndex {
  private readonly holding = new Map<string, number>();
  private readonly along = new Map<string, number>();
  private readonly named = new Map<string, PlaceNode>();

  /** Adds a place of the job at position `job` in the list. Jobs are added in list order, so each key keeps the first. */
  add(job: number, place: Place): void {
    const deepest = place.there.at(-1);
    if (deepest === undefined) return;
    for (const id of place.there) if (!this.along.has(id)) this.along.set(id, job);
    if (!place.below.length) {
      if (!this.holding.has(deepest)) this.holding.set(deepest, job);
      return;
    }
    let node = this.named.get(deepest);
    if (node === undefined) {
      node = { here: Infinity, below: Infinity };
      this.named.set(deepest, node);
    }
    for (const name of place.below) {
      node.next ??= new Map();
      let next = node.next.get(name);
      if (next === undefined) {
        next = { here: Infinity, below: Infinity };
        node.next.set(name, next);
      }
      next.below = Math.min(next.below, job);
      node = next;
    }
    node.here = Math.min(node.here, job);
  }

  /** The position in the list of the first job with a place that holds `own` or lies inside it, or Infinity. */
  first(own: Place): number {
    const deepest = own.there.at(-1);
    if (deepest === undefined) return Infinity;
    let first = Infinity;
    for (const id of own.there) first = Math.min(first, this.holding.get(id) ?? Infinity);
    if (!own.below.length) return Math.min(first, this.along.get(deepest) ?? Infinity);
    let node = this.named.get(deepest);
    for (const name of own.below) {
      node = node?.next?.get(name);
      if (node === undefined) return first;
      first = Math.min(first, node.here);
    }
    return Math.min(first, node!.below);
  }
}

/**
 * Whether `inner` is `outer` or inside it: as both are written, or by identity, as args.ts tells
 * a place (placeOf), so a link to a folder, a folder reached through a linked one above it and a
 * link to the folder around it count as that folder by its own path does.
 */
export function within(outer: string, inner: string): boolean {
  return writtenWithin(outer, inner) || placeHolds(placeOf(outer), placeOf(inner));
}

/**
 * Another job is writing to the same folder, to one that holds `folder`, or to one inside it, as
 * within() tells them: either job would list the other's files as its own, and one may clear what
 * the other writes. With `reads`, `folder` is a file or folder the new job would read, which that
 * job may still change, so the new job cannot run before it ends wherever it saves. The running
 * job's folder, which its call gave or made from what it gave, and `folder` are written as a
 * refusal writes a path a call gave (shownGivenPath), a file no call gave too, like a picture a
 * film.json names, as the refusals of that file itself write it. Written one way, the part they
 * share reads the same in each.
 */
export class FolderBusyError extends Error {
  constructor(readonly job: Job, folder: string = job.spec.folder!, readonly reads = false) {
    const running = job.spec.folder!;
    const shown = (file: string) => shownGivenPath(file, job.spec.cwd);
    const holds = within(running, folder);
    const how = holds && within(folder, running) ? '' : holds ? `, which holds ${shown(folder)}` : `, inside ${shown(folder)}`;
    super(`${job.id} (${job.spec.tool}) is still writing to ${shown(running)}${how}`);
  }
}

/**
 * One look at which running job writes each of the paths a call names (JobManager.writing): a job
 * whose folder is a path, holds it or lies inside it, as within() tells them, the first in the list
 * where there are more. A call may name many thousands, like the files a film.json names, so each
 * running job's place is found once in a look, before any path's, and all of them through one Places,
 * which looks at each path it meets once in the look, and each path is held against all the jobs at
 * once, by their folders as written (WrittenIndex) and by their places (PlaceIndex), never against
 * each job in turn. A look given `before`, the places earlier looks found for each job at their start
 * and end, holds the paths against those too. changed() tells whether a running job's place is another
 * by the end, as when that job made its folder meanwhile, so that paths were held against a place it
 * no longer has, and keeps both places in `seen`: a place the job had only between the two is not
 * kept. It finds the running jobs' places again through one fresh Places, which gives each the place
 * placeOf gives, so a folder above many of their folders is looked at once at the end too.
 * Under confine, given `within`, the confined folder, each of its Places reads a link outside that
 * folder with lstat alone, as the copy's look does (confinedLinks): its target is still read and
 * walked, so each path reaches the folders it reached, and no stat follows such a link.
 */
export class WritingLook {
  /** Under confine, which links a look may stat (confinedLinks), shared by the looks of this one. */
  private readonly links?: ReturnType<typeof confinedLinks>;
  private readonly places: Places;
  private theirs?: Map<Job, Place>;
  private written?: WrittenIndex;
  /** Each job's place in this look and those it had in earlier ones. */
  private held?: PlaceIndex;

  constructor(private readonly running: Job[], private readonly before?: Map<Job, Place[]>, within?: string) {
    this.links = within === undefined ? undefined : confinedLinks(within);
    this.places = new Places(false, this.links);
  }

  writing(file: string): Job | undefined {
    if (!this.running.length) return undefined;
    this.written ??= new WrittenIndex(this.running.map(job => job.spec.folder!));
    const written = this.written.first(file);
    // The first job's folder as written holds the path or lies inside it, so no place is needed.
    if (written === 0) return this.running[0];
    this.theirs ??= new Map(this.running.map(each => [each, this.places.of(each.spec.folder!)]));
    if (this.held === undefined) {
      const held = new PlaceIndex();
      this.running.forEach((job, at) => {
        for (const place of [this.theirs!.get(job)!, ...(this.before?.get(job) ?? [])]) held.add(at, place);
      });
      this.held = held;
    }
    const first = Math.min(written, this.held.first(this.places.of(file)));
    return first === Infinity ? undefined : this.running[first];
  }

  changed(seen: Map<Job, Place[]>): boolean {
    let changed = false;
    const again = new Places(false, this.links);
    for (const [job, place] of this.theirs ?? []) {
      const now = again.of(job.spec.folder!);
      if (!samePlace(now, place)) changed = true;
      const places = seen.get(job) ?? [];
      for (const each of [place, now]) if (!places.some(kept => samePlace(kept, each))) places.push(each);
      seen.set(job, places);
    }
    return changed;
  }
}

/** Whether two places are one, as placeOf gives them. */
function samePlace(a: Place, b: Place): boolean {
  return a.there.length === b.there.length && a.below.length === b.below.length
    && a.there.every((id, i) => b.there[i] === id) && a.below.every((name, i) => b.below[i] === name);
}

/** What a file is now, to tell whether a run wrote it: empty when it is not there. */
function stamp(file: string): string {
  try {
    const stat = statSync(file);
    return stat.isFile() ? `${stat.ino}:${stat.size}:${stat.mtimeMs}` : '';
  } catch {
    return '';
  }
}

/**
 * One run of a kit. It keeps the kit's output and its last line, which says
 * what the kit is doing now, and emits 'line' for each new one and 'end'.
 */
export class Job extends EventEmitter {
  status: JobStatus = 'running';
  exitCode: number | null = null;
  readonly startedAt = Date.now();
  endedAt?: number;
  stdout = '';
  stderr = '';
  lastLine = '';
  readonly finished: Promise<void>;
  private child?: ChildProcess;
  private canceling = false;
  private settle!: () => void;

  constructor(readonly id: string, readonly spec: JobSpec) {
    super();
    this.finished = new Promise(resolve => {
      this.settle = resolve;
    });
    const end = (status: JobStatus, exitCode: number | null) => this.end(status, exitCode);

    // A check's report as it was before the run, so one an earlier run left is not taken for this one's.
    const reportFile = spec.check && spec.report && spec.report !== 'stdout' && spec.folder
      ? path.join(spec.folder, spec.report)
      : undefined;
    const reportBefore = reportFile ? stamp(reportFile) : '';
    const checkRan = (): boolean => {
      if (!spec.report) return true;
      if (spec.report === 'stdout') return this.stdout.trim() !== '';
      if (!reportFile) return false;
      const now = stamp(reportFile);
      return now !== '' && now !== reportBefore;
    };

    if (spec.launcher !== undefined && launcherProblem(spec.launcher)) {
      this.stderr = `${launcherProblem(spec.launcher)}.`;
      end('failed', null);
      return;
    }
    // A launcher's program by its whole path, as the kits' resolver finds it from where the job starts (started.ts), never by
    // a bare name the system would look up from the job's folder.
    const launcher = spec.launcher ? launcherProgram(spec.launcher[0]!, spec.env ?? process.env, spec.cwd ?? process.cwd()) : undefined;
    if (launcher && 'words' in launcher) {
      this.stderr = `${launcher.words}.`;
      end('failed', null);
      return;
    }
    // The supervisor, which node starts, or a launcher that becomes it.
    const [command, ...words] = spec.launcher && launcher
      ? [launcher.file, ...spec.launcher.slice(1), spec.script, ...spec.args]
      : [process.execPath, SUPERVISOR, spec.script, ...spec.args];

    // Too few file numbers free for the spawn: one that makes the kit's three pipes and then finds no number for its own
    // leaves this process's ends of them open for good, so the kit is not started.
    const free = freeFileNumbers();
    if (free !== undefined && free < SPAWN_ROOM) {
      this.note(spawnWords(Object.assign(new Error(`spawn ${command} EMFILE`), { code: 'EMFILE', errno: -os.constants.errno.EMFILE, syscall: 'spawn' }), command!));
      end('failed', null);
      return;
    }
    try {
      this.child = spawn(command!, words, {
        cwd: spec.cwd,
        env: spec.env ?? process.env,
        // stdin stays open, unused but for a params kit's line: it closes when this process ends, however it ends,
        // or when a launcher's job is canceled, and the supervisor then stops the kit.
        stdio: ['pipe', 'pipe', 'pipe'],
        // Its own process group on POSIX, so a cancel also stops its Chrome and ffmpeg.
        detached: process.platform !== 'win32',
        windowsHide: true,
      });
    } catch (error) {
      // An error the spawn throws at once, as for no memory to start it (ENOMEM), an argument list too long (E2BIG) or a
      // folder to start in that is a file (ENOTDIR), names no program: "spawn ENOMEM".
      this.note(error instanceof Error ? spawnWords(error as NodeJS.ErrnoException, command!) : String(error));
      end('failed', null);
      return;
    }

    // The error listener comes before any of the child's pipes is touched: a spawn that could not make them, as with no
    // file left to open (EMFILE), hands back a child with no stdin, stdout or stderr and emits its error a moment later,
    // which with no listener ended this process.
    const child = this.child;
    child.on('error', (error: NodeJS.ErrnoException) => {
      // spawn names the program when the folder it should start in is missing.
      this.note(error.code === 'ENOENT' && !existsSync(spec.cwd)
        ? `Cannot start the kit in ${spec.cwd}: that folder does not exist.`
        : spawnWords(error, command!));
      end('failed', null);
    });
    if (!child.stdin || !child.stdout || !child.stderr) {
      // The job ends failed with the spawn's own error, which comes on the next tick; this only keeps it from running on
      // should none come.
      setImmediate(() => {
        if (this.status !== 'running') return;
        this.note('The kit could not be started: its pipes could not be made.');
        end('failed', null);
      });
      return;
    }
    child.stdin.on('error', () => {
      // The supervisor is gone; it reads only a params kit's line and then the end of this pipe.
    });
    // A params kit's call, one line, for the supervisor to hand the kit. The pipe stays open after it: its end, however this
    // process ends, is how the supervisor knows to stop the kit (supervise.ts), and a cancel through a launcher ends it.
    if (spec.stdin !== undefined) child.stdin.write(`${spec.stdin}\n`);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      if (this.stdout.length < STDOUT_LIMIT) this.stdout += chunk.slice(0, STDOUT_LIMIT - this.stdout.length);
      this.noteLine(chunk);
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      this.stderr = (this.stderr + chunk).slice(-STDERR_LIMIT);
      this.noteLine(chunk);
    });
    child.on('close', (code, signal) => {
      if (this.canceling) return end('canceled', code);
      if (signal) this.note(`Stopped by ${signal}.`);
      if (code === 0) return end('done', code);
      if (code === 1 && spec.check) {
        if (checkRan()) return end('done', code);
        this.note(`The check could not run: the kit wrote ${spec.report === 'stdout' ? 'no report' : `no ${spec.report}`}.`);
      }
      end('failed', code);
    });
  }

  /**
   * The supervisor's process id, which on POSIX is also the process group of the kit and
   * of what it starts: the group a launcher's own clean-up keeps while the job runs.
   */
  get pid(): number | undefined {
    return this.child?.pid;
  }

  get elapsedSeconds(): number {
    return Math.round(((this.endedAt ?? Date.now()) - this.startedAt) / 1000);
  }

  /** Waits up to ms for the job to end; true when it has. */
  wait(ms: number, signal?: AbortSignal): Promise<boolean> {
    if (this.status !== 'running') return Promise.resolve(true);
    return new Promise(resolve => {
      const finish = (ended: boolean) => {
        clearTimeout(timer);
        this.off('end', onEnd);
        signal?.removeEventListener('abort', onAbort);
        resolve(ended);
      };
      const onEnd = () => finish(true);
      const onAbort = () => finish(this.status !== 'running');
      const timer = setTimeout(() => finish(false), ms);
      this.once('end', onEnd);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  /**
   * Stops the kit and everything it started: SIGTERM, then SIGKILL after killAfterMs.
   * A launcher's kit may run as another user, whose processes no signal of this one
   * reaches, so its supervisor's stdin is ended instead, and the supervisor stops the
   * group. One still running after killAfterMs is given up on: the job ends as canceled,
   * with a note, and stopping what is left is the launcher's own clean-up.
   */
  cancel(killAfterMs = KILL_AFTER_MS): Promise<void> {
    if (this.status !== 'running') return this.finished;
    this.canceling = true;
    if (this.spec.launcher) {
      this.child?.stdin?.end();
      const timer = setTimeout(() => {
        this.note(`The kit had not stopped ${killAfterMs / 1000} s after the cancel, so stopping it is left to its launcher.`);
        this.end('canceled', null);
      }, killAfterMs);
      return this.finished.finally(() => clearTimeout(timer));
    }
    killTree(this.child, 'SIGTERM');
    const timer = setTimeout(() => killTree(this.child, 'SIGKILL'), killAfterMs);
    return this.finished.finally(() => clearTimeout(timer));
  }

  private end(status: JobStatus, exitCode: number | null): void {
    if (this.status !== 'running') return;
    this.status = status;
    this.exitCode = exitCode;
    this.endedAt = Date.now();
    this.settle();
    this.emit('end');
  }

  /** A line of makersmcp's own after what the kit said. */
  private note(line: string): void {
    this.stderr += `${this.stderr && !this.stderr.endsWith('\n') ? '\n' : ''}${line}\n`;
  }

  private noteLine(chunk: string): void {
    const line = chunk.split(/[\r\n]+/).map(part => part.trim()).filter(Boolean).pop();
    if (!line || line === this.lastLine) return;
    this.lastLine = line;
    this.emit('line', line);
  }
}

/**
 * A spawn's error in its own words, with the program it started where they name none, as an error the spawn throws at once
 * does ("spawn ENOMEM"), and the system's words for its code where Node has them: "spawn /usr/bin/node EMFILE (too many
 * open files)".
 */
function spawnWords(error: NodeJS.ErrnoException, program: string): string {
  const said = typeof error.code === 'string' && error.message === `spawn ${error.code}` ? `spawn ${program} ${error.code}` : error.message;
  const systemWords = (util as { getSystemErrorMessage?: (errno: number) => string }).getSystemErrorMessage;
  if (typeof error.errno !== 'number' || typeof systemWords !== 'function') return said;
  try {
    const words = systemWords(error.errno);
    return words && !said.includes(words) ? `${said} (${words})` : said;
  } catch {
    return said;
  }
}

/**
 * The file numbers a spawn takes at most: a pipe for each of the kit's stdin, stdout and stderr, two numbers each, and the
 * pipe libuv makes for itself, with room to spare for what the process opens meanwhile.
 */
export const SPAWN_ROOM = 12;

/**
 * How many file numbers this process has free below its limit of open files, read from Linux's /proc: the soft limit of
 * /proc/self/limits less the numbers under it in /proc/self/fd, but for the one the list itself was read through.
 * undefined where the system does not say, as on macOS and Windows, or where it cannot be read.
 */
function freeFileNumbers(): number | undefined {
  if (process.platform !== 'linux') return undefined;
  try {
    const soft = /^Max open files\s+(\d+|unlimited)\s/m.exec(readFileSync('/proc/self/limits', 'utf8'))?.[1];
    if (!soft || soft === 'unlimited') return undefined;
    const limit = Number(soft);
    const below = readdirSync('/proc/self/fd').map(Number).filter(fd => Number.isInteger(fd) && fd < limit).length;
    return limit - below + 1;
  } catch {
    return undefined;
  }
}

function killTree(child: ChildProcess | undefined, signal: NodeJS.Signals): void {
  if (!child?.pid || child.exitCode !== null) return;
  try {
    if (process.platform === 'win32') {
      // taskkill by its whole path (started.ts), never by a bare name the system would look up from this process's folder.
      const [taskkill, words] = treeKillCommand(child.pid);
      spawn(taskkill, words, { stdio: 'ignore', windowsHide: true });
    } else {
      process.kill(-child.pid, signal);
    }
  } catch {
    try {
      child.kill(signal);
    } catch {
      // Already gone.
    }
  }
}

/**
 * How many looks a start takes at the running jobs (WritingLook) while one's place changes during
 * each, before one more look that holds each path against the places those looks found for each
 * job at their start and end too.
 */
const LOOKS = 3;

/**
 * The jobs of one makersmcp process. They end with it: closeAll stops them when the
 * client goes away, and each kit's supervisor stops it when this process is gone.
 */
export class JobManager {
  private readonly jobs = new Map<string, Job>();

  start(spec: JobSpec): Job {
    const { folder } = spec;
    const refuse = (writing: (file: string) => Job | undefined) => {
      // No job starts while a file or folder it reads (JobSpec.reads) is in a folder a running job
      // writes, or is a folder one writes in, wherever it saves itself: that job may still change it.
      for (const file of spec.reads ?? []) {
        const busy = writing(file);
        if (busy) throw new FolderBusyError(busy, file, true);
      }
      if (folder) {
        // Two jobs never write into one folder, nor one into a folder inside the other's.
        const busy = writing(folder);
        if (busy) throw new FolderBusyError(busy, folder);
      }
    };
    // A running job whose place changed while the paths were held against it, as when it made its
    // folder meanwhile, has them held against it again in a fresh look, up to LOOKS looks in all,
    // and then in one more, against the place it has in that look and those the others found for it
    // at their start and end, so a job that changes its place at every look costs the start one look
    // more, no more. Under confine (JobSpec.within) each look reads a link outside the confined folder
    // with lstat alone (WritingLook).
    const seen = new Map<Job, Place[]>();
    let look = this.look(undefined, spec.within);
    refuse(file => look.writing(file));
    for (let looks = 1; looks <= LOOKS && look.changed(seen); looks += 1) {
      look = this.look(looks === LOOKS ? seen : undefined, spec.within);
      refuse(file => look.writing(file));
    }
    const job = new Job(`job_${randomBytes(4).toString('hex')}`, spec);
    this.jobs.set(job.id, job);
    this.prune();
    return job;
  }

  /**
   * The running job whose folder is a path, holds it or lies inside it, as written or through a
   * link (WritingLook), whether or not anything is there yet: that job may still write the path, or
   * have cleared it to write it again, as a kit clears an earlier run's files when it starts.
   * Under confine, `within` is the confined folder, as JobSpec.within gives it.
   */
  writing(file: string, within?: string): Job | undefined {
    return this.look(undefined, within).writing(file);
  }

  /** A look at the jobs running now, with a folder of their own (WritingLook), under confine given the confined folder. */
  private look(before?: Map<Job, Place[]>, within?: string): WritingLook {
    return new WritingLook(this.list().filter(job => job.status === 'running' && job.spec.folder !== undefined), before, within);
  }

  get(id: string): Job | undefined {
    return this.jobs.get(id);
  }

  list(): Job[] {
    return [...this.jobs.values()];
  }

  /** Stops every running job, when the client goes away. Resolves once they have all ended, or a launcher's were given up on. */
  closeAll(killAfterMs = KILL_AFTER_MS): Promise<void> {
    const running = this.list().filter(job => job.status === 'running');
    return Promise.all(running.map(job => job.cancel(killAfterMs))).then(() => undefined);
  }

  private prune(): void {
    const finished = this.list().filter(job => job.status !== 'running');
    for (const job of finished.slice(0, Math.max(0, finished.length - KEEP_FINISHED))) {
      this.jobs.delete(job.id);
    }
  }
}

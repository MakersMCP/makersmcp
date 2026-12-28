import { accessSync, constants, existsSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { BlockList, isIP } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { expandHome } from './args.js';
import { isInstalled, type InstalledKit, type MissingKit } from './kits.js';
import { LOGIN_SETTING, loginsLine } from './logins.js';
import { NAME_MOST, nameTooLong, nearestThere, pastDisk, PATH_MOST } from './names.js';
import { findProgram, forgetPrograms, programPath, wholePath } from './program.js';
import { shownPath } from './quoted.js';
import { asWritten } from './started.js';
import { inWords } from './texts.js';

const CHROME_NAMES = [
  'google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser',
  'microsoft-edge', 'microsoft-edge-stable', 'brave-browser', 'chrome',
];

const CHROME_PLACES = process.platform === 'darwin'
  ? [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  ]
  : process.platform === 'win32'
    ? [
      [process.env['PROGRAMFILES'], 'Google/Chrome/Application/chrome.exe'],
      [process.env['PROGRAMFILES(X86)'], 'Google/Chrome/Application/chrome.exe'],
      [process.env['LOCALAPPDATA'], 'Google/Chrome/Application/chrome.exe'],
      [process.env['PROGRAMFILES(X86)'], 'Microsoft/Edge/Application/msedge.exe'],
      [process.env['PROGRAMFILES'], 'BraveSoftware/Brave-Browser/Application/brave.exe'],
    ].filter(([base]) => base).map(([base, rest]) => path.join(base!, rest!))
    : [];

const NEED_NAMES: Record<string, string> = { chrome: 'Chrome', ffmpeg: 'ffmpeg' };

/** Where package managers put ffmpeg, for a client whose PATH is short: easyscreenshotkit looks there too. */
const FFMPEG_PLACES = process.platform === 'win32'
  ? []
  : ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg', '/usr/bin/ffmpeg', '/snap/bin/ffmpeg'];

/** The places, besides PATH, where a Chrome and an ffmpeg are looked for. A test gives its own. */
export interface ProgramPlaces {
  chrome: string[];
  ffmpeg: string[];
}

export const PROGRAM_PLACES: ProgramPlaces = { chrome: CHROME_PLACES, ffmpeg: FFMPEG_PLACES };

/**
 * The settings the kits read for the programs they run, in the order check_setup reads them:
 * CHROME_PATH, FFMPEG_PATH and FFPROBE_PATH are the names most kits read, and launch-film reads
 * its own names.
 */
const CHROME_SETTINGS = ['CHROME_PATH', 'LAUNCH_FILM_CHROME'];
const FFMPEG_SETTINGS = ['FFMPEG_PATH', 'LAUNCH_FILM_FFMPEG'];
const FFPROBE_SETTINGS = ['FFPROBE_PATH', 'LAUNCH_FILM_FFPROBE'];
/**
 * Each ffprobe setting with the ffmpeg settings of the kits that read it, in their order: the
 * ffprobe beside the ffmpeg a kit runs is the one it comes with.
 */
const FFPROBE_BESIDE: Array<[string, string[]]> = [
  ['FFPROBE_PATH', ['FFMPEG_PATH', 'LAUNCH_FILM_FFMPEG']],
  ['LAUNCH_FILM_FFPROBE', ['LAUNCH_FILM_FFMPEG', 'FFMPEG_PATH']],
];
/**
 * launch-film's own settings, with the kits that read each, which check_setup speaks of while one
 * of them is on: reframekit reads launch-film's ffmpeg and ffprobe after FFMPEG_PATH and FFPROBE_PATH.
 */
const LAUNCH_FILM_SETTINGS: Record<string, string[]> = {
  LAUNCH_FILM_CHROME: ['launch-film'],
  LAUNCH_FILM_FFMPEG: ['launch-film', 'reframekit'],
  LAUNCH_FILM_FFPROBE: ['launch-film', 'reframekit'],
};
/** The ffmpeg settings of the kits that read other names than FFMPEG_PATH, in the order each reads them. */
const FFMPEG_READ: Record<string, string[]> = {
  'launch-film': ['LAUNCH_FILM_FFMPEG'],
  reframekit: ['FFMPEG_PATH', 'LAUNCH_FILM_FFMPEG'],
};
/**
 * The kits that read videos with ffprobe, each with the settings it reads it from, in its order: voiceoverfit reads every voice
 * with it too, a sound file's as a video's, from FFPROBE_PATH, else beside the ffmpeg FFMPEG_PATH names, else on PATH.
 */
const FFPROBE_READ: Record<string, string[]> = {
  'launch-film': ['LAUNCH_FILM_FFPROBE'],
  reframekit: ['FFPROBE_PATH', 'LAUNCH_FILM_FFPROBE'],
  easycaptionkit: ['FFPROBE_PATH'],
  voiceoverfit: ['FFPROBE_PATH'],
};

/**
 * MAKERSMCP_REFUSE_ADDRESSES, IP addresses and CIDR ranges separated by commas, reaches every kit
 * with the rest of makersmcp's environment, and the kits that read it refuse those addresses
 * besides their own rule, the address they are given included, and stop before any work that
 * opens an address while it does not parse. check_setup shows it while it is set.
 */
export const REFUSE_SETTING = 'MAKERSMCP_REFUSE_ADDRESSES';
/**
 * The kits that read it, each with the file beside its script that reads it and the function there
 * that says why a value does not parse: easyscreenshotkit's refusalsProblem() gives the words or "",
 * and easybrandkit's, easyfontkit's, launch-film's and easypresskit's refusedAddresses() throws them, all five by the same rule.
 * check_setup shows the words of the first that is there, easyscreenshotkit's when it is.
 */
const REFUSE_READERS: ReadonlyArray<{ kit: string; file: string[]; read: string }> = [
  { kit: 'easyscreenshotkit', file: ['lib', 'address.js'], read: 'refusalsProblem' },
  { kit: 'easybrandkit', file: ['lib', 'address.js'], read: 'refusedAddresses' },
  { kit: 'easyfontkit', file: ['lib', 'rule.js'], read: 'refusedAddresses' },
  { kit: 'launch-film', file: ['..', 'src', 'address.js'], read: 'refusedAddresses' },
  { kit: 'easypresskit', file: ['lib', 'address.js'], read: 'refusedAddresses' },
];
/** Whether an entry of MAKERSMCP_REFUSE_ADDRESSES, an IP address or a CIDR range, holds this one. */
function holds(entry: string, address: string): boolean {
  const [from, bits] = entry.split('/') as [string, string | undefined];
  const family = isIP(from) === 6 ? 'ipv6' : 'ipv4';
  if (isIP(from) !== isIP(address)) return false;
  try {
    const list = new BlockList();
    list.addSubnet(from, bits === undefined ? (family === 'ipv6' ? 128 : 32) : Number(bits), family);
    return list.check(address, family);
  } catch {
    // No range, which the kit says in its own words.
    return false;
  }
}

/** The entries of a value of MAKERSMCP_REFUSE_ADDRESSES, as its user wrote them. */
const refusedEntries = (value: string): string[] => value.split(',').map(entry => entry.trim()).filter(entry => entry !== '');

/** Whether a list of refused addresses holds 127.0.0.1, so it is there to keep the kits off this computer. */
const refusesThisComputer = (entries: readonly string[]): boolean => entries.some(entry => holds(entry, '127.0.0.1'));

/**
 * MAKERSMCP_REFUSE_ADDRESSES as the kits get it: a list that refuses 127.0.0.1 is one to keep them off this computer, so every other
 * address the computer has goes with it: the rest of 127.0.0.0/8, ::1 and those it has on its networks, as a public one, which IPv6
 * gives most computers, reaches the same programs. They are read with each job, as they change with the network and, by IPv6, from
 * day to day. A list that names ::1 and not 127.0.0.1, as one its user took 127.0.0.0/8 out of to have their own site opened, goes
 * as it is. Away from the address a kit is given, it refuses them all by its own rule.
 */
export function withOwnAddresses(value: string): string {
  const entries = refusedEntries(value);
  if (!refusesThisComputer(entries)) return value;
  // An address or a range goes in unless one entry holds it from end to end.
  const add = (range: string, ...ends: string[]) => {
    if (!entries.some(entry => ends.every(end => holds(entry, end)))) entries.push(range);
  };
  add('127.0.0.0/8', '127.0.0.0', '127.255.255.255');
  add('::1', '::1');
  try {
    for (const { address } of Object.values(os.networkInterfaces()).flatMap(found => found ?? [])) {
      if (isIP(address) !== 0 && !address.includes('%')) add(address, address);
    }
  } catch {
    // A system that does not let a program read them, as Android does not.
  }
  return entries.join(',');
}

/** The addresses of a long MAKERSMCP_REFUSE_ADDRESSES that check_setup writes out, before the count of the rest. */
const REFUSE_SHOWN = 10;

/** The settings that name the temp folder, as Node's os.tmpdir() reads them. */
const TEMP_SETTINGS = ['TMPDIR', 'TMP', 'TEMP'];

type Env = NodeJS.ProcessEnv;

/** Whether a setting names a file, as a program has to be: a folder, like a macOS app bundle, is none. */
function namesFile(value: string | undefined): value is string {
  if (!value) return false;
  try {
    return statSync(value).isFile();
  } catch {
    return false;
  }
}

/**
 * The whole path of the program `name` on PATH, as the kits' resolver finds it (src/program.ts): in PATH's absolute folders
 * alone, never in an empty entry, . or another relative one, which stand for the folder a program starts in, and on Windows
 * with .com and .exe after it alone, as Node.js starts a .bat or a .cmd only through a shell. With no PATH set at all, off
 * Windows, it is looked for in /usr/bin and /bin, as the system does. `cwd` is the folder the kits start in, from whose drive
 * Windows reads a folder of PATH from the root of a drive left unnamed.
 */
function onPath(name: string, env: Env, cwd: string): string | undefined {
  return findProgram(name, { env, cwd }) ?? undefined;
}

/**
 * The program a setting names, as the kits' resolver reads it (programPath): its whole path, the setting's own as path.resolve
 * leaves it when it is a whole path to a file, or as it is written when it has a .. in it and the system finds a file by it
 * (asWritten), and for a bare command name, like ffmpeg, the program of that name in PATH's absolute folders; 'relative' for a path
 * with a folder in it that is not whole, which a kit would read from the folder it starts in and the kits refuse; and nothing when
 * it names no program file: a folder, like a macOS app bundle, a file that is not there, or a command that is not on PATH.
 */
function programAt(value: string | undefined, env: Env, cwd: string): string | 'relative' | undefined {
  if (!value) return undefined;
  const at = programPath(value, { env, cwd });
  if ('relative' in at) return 'relative';
  if ('missing' in at) return undefined;
  return asWritten(value) ?? (namesFile(at.file) ? at.file : undefined);
}

/** The whole path of the program a setting names (programAt), or nothing for a relative path or no program file. */
function programOf(value: string | undefined, env: Env, cwd: string): string | undefined {
  const at = programAt(value, env, cwd);
  return at === 'relative' ? undefined : at;
}

/** The program the first of these settings that names one names. */
function fromEnv(env: Env, names: string[], cwd: string): string | undefined {
  return names.map(name => programOf(env[name], env, cwd)).find(Boolean);
}

/** A browser the kits can use: the one a setting names, else one on PATH, else one in its usual places. */
export function findChrome(env: Env = process.env, places: ProgramPlaces = PROGRAM_PLACES, cwd: string = process.cwd()): string | undefined {
  return fromEnv(env, CHROME_SETTINGS, cwd)
    ?? CHROME_NAMES.map(name => onPath(name, env, cwd)).find(Boolean)
    ?? places.chrome.find(namesFile);
}

/** The ffmpeg a setting names, else the one on PATH, else one where package managers put it: what check_setup reports. */
export function findFfmpeg(env: Env = process.env, places: ProgramPlaces = PROGRAM_PLACES, cwd: string = process.cwd()): string | undefined {
  return fromEnv(env, FFMPEG_SETTINGS, cwd) ?? onPath('ffmpeg', env, cwd) ?? places.ffmpeg.find(namesFile);
}

/** The ffprobe beside an ffmpeg, as it comes with it. */
function besideOf(ffmpeg: string | undefined): string | undefined {
  if (!ffmpeg) return undefined;
  const beside = path.join(path.dirname(ffmpeg), process.platform === 'win32' && /\.exe$/i.test(ffmpeg) ? 'ffprobe.exe' : 'ffprobe');
  return namesFile(beside) ? beside : undefined;
}

/**
 * The ffprobe the kits read videos with, which check_setup reports: the one FFPROBE_PATH or
 * LAUNCH_FILM_FFPROBE names, else the one beside the ffmpeg a setting names, else the one on PATH.
 */
export function findFfprobe(env: Env = process.env, cwd: string = process.cwd()): string | undefined {
  return fromEnv(env, FFPROBE_SETTINGS, cwd) ?? besideOf(fromEnv(env, FFMPEG_SETTINGS, cwd)) ?? onPath('ffprobe', env, cwd);
}

/**
 * The environment a kit runs with: the one given, with the Chrome, the ffmpeg and the ffprobe
 * check_setup reports under each name a kit reads them by, so every kit runs the program
 * check_setup names. A name that names a program is kept, as the user's choice for the kits
 * that read it, as its whole path: a whole path to a file as path.resolve leaves it, or as it is
 * written where a .. in it goes up from where a link leads (asWritten), and a bare command name,
 * like ffmpeg, as the program of that name in PATH's absolute folders (src/program.ts), never a
 * bare name, which a kit would look up from the folder it starts in, where PATH holds . or an
 * empty entry. Any other name gets the program a setting names under
 * another of its names, so FFMPEG_PATH, which check_setup tells the user to set, reaches launch-film as
 * LAUNCH_FILM_FFMPEG, with FFPROBE_PATH and LAUNCH_FILM_FFPROBE the ffprobe beside it, and
 * FFPROBE_PATH reaches launch-film as LAUNCH_FILM_FFPROBE. Without such a setting,
 * a name that is not set gets the program found on PATH or in its usual places, which not
 * every kit looks in, while a setting that names no program file, like a folder, or a path
 * from no folder in particular, like bin/chromium, is left as the user set it: check_setup
 * names it, and LocalBackend starts no tool that reads a program from it (settingProblems).
 * Its PATH holds PATH's absolute folders alone, and /usr/bin and /bin off Windows where none is
 * left (wholePath), and its temp folder is a whole path (TEMP_SETTINGS). `cwd` is the folder the
 * kits start in.
 */
export function kitEnvironment(env: Env = process.env, places: ProgramPlaces = PROGRAM_PLACES, cwd: string = process.cwd()): Env {
  // The resolver keeps what it found for a run, as a kit's process is one run, while makersmcp's goes on through many jobs. Each job
  // and each check_setup makes its environment here once, at a stretch, so each looks anew and uses one answer, an ffmpeg or a
  // browser removed or replaced meanwhile is found where it is now, and a job already begun keeps the paths it was given.
  forgetPrograms();
  const out: Env = { ...env };
  // The sites' passwords stay with makersmcp, which gives a kit the one of the site it opens (logins.ts): neither a kit nor a browser
  // or an ffmpeg it starts gets the setting.
  // Windows takes a variable by its name in any letter case, so every spelling of the two counts.
  for (const [name, value] of Object.entries(out)) {
    if (name.toUpperCase() === LOGIN_SETTING) delete out[name];
    if (name.toUpperCase() === REFUSE_SETTING && value) out[name] = withOwnAddresses(value);
  }
  const give = (names: string[], set: string | undefined, found: string | undefined) => {
    for (const name of names) {
      const own = programOf(out[name], env, cwd);
      if (own) {
        out[name] = own;
        continue;
      }
      const program = set ?? (out[name] ? undefined : found);
      if (program) out[name] = program;
    }
  };
  give(CHROME_SETTINGS, fromEnv(env, CHROME_SETTINGS, cwd), findChrome(env, places, cwd));
  give(FFMPEG_SETTINGS, fromEnv(env, FFMPEG_SETTINGS, cwd), findFfmpeg(env, places, cwd));
  // ffprobe comes with ffmpeg, so a setting for an ffmpeg brings the ffprobe beside it, to each ffprobe name the one
  // beside the ffmpeg its kits run, and a setting for an ffprobe reaches every name.
  const probe = fromEnv(env, FFPROBE_SETTINGS, cwd);
  for (const [name, ffmpegs] of FFPROBE_BESIDE) {
    give([name], probe ?? besideOf(fromEnv(env, ffmpegs, cwd)), besideOf(fromEnv(out, ffmpegs, cwd)) ?? onPath('ffprobe', out, cwd));
  }
  // A kit starts in `cwd`, so a temp folder given from no folder in particular, as TMPDIR=./tmp, which os.tmpdir() and the programs a
  // kit starts read, would name another one there: it is made whole from the folder makersmcp runs in, where it was given.
  for (const name of TEMP_SETTINGS) {
    const dir = out[name];
    if (!dir || path.isAbsolute(dir)) continue;
    try {
      out[name] = path.resolve(dir);
    } catch {
      // The folder makersmcp runs in is gone, and the temp folder with it.
    }
  }
  // The PATH a kit gets holds PATH's absolute folders alone, as the kits hand the programs they start (wholePath), so a kit and
  // every program it starts by a bare name, as a browser's wrapper script starts readlink, find none in the folder they start in.
  return wholePath(out, { cwd });
}

/**
 * The settings a kit reads the programs it runs from, one list for each program, in the order
 * the kit reads them, so the first one set is the one it runs: CHROME_PATH and FFMPEG_PATH,
 * and launch-film's own names for launch-film, which reads CHROME_PATH after
 * LAUNCH_FILM_CHROME; reframekit reads LAUNCH_FILM_FFMPEG after FFMPEG_PATH; and ffprobe,
 * which comes with ffmpeg, as each kit that reads videos with it does (FFPROBE_READ). `needs`
 * are the programs the tool runs, chrome and ffmpeg.
 */
export function settingsRead(kit: string, needs: readonly string[]): string[][] {
  const lists: string[][] = [];
  if (needs.includes('chrome')) lists.push(kit === 'launch-film' ? ['LAUNCH_FILM_CHROME', 'CHROME_PATH'] : ['CHROME_PATH']);
  if (needs.includes('ffmpeg')) {
    lists.push(Object.hasOwn(FFMPEG_READ, kit) ? FFMPEG_READ[kit]! : ['FFMPEG_PATH']);
    if (Object.hasOwn(FFPROBE_READ, kit)) lists.push(FFPROBE_READ[kit]!);
  }
  return lists;
}

/**
 * check_setup's line for a setting that names no program file, which the kits that read it cannot
 * run, and a tool's refusal while one does. The value is written as shownPath writes a path, since
 * a client's settings and a project's MCP config give it, not a call.
 */
function noProgram(name: string, value: string): string {
  return `${name}: ${shownPath(value)} is no program file, so the kits that read ${name} cannot run it. Point it at the program, or take it out.`;
}

/**
 * check_setup's line for a setting that names a program by a path from no folder in particular, like bin/chromium, which a kit
 * would read from the folder it starts in and the kits refuse, and a tool's refusal while one does.
 */
function relativeProgram(name: string, value: string): string {
  return `${name}: ${shownPath(value)} is a path from no folder in particular, which a kit would read from the folder it starts in, so the kits that read ${name} cannot run it. Give the program's whole path, or its name on PATH.`;
}

/** check_setup's line for a setting a kit cannot run a program from (programAt), or nothing for one it can. */
function settingLine(name: string, env: Env, cwd: string): string | undefined {
  const at = programAt(env[name], env, cwd);
  if (at === 'relative') return relativeProgram(name, env[name]!);
  return at ? undefined : noProgram(name, env[name]!);
}

/**
 * Why a tool cannot run here, in check_setup's words: for each program it runs, a list of
 * settingsRead, the setting it reads that program from when that one names no program file, or
 * names one by a path from no folder in particular. `env` is the environment the kits run with
 * (kitEnvironment), `cwd` the folder they start in. Empty when it can run.
 */
export function settingProblems(env: Env, lists: string[][], cwd: string = process.cwd()): string[] {
  const problems = new Set<string>();
  for (const names of lists) {
    const name = names.find(entry => env[entry]);
    const line = name ? settingLine(name, env, cwd) : undefined;
    if (line) problems.add(line);
  }
  return [...problems];
}

/**
 * Why no path from the folder makersmcp was started in leads anywhere, in words, where `error` is what process.cwd() throws as the
 * system does not give that folder's own path, and else nothing: the folder is gone, or its path is longer than the system takes, or
 * makersmcp has no permission for it, as macOS answers in a folder the terminal was not let into. Only a relative --out,
 * MAKERSMCP_OUT or --kit-path is read from it: the kits start in the folder files go to (defaultOutDir).
 */
export function startFolderProblem(error: unknown): string | undefined {
  const { code, syscall } = (error ?? {}) as NodeJS.ErrnoException;
  if (syscall !== 'uv_cwd') return undefined;
  if (code === 'ENOENT') return 'The folder makersmcp was started in is not there any more: run it from one that is there.';
  if (code === 'ENOBUFS' || code === 'ERANGE' || code === 'ENAMETOOLONG') {
    return 'The folder makersmcp was started in has a path longer than the system takes: run it from a folder nearer the root.';
  }
  return `The system does not give the path of the folder makersmcp was started in (${code}): run it from another folder.`;
}

/**
 * Where the kits save: MAKERSMCP_OUT, else the folder makersmcp was started in
 * (an agent's project), else ~/makersmcp when that folder is / or read-only, or
 * one the system gives no path of (startFolderProblem).
 */
export function defaultOutDir(): string {
  const given = process.env['MAKERSMCP_OUT'];
  if (given) return path.resolve(expandHome(given));
  try {
    const cwd = process.cwd();
    if (path.parse(cwd).root !== cwd) {
      accessSync(cwd, constants.W_OK);
      return cwd;
    }
  } catch {
    // Not writable, or gone: fall through.
  }
  return path.join(os.homedir(), 'makersmcp');
}

function writable(dir: string): boolean {
  try {
    accessSync(dir, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * The most bytes of the folder the kits save in, --out or MAKERSMCP_OUT, as a whole path: room in it for a folder of a name's
 * most, NAME_MOST bytes, within the PATH_MOST bytes a path may have, as each kit's own default folder is made there.
 */
export const SAVE_FOLDER_MOST = PATH_MOST - 1 - NAME_MOST;

/**
 * Why the folder the kits save in is too long for them, in words, or nothing: past SAVE_FOLDER_MOST, or, where it is not there yet,
 * with a name still to be made longer than a disk takes, or than its own does, which the disk is asked with nothing made. What is there
 * of it, like the folder makersmcp starts in, has names its disk took.
 */
export function folderLengthProblem(dir: string): string | undefined {
  const many = (count: number) => count.toLocaleString('en-US');
  const bytes = Buffer.byteLength(dir, 'utf8');
  if (bytes > SAVE_FOLDER_MOST) {
    return `It is ${many(bytes)} bytes as a whole path, more than the ${many(SAVE_FOLDER_MOST)} makersmcp takes for the folder the kits save in, which leaves room in it for a folder of ${NAME_MOST} bytes within the ${many(PATH_MOST)} a path may have. Set --out or MAKERSMCP_OUT to a folder with a shorter path.`;
  }
  const there = nearestThere(dir);
  const long = nameTooLong(dir, there) ?? pastDisk(dir, there);
  return long === undefined ? undefined : `It ${long.why}. Set --out or MAKERSMCP_OUT to a folder with a shorter ${long.shorter}.`;
}

/**
 * Whether the kits can save in a folder, in words, or nothing when they can: first whether its path is too long for them
 * (folderLengthProblem), where the system would only say a folder is not there. The folder above it that the words name is
 * written as shownPath writes a path, as check_setup writes the folder.
 */
export function folderProblem(dir: string): string | undefined {
  const length = folderLengthProblem(dir);
  if (length) return length;
  const fix = 'Set --out or MAKERSMCP_OUT to a folder you can write to.';
  if (existsSync(dir)) {
    if (!statSync(dir).isDirectory()) return `It is a file, not a folder, so no kit can save there. ${fix}`;
    return writable(dir) ? undefined : `It cannot be written to, so no kit can save there. ${fix}`;
  }
  const above = nearestThere(path.dirname(dir));
  return existsSync(above) && statSync(above).isDirectory() && writable(above)
    ? 'It does not exist yet; the first job makes it.'
    : `It does not exist, and it cannot be made in ${shownPath(above)}. ${fix}`;
}

/**
 * The kits here that read MAKERSMCP_REFUSE_ADDRESSES, each with what it says of a value: why it does
 * not parse, in the kit's own words, or "" when it parses. A kit is one of them when it runs here, a
 * checkout --kit-path names among them, and the file beside its script that reads the setting has
 * the function that says so: a kit from before that setting reads none, and refuses no more.
 */
function refusalReaders(kits: Array<InstalledKit | MissingKit>): Array<{ kit: string; problem: (value: string) => string }> {
  const readers: Array<{ kit: string; problem: (value: string) => string }> = [];
  for (const { kit: name, file, read } of REFUSE_READERS) {
    const kit = kits.find(entry => entry.definition.kit === name);
    if (!kit || !isInstalled(kit)) continue;
    let parse: unknown;
    try {
      parse = (createRequire(kit.script)(path.join(path.dirname(kit.script), ...file)) as Record<string, unknown>)[read];
    } catch {
      // A checkout that does not load it.
      continue;
    }
    if (typeof parse !== 'function') continue;
    readers.push({
      kit: name,
      problem: value => {
        try {
          const said = parse(value);
          return read === 'refusalsProblem' ? String(said ?? '') : '';
        } catch (error) {
          return error instanceof Error ? error.message : String(error);
        }
      },
    });
  }
  return readers;
}

/**
 * check_setup's line for a MAKERSMCP_REFUSE_ADDRESSES that holds an address or anything else,
 * or undefined: the addresses, the first REFUSE_SHOWN of a long list, with what the kits that
 * read it do with them, or the words of the first of them for why it does not parse; that no kit
 * that is on reads it, when `kits`, the kits that are on, hold none of REFUSE_READERS'. The words
 * quote the value as the kit escapes it: easyscreenshotkit every character but printable ASCII,
 * while easybrandkit, easyfontkit, launch-film and easypresskit quote it as JSON does, which escapes the C0
 * controls and leaves DEL, a C1 control, a bidi control or a tag character as it is. So the words,
 * and the addresses too, which a kit takes as IP addresses or CIDR ranges, are written as shownPath
 * writes a path: a client's settings and a project's MCP config give the value, not a call.
 */
function refusalsLine(value: string | undefined, kits: Array<InstalledKit | MissingKit>): string | undefined {
  const entries = refusedEntries(value ?? '');
  if (!entries.length) return undefined;
  const readers = refusalReaders(kits);
  if (!readers.length) {
    // With none of those kits on, the setting changes nothing here; with one from before the setting on, nothing says.
    const on = REFUSE_READERS.some(({ kit: name }) => kits.some(entry => entry.definition.kit === name));
    return on ? `${REFUSE_SETTING} is set, and no kit here that reads it says whether it parses.` : `${REFUSE_SETTING} is set, and no kit that is on here reads it.`;
  }
  const names = inWords(readers.map(reader => reader.kit).sort());
  const one = readers.length === 1;
  const problem = readers[0]!.problem(value!);
  if (problem) return `${shownPath(problem)} Until then, ${names} ${one ? 'stops' : 'stop'} on it before any work that opens an address.`;
  const more = entries.length > REFUSE_SHOWN ? ` and ${entries.length - REFUSE_SHOWN} more` : '';
  const own = refusesThisComputer(entries) ? ', and with it every other address of this computer' : '';
  return `${REFUSE_SETTING}: ${shownPath(entries.slice(0, REFUSE_SHOWN).join(','))}${more}${own}. ${names} ${one ? 'refuses' : 'refuse'} these addresses besides ${one ? 'its' : 'their'} own rule, the address ${one ? 'it is' : 'they are'} given included.`;
}

/**
 * The setup in words: kits, their state, the browser, ffmpeg and, while a kit that reads
 * videos with it is on (FFPROBE_READ), ffprobe, the folder, with `kept` that makersmcp reads and
 * saves files in it alone (--confine), and, while each is set, MAKERSMCP_REFUSE_ADDRESSES
 * (refusalsLine) and the sites of MAKERSMCP_SITE_LOGIN (loginsLine). `env` is the environment the kits run with, this
 * process's by default, so each line names the program the kits run, and a setting that names
 * no program file, which the kits that read it cannot run, gets a line of its own. The ffmpeg
 * line stays "ffmpeg: <path>" alone, which a service's check reads. Every path and value of the
 * report that no call gave, the folder and the folder above it, a program found or set, a kit's
 * folder and its version, a setting's value, is written as shownPath writes a path, so an
 * ordinary path reads as it is and a control, bidi or tag character in one reaches no client as
 * it is.
 */
export function setupReport(options: {
  version: string;
  baseDir: string;
  kits: Array<InstalledKit | MissingKit>;
  enabled: Set<string>;
  kept?: boolean;
  env?: Env;
  places?: ProgramPlaces;
}): string {
  const places = options.places ?? PROGRAM_PLACES;
  // The kits start in the folder files go to (LocalBackend), from whose drive Windows reads a folder from a drive's root.
  const cwd = options.baseDir;
  const env = kitEnvironment(options.env ?? process.env, places, cwd);
  const launchFilm = options.enabled.has('launch-film');
  const probing = Object.keys(FFPROBE_READ).filter(kit => options.enabled.has(kit));
  const chrome = findChrome(env, places, cwd);
  const ffmpeg = findFfmpeg(env, places, cwd);
  const problem = folderProblem(options.baseDir);
  const lines = [
    `## makersmcp ${options.version}`,
    '',
    `Node ${process.versions.node}. Files go to ${shownPath(options.baseDir)} (set it with --out or MAKERSMCP_OUT).${options.kept ? ' No file outside it is read or written (--confine or MAKERSMCP_CONFINE).' : ''}${problem ? ` ${problem}` : ''}`,
    '',
    'Kits:',
  ];
  for (const kit of options.kits) {
    const { definition } = kit;
    const tools = definition.tools.map(tool => tool.name).join(', ');
    const needs = definition.needs.length
      ? ` Needs ${definition.needs.map(need => NEED_NAMES[need] ?? need).join(' and ')}.`
      : '';
    let state: string;
    if (!isInstalled(kit)) state = `not available: ${kit.reason}.`;
    else if (!options.enabled.has(definition.kit)) state = `${kit.version}, turned off by --kits.`;
    else state = `${kit.version}, on. Tools: ${tools}.${needs}`;
    lines.push(`- ${definition.kit} (${definition.field}): ${state}`);
  }
  // A setting that names no program file, which the kits that read it cannot run; launch-film's own only while a kit
  // that reads it is on.
  const read = (name: string) => !Object.hasOwn(LAUNCH_FILM_SETTINGS, name) || LAUNCH_FILM_SETTINGS[name]!.some(kit => options.enabled.has(kit));
  const unusable = (names: string[]) => names
    .filter(name => read(name) && env[name])
    .map(name => settingLine(name, env, cwd))
    .filter((line): line is string => line !== undefined);
  // launch-film runs its own when the user set it apart.
  const own = (name: string, found: string | undefined) => {
    const program = fromEnv(env, [name], cwd);
    return launchFilm && program && found && program !== found ? `${shownPath(program)} (${name})` : undefined;
  };
  const ownChrome = own('LAUNCH_FILM_CHROME', chrome);
  const ownFfmpeg = own('LAUNCH_FILM_FFMPEG', ffmpeg);
  lines.push(
    '',
    `Chrome: ${chrome ? shownPath(chrome) : 'not found in the usual places. Install Chrome, Chromium, Edge or Brave, or set CHROME_PATH.'}`,
    ...(ownChrome ? [`launch-film's Chrome: ${ownChrome}`] : []),
    ...unusable(CHROME_SETTINGS),
    `ffmpeg: ${ffmpeg ? shownPath(ffmpeg) : 'not found on PATH. Install ffmpeg or set FFMPEG_PATH.'}`,
    ...(ownFfmpeg ? [`launch-film's ffmpeg: ${ownFfmpeg}`] : []),
    ...unusable(FFMPEG_SETTINGS),
  );
  // ffprobe, while a kit that reads videos with it is on.
  if (probing.length) {
    const ffprobe = findFfprobe(env, cwd);
    const ownFfprobe = own('LAUNCH_FILM_FFPROBE', ffprobe);
    // launch-film reads its logos and screens with it too, and voiceoverfit every voice, a sound file's as a video's.
    const others = probing.filter(kit => kit !== 'launch-film' && kit !== 'voiceoverfit');
    const readers = [
      ...(launchFilm ? ['launch-film reads videos and pictures with it'] : []),
      ...(others.length ? [`${inWords(others)} ${others.length > 1 ? 'read' : 'reads'} videos with it`] : []),
      ...(probing.includes('voiceoverfit') ? ['voiceoverfit reads every voice and video with it'] : []),
    ].join(', and ');
    lines.push(
      `ffprobe: ${ffprobe ? shownPath(ffprobe) : `not found beside ffmpeg or on PATH. ${readers}: install it with ffmpeg, or set FFPROBE_PATH.`}`,
      ...(ownFfprobe ? [`launch-film's ffprobe: ${ownFfprobe}`] : []),
      ...unusable(FFPROBE_SETTINGS),
    );
  }
  // Of the kits that are on: one turned off by --kits runs nothing here, so it refuses nothing.
  const refusals = refusalsLine((options.env ?? process.env)[REFUSE_SETTING], options.kits.filter(kit => options.enabled.has(kit.definition.kit)));
  if (refusals) lines.push('', refusals);
  // Read from the settings as given, as no kit gets this one (kitEnvironment).
  const logins = loginsLine((options.env ?? process.env)[LOGIN_SETTING], options.enabled);
  if (logins) lines.push('', logins);
  return lines.join('\n');
}

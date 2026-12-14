import { accessSync, constants, existsSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { expandHome } from './args.js';
import { isInstalled, type InstalledKit, type MissingKit } from './kits.js';
import { shownPath } from './quoted.js';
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
const REFUSE_SETTING = 'MAKERSMCP_REFUSE_ADDRESSES';
/**
 * The kits that read it, each with the file beside its script that reads it and the function there
 * that says why a value does not parse: easyscreenshotkit's refusalsProblem() gives the words or "",
 * and easybrandkit's and launch-film's refusedAddresses() throws them, all three by the same rule.
 * check_setup shows the words of the first that is there, easyscreenshotkit's when it is.
 */
const REFUSE_READERS: ReadonlyArray<{ kit: string; file: string[]; read: string }> = [
  { kit: 'easyscreenshotkit', file: ['lib', 'address.js'], read: 'refusalsProblem' },
  { kit: 'easybrandkit', file: ['lib', 'address.js'], read: 'refusedAddresses' },
  { kit: 'launch-film', file: ['..', 'src', 'address.js'], read: 'refusedAddresses' },
];
/** The addresses of a long MAKERSMCP_REFUSE_ADDRESSES that check_setup writes out, before the count of the rest. */
const REFUSE_SHOWN = 10;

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

function onPath(name: string, env: Env): string | undefined {
  const names = process.platform === 'win32' ? [`${name}.exe`, name] : [name];
  for (const dir of (env['PATH'] ?? '').split(path.delimiter).filter(Boolean)) {
    for (const candidate of names) {
      const full = path.join(dir, candidate);
      if (namesFile(full)) return full;
    }
  }
  return undefined;
}

/** A bare command name, like ffmpeg, with no folder in it: a kit that spawns it finds it on PATH. */
function isCommand(value: string): boolean {
  return !value.includes('/') && !(process.platform === 'win32' && value.includes('\\'));
}

/**
 * The program a setting names, the way a kit spawns it: a path when it names a file, and a
 * bare command name, like ffmpeg, as the program of that name on PATH. Nothing when it names
 * no program file: a folder, like a macOS app bundle, a file that is not there, or a command
 * that is not on PATH.
 */
function programOf(value: string | undefined, env: Env): string | undefined {
  if (!value) return undefined;
  if (isCommand(value)) return onPath(value, env);
  return namesFile(value) ? value : undefined;
}

/** The program the first of these settings that names one names. */
function fromEnv(env: Env, names: string[]): string | undefined {
  return names.map(name => programOf(env[name], env)).find(Boolean);
}

/** A browser the kits can use: the one a setting names, else one on PATH, else one in its usual places. */
export function findChrome(env: Env = process.env, places: ProgramPlaces = PROGRAM_PLACES): string | undefined {
  return fromEnv(env, CHROME_SETTINGS)
    ?? CHROME_NAMES.map(name => onPath(name, env)).find(Boolean)
    ?? places.chrome.find(namesFile);
}

/** The ffmpeg a setting names, else the one on PATH, else one where package managers put it: what check_setup reports. */
export function findFfmpeg(env: Env = process.env, places: ProgramPlaces = PROGRAM_PLACES): string | undefined {
  return fromEnv(env, FFMPEG_SETTINGS) ?? onPath('ffmpeg', env) ?? places.ffmpeg.find(namesFile);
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
export function findFfprobe(env: Env = process.env): string | undefined {
  return fromEnv(env, FFPROBE_SETTINGS) ?? besideOf(fromEnv(env, FFMPEG_SETTINGS)) ?? onPath('ffprobe', env);
}

/**
 * The environment a kit runs with: the one given, with the Chrome, the ffmpeg and the ffprobe
 * check_setup reports under each name a kit reads them by, so every kit runs the program
 * check_setup names. A name that names a program is kept, as the user's choice for the kits
 * that read it: a path to a file as it is, and a bare command name, like ffmpeg, as the
 * program of that name on PATH, which a kit that spawns it runs, and which a kit that looks
 * for a file, like easyscreenshotkit, then finds too. Any other name gets the program a
 * setting names under another of its names, so
 * FFMPEG_PATH, which check_setup tells the user to set, reaches launch-film as
 * LAUNCH_FILM_FFMPEG, with FFPROBE_PATH and LAUNCH_FILM_FFPROBE the ffprobe beside it, and
 * FFPROBE_PATH reaches launch-film as LAUNCH_FILM_FFPROBE. Without such a setting,
 * a name that is not set gets the program found on PATH or in its usual places, which not
 * every kit looks in, while a setting that names no program file, like a folder, is left as
 * the user set it: check_setup names it, and LocalBackend starts no tool that reads a
 * program from it (settingProblems).
 */
export function kitEnvironment(env: Env = process.env, places: ProgramPlaces = PROGRAM_PLACES): Env {
  const out: Env = { ...env };
  const give = (names: string[], set: string | undefined, found: string | undefined) => {
    for (const name of names) {
      const own = programOf(out[name], env);
      if (own) {
        out[name] = own;
        continue;
      }
      const program = set ?? (out[name] ? undefined : found);
      if (program) out[name] = program;
    }
  };
  give(CHROME_SETTINGS, fromEnv(env, CHROME_SETTINGS), findChrome(env, places));
  give(FFMPEG_SETTINGS, fromEnv(env, FFMPEG_SETTINGS), findFfmpeg(env, places));
  // ffprobe comes with ffmpeg, so a setting for an ffmpeg brings the ffprobe beside it, to each ffprobe name the one
  // beside the ffmpeg its kits run, and a setting for an ffprobe reaches every name.
  const probe = fromEnv(env, FFPROBE_SETTINGS);
  for (const [name, ffmpegs] of FFPROBE_BESIDE) {
    give([name], probe ?? besideOf(fromEnv(env, ffmpegs)), besideOf(fromEnv(out, ffmpegs)) ?? onPath('ffprobe', out));
  }
  return out;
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
 * Why a tool cannot run here, in check_setup's words: for each program it runs, a list of
 * settingsRead, the setting it reads that program from when that one names no program file.
 * `env` is the environment the kits run with (kitEnvironment). Empty when it can run.
 */
export function settingProblems(env: Env, lists: string[][]): string[] {
  const problems = new Set<string>();
  for (const names of lists) {
    const name = names.find(entry => env[entry]);
    if (name && !programOf(env[name], env)) problems.add(noProgram(name, env[name]!));
  }
  return [...problems];
}

/**
 * Where the kits save: MAKERSMCP_OUT, else the folder makersmcp was started in
 * (an agent's project), else ~/makersmcp when that folder is / or read-only.
 */
export function defaultOutDir(): string {
  const given = process.env['MAKERSMCP_OUT'];
  if (given) return path.resolve(expandHome(given));
  const cwd = process.cwd();
  try {
    if (path.parse(cwd).root !== cwd) {
      accessSync(cwd, constants.W_OK);
      return cwd;
    }
  } catch {
    // Not writable: fall through.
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
 * Whether the kits can save in a folder, in words, or nothing when they can. The folder above it
 * that the words name is written as shownPath writes a path, as check_setup writes the folder.
 */
export function folderProblem(dir: string): string | undefined {
  const fix = 'Set --out or MAKERSMCP_OUT to a folder you can write to.';
  if (existsSync(dir)) {
    if (!statSync(dir).isDirectory()) return `It is a file, not a folder, so no kit can save there. ${fix}`;
    return writable(dir) ? undefined : `It cannot be written to, so no kit can save there. ${fix}`;
  }
  let above = path.dirname(dir);
  while (!existsSync(above) && path.dirname(above) !== above) above = path.dirname(above);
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
 * quote the value as the kit escapes it: easyscreenshotkit 0.1.4 every character but printable
 * ASCII, while easybrandkit 0.4.4 and launch-film 0.3.3 quote it as JSON does, which escapes the
 * C0 controls and leaves DEL, a C1 control, a bidi control or a tag character as it is. So the
 * words, and the addresses too, which a kit takes as IP addresses or CIDR ranges, are written as
 * shownPath writes a path: a client's settings and a project's MCP config give the value, not a
 * call.
 */
function refusalsLine(value: string | undefined, kits: Array<InstalledKit | MissingKit>): string | undefined {
  const entries = (value ?? '').split(',').map(entry => entry.trim()).filter(Boolean);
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
  return `${REFUSE_SETTING}: ${shownPath(entries.slice(0, REFUSE_SHOWN).join(','))}${more}. ${names} ${one ? 'refuses' : 'refuse'} these addresses besides ${one ? 'its' : 'their'} own rule, the address ${one ? 'it is' : 'they are'} given included.`;
}

/**
 * The setup in words: kits, their state, the browser, ffmpeg and, while a kit that reads
 * videos with it is on (FFPROBE_READ), ffprobe, the folder and, while it is set,
 * MAKERSMCP_REFUSE_ADDRESSES (refusalsLine). `env` is the environment the kits run with, this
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
  env?: Env;
  places?: ProgramPlaces;
}): string {
  const places = options.places ?? PROGRAM_PLACES;
  const env = kitEnvironment(options.env ?? process.env, places);
  const launchFilm = options.enabled.has('launch-film');
  const probing = Object.keys(FFPROBE_READ).filter(kit => options.enabled.has(kit));
  const chrome = findChrome(env, places);
  const ffmpeg = findFfmpeg(env, places);
  const problem = folderProblem(options.baseDir);
  const lines = [
    `## makersmcp ${options.version}`,
    '',
    `Node ${process.versions.node}. Files go to ${shownPath(options.baseDir)} (set it with --out or MAKERSMCP_OUT).${problem ? ` ${problem}` : ''}`,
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
    .filter(name => read(name) && env[name] && !programOf(env[name], env))
    .map(name => noProgram(name, env[name]!));
  // launch-film runs its own when the user set it apart.
  const own = (name: string, found: string | undefined) => {
    const program = fromEnv(env, [name]);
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
    const ffprobe = findFfprobe(env);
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
  const refusals = refusalsLine(env[REFUSE_SETTING], options.kits.filter(kit => options.enabled.has(kit.definition.kit)));
  if (refusals) lines.push('', refusals);
  return lines.join('\n');
}

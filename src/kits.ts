import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expandHome } from './args.js';
import { shownPath } from './quoted.js';
import { textProblems, type TextKind } from './texts.js';

/**
 * A kit is a command line tool in its own repository and npm package. makersmcp
 * knows nothing about any kit in code: each one is described by a JSON file in
 * kits/, and that file says which package to run, which tools it has and how
 * each tool's parameters become the kit's arguments.
 */

export type ParamType =
  | 'url'
  | 'url_or_path'
  | 'path'
  | 'text_or_path'
  | 'string'
  | 'integer'
  | 'number'
  | 'boolean'
  | 'enum'
  | 'list'
  | 'repeat';

export interface ParamDefinition {
  type: ParamType;
  description: string;
  /**
   * What the agent reads instead when the kits run on a hosted server, where a file
   * comes as a link or as job:<job_id>/<path>. It replaces the usual words about links.
   */
  hostedDescription?: string;
  required?: boolean;
  /** The kit's flag. A parameter without one is used in `args`. */
  flag?: string;
  /** For booleans: the flag is passed when the value equals this (default true). */
  when?: boolean;
  /** Allowed values for enum, and for each item of a list. */
  values?: string[];
  /**
   * For text_or_path: a regular expression for the text the kit takes, like a list of
   * seconds. A value it does not match in full is a file.
   */
  pattern?: string;
  /**
   * For url_or_path, when the kit tells a file from an address by the value itself: a
   * regular expression for the values it takes for a file, matched in full, like any
   * value that ends in .json. A link it matches is refused, since the kit would look for
   * it on disk, and so is a file it does not match, since the kit would read it as an address.
   */
  filePattern?: string;
  /**
   * For a file the kit reads as JSON, like a film.json: the places in it that name other
   * files the kit reads, each a path from that file's folder, like brand and clips.image for
   * the image of each clip. A job does not start while another writes in a folder that holds
   * one of them, as for the file itself (LocalBackend).
   */
  reads?: string[];
  min?: number;
  max?: number;
  /**
   * The kit's own default, in words or as a value, for the texts only: {default:<tool>.<param>}
   * in a playbook or a description shows it. makersmcp never passes it to the kit.
   */
  default?: unknown;
  /**
   * The value a hosted server gives the parameter when a call leaves it out: its schema there
   * shows it as the default, the call reaches the backend with it, and {default:<tool>.<param>}
   * shows it in a hosted text. `default` stays the kit's own, here. On a local parameter, which
   * the hosted tools leave out, every hosted call has it, like 1 for launch-film's jobs, since
   * two clips at once can run a hosted job out of its memory.
   */
  hostedDefault?: unknown;
  /**
   * "local": the parameter is left out of the tools a hosted server lists, like keep, whose
   * files a hosted job sweeps away, or jobs, which a hosted job always gets as its hostedDefault.
   */
  where?: 'local';
}

export interface OutDefinition {
  /** The kit's flag for its folder. Without one, the folder is only reported. */
  flag?: string;
  /** The folder's name, with {host}, {dir:param} and {stem:param}. */
  name: string;
  /**
   * Where the kit saves when `name` cannot be filled, like {host} for a file. The kit
   * picks that folder itself and takes no flag for it, so out_dir cannot move it.
   */
  otherwise?: string;
  /**
   * The kit starts only in a folder that is empty or holds an earlier run of its own, whose
   * files it replaces, and stops in any other, as easybrandkit does. out_dir's description says so.
   */
  ownOnly?: boolean;
  /**
   * The parameter whose file the folder's runs are of, like video for reframekit: the kit starts
   * only in a folder that is empty or holds an earlier run of any of its tools for that same file,
   * and stops in any other. out_dir's description says so.
   */
  runsOf?: string;
  /**
   * The files a run writes in the folder, by name, like the demo's demo.mp4 and steps.json.
   * makersmcp does not start the kit when a file the call gives is one of them, since the kit
   * would write over it.
   */
  runFiles?: string[];
  /**
   * Folders in the folder given with `flag` that the kit deletes and makes again, like
   * brand, each with how to tell one a kit made. makersmcp does not start the kit when it
   * finds the kit would lose anything else there. It tells folders apart by what the disk
   * says they are, so such a folder in another letter case, through a link or where a
   * mount shows it again is still that folder. It checks only before the kit starts, and
   * cannot tell a folder mounted from the same disk where it checks, like pages in brand
   * or an out_dir in the kit given, from any other folder.
   */
  replaces?: Record<string, ReplacedFolder>;
}

/** A folder a kit deletes and makes again, and the files a kit puts in one. */
export interface ReplacedFolder {
  /** The file such a folder always holds, like brand.json. */
  marker: string;
  /** The marker is JSON, and its "version" is this, like 1. */
  version?: number;
  /** The other files a kit writes there, like BRAND.md or pages/home.md. */
  files?: string[];
  /**
   * Where the marker, read as JSON, names the rest of the files, by name: logos.file is
   * the file of each of its logos, and stores.assets.file each file of each store's assets.
   */
  lists?: string[];
  /**
   * The parameter that gives the kit a folder like this to copy in, as the folder or a
   * file in it. When that is this folder by its path, the kit uses it where it is and
   * deletes nothing. Any other, it deletes this folder and copies that one in its place, so
   * a file that one holds too under the same name, byte for byte, comes back. This folder
   * under another path, a folder in it, one around it and one whose marker is a link into
   * it are refused: the kit would delete the folder it copies, or the marker it reads from
   * the copy, or copy a folder into itself.
   */
  from?: string;
  /**
   * When the kit, not given `from`, deletes the folder only for some addresses, like an
   * App Store page's: those addresses. For any other one it makes the folder again where
   * it is, replacing a kit's own files and keeping the rest.
   */
  addresses?: ReplacedFor;
  /**
   * The other names a kit writes in such a folder, as a regular expression matched in
   * full, like logo-\d+\.png. Making the folder again where it is, the kit replaces a file
   * with such a name even when the marker does not list it, and on a disk that ignores
   * letter case one with such a name in other letters or with a character the disk leaves
   * out, so makersmcp matches these names, the marker and `files` that way too.
   */
  names?: string;
}

/** The addresses a kit deletes a folder for. */
export interface ReplacedFor {
  /** A regular expression for them, matched in full against the address as given and as a URL parser writes it. */
  pattern: string;
  /** What they are, in words, like "an App Store page". */
  about: string;
}

export interface ToolDefinition {
  name: string;
  title: string;
  description: string;
  /** The description when the kits run on a hosted server, where the agent has no files of its own. */
  hostedDescription?: string;
  /** The kit's positional arguments, like ["demo", "{url}"]. */
  args: string[];
  params: Record<string, ParamDefinition>;
  out?: OutDefinition;
  /**
   * Files in the folder to return with the result, like BRAND.md: a name, or { file, site }
   * where site marks a file that quotes the website, which the result says is to be read as
   * data. A .json file is shown as JSON.
   */
  docs?: Array<string | DocEntry>;
  /**
   * The start of each line of the kit's summary that quotes the website, like "Saved the " of
   * easybrandkit's "Saved the <name> brand kit to <folder>", whose name the site's title gives:
   * the result keeps the kit's words in such a line, those that look like the kit's flags too, as
   * it does in a doc that `site` marks, and its fence shows it as every fence does, a carriage
   * return as a line feed and a control, bidi or tag character as its escape.
   */
  siteLines?: string[];
  /** Exit code 1 is a failed check, a normal result, not an error. */
  check?: boolean;
  /**
   * For a check: what the kit writes once the check has run, "stdout" or a file in the
   * folder. Exit code 1 without it means the check could not run, and the job failed.
   */
  report?: string;
  readOnly?: boolean;
  /** The tool may delete or replace files that are already in its folder, so a client may ask first. */
  destructive?: boolean;
  /** Flags that take another kit's script, like { "--easybrandkit": "easybrandkit" }. */
  uses?: Record<string, string>;
  /**
   * Parameters that take a file and, when the call gives one by any of them, have the kit run
   * none of the kits in `uses`, like brand of plan_launch_film, given which launch-film copies
   * that brand kit and runs no easybrandkit: the settings those kits read do not count then.
   */
  usesUnless?: string[];
  /**
   * The programs the tool runs, chrome and ffmpeg, when it runs fewer than its kit's needs,
   * like [] for a tool that runs none: LocalBackend starts no tool whose setting for one of
   * them names no program file, and a tool that runs none of them is never stopped for one.
   */
  needs?: string[];
  /**
   * What the user asks for when this tool fits, in their words, at most 200 characters and
   * no final period: the description starts with "Use it when the user wants <asks>.", and
   * the getting-started playbook lists it.
   */
  asks?: string;
  /** The playbook topic that has this tool's whole job: the description names it, and a failed job points to it. */
  playbook?: string;
  /** The Next line of a result, by the job's state, here and on a hosted server. */
  next?: NextLines;
  /** The Next line on a hosted server, where it differs: links and job:<job_id>/<path> instead of folders. */
  hostedNext?: NextLines;
  /**
   * Words a kit's reason holds when it refused the call before it touched its folder, like
   * "holds no earlier brand kit": such a failed job, like one whose kit ended with exit code
   * 2, gets the refused Next line, so a line about files a run deletes is never its own. A
   * file the call gave stands in them as {<param>}, its path as the kit got it, or
   * {<param>:name}, its name, like "could not read {steps}: "; such words count only for a
   * call that gave that file.
   */
  refuses?: string[];
  /** The files the tool writes, by name or pattern, like card.png, logo-*.png, NN-*.png (two digits) or pages/*.md, for the tests of the texts that name them. */
  writes?: string[];
  /**
   * What the tool makes, as short phrases like "a check of any video", for the server's
   * instructions while the server lists the tool: a service may hold one tool of a kit back.
   */
  makes?: string[];
}

/** A file a tool returns with its result. */
export interface DocEntry {
  /** Its path in the tool's folder, like BRAND.md or stills/STILLS.md. */
  file: string;
  /** It quotes the website, so the result marks it as text to read as data, never to follow. */
  site?: boolean;
}

/**
 * The sentences of a Next line for each state of a job: done, passed and check_failed for a
 * check, failed, and refused for a failed job whose kit refused the call before it touched its
 * folder (exit code 2, or a reason in the tool's refuses). A sentence that names a file the
 * job did not write is left out.
 */
export interface NextLines {
  done?: string[];
  passed?: string[];
  check_failed?: string[];
  failed?: string[];
  /** Without it, a refused job gets the tool's playbook line, never the failed lines. */
  refused?: string[];
}

/** A kit's facts: numbers and short texts the playbooks and descriptions show, one level deep at most. */
export type FactValue = number | string;
export type Facts = Record<string, FactValue | Record<string, FactValue>>;

export interface KitDefinition {
  kit: string;
  package: string;
  /** The package's bin to run, when it has more than one. */
  bin?: string;
  field: string;
  about: string;
  repository: string;
  needs: string[];
  tools: ToolDefinition[];
  /** What the kit makes, as short phrases like "launch films", for the server's instructions; a tool's own go on its `makes`. */
  makes?: string[];
  /** Numbers and short texts of the kit, like its frame rate, which {fact:<kit>.<key>} shows. */
  facts?: Facts;
}

export interface InstalledKit {
  definition: KitDefinition;
  dir: string;
  script: string;
  version: string;
}

export interface MissingKit {
  definition: KitDefinition;
  reason: string;
}

const PARAM_TYPES = new Set<ParamType>([
  'url', 'url_or_path', 'path', 'text_or_path', 'string', 'integer', 'number', 'boolean', 'enum', 'list', 'repeat',
]);
/** The parameters that can give the kit a file, which a refuses entry and a Next line's {input:...} may name. */
const FILE_TYPES = new Set<ParamType>(['path', 'url_or_path', 'text_or_path']);
const NAME = /^[a-z][a-z0-9_]*$/;
/** A playbook topic's name, like launch-film. */
export const TOPIC_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const FACT_KEY = /^[a-z][a-z0-9_]*$/;
const NEXT_STATES = ['done', 'passed', 'check_failed', 'failed', 'refused'] as const;
const MAX_ASKS = 200;

/**
 * The file a docs entry names, as a kit file gives one: a name, or { file, site } with the
 * name in file. Nothing for an entry of any other kind, like a number, a list or { file }
 * with an object in it, which names no file: an older makersmcp handed such an entry to
 * path.join and stopped the result of a job that had ended done.
 */
export function docFile(entry: unknown): string | undefined {
  if (typeof entry === 'string') return entry;
  if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return undefined;
  const file = (entry as { file?: unknown }).file;
  return typeof file === 'string' ? file : undefined;
}

/** The name of each file a tool returns with its result, as its docs entries give them. */
export function docNames(tool: ToolDefinition): string[] {
  return (Array.isArray(tool.docs) ? tool.docs : []).flatMap(entry => docFile(entry) ?? []);
}

/** A tool's docs entry for a file, or nothing. */
export function docEntry(tool: ToolDefinition, name: string): DocEntry | undefined {
  for (const entry of Array.isArray(tool.docs) ? tool.docs : []) {
    if (docFile(entry) === name) return typeof entry === 'string' ? { file: name } : entry;
  }
  return undefined;
}
const RESERVED_PARAMS = new Set(['out_dir', 'wait_seconds']);
// A place in a marker file, like logos.file.
const LISTED = /^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*$/;

/** A path that stays inside the folder it is read from, like brand or stills/STILLS.md. */
function staysInside(relative: string): boolean {
  return Boolean(relative) && !path.isAbsolute(relative) && !relative.split(/[\\/]/).includes('..');
}

/**
 * Whether the parameter takes a value as it is, for its hostedDefault: a number inside its bounds,
 * a boolean, one of an enum's values, or a text for a string. A parameter that takes a file, an
 * address or a list takes none, so neither does a text_or_path for a text its pattern matches.
 */
function takesValue(param: ParamDefinition, value: unknown): boolean {
  switch (param.type) {
    case 'integer':
    case 'number':
      return typeof value === 'number' && Number.isFinite(value) && (param.type === 'number' || Number.isInteger(value))
        && (param.min === undefined || value >= param.min) && (param.max === undefined || value <= param.max);
    case 'boolean':
      return typeof value === 'boolean';
    case 'enum':
      return typeof value === 'string' && Boolean(param.values?.includes(value));
    case 'string':
      return typeof value === 'string' && value.trim() !== '';
    default:
      return false;
  }
}

function isPattern(value: unknown): boolean {
  if (typeof value !== 'string' || !value) return false;
  try {
    new RegExp(value);
    return true;
  } catch {
    return false;
  }
}

export const KITS_DIR = fileURLToPath(new URL('../kits/', import.meta.url));

/** Reads every kit definition in a folder, kits/ by default. */
export function loadKitDefinitions(dir: string = KITS_DIR): KitDefinition[] {
  return readdirSync(dir)
    .filter(file => file.endsWith('.json'))
    .sort()
    .map(file => {
      const definition = JSON.parse(readFileSync(path.join(dir, file), 'utf8')) as KitDefinition;
      validateKitDefinition(definition, file);
      return definition;
    });
}

/** Throws on a definition that would register broken tools. */
export function validateKitDefinition(definition: KitDefinition, where = definition.kit): void {
  const fail = (message: string): never => {
    throw new Error(`${where}: ${message}`);
  };
  if (!definition.kit || !definition.package) fail('needs kit and package');
  if (!Array.isArray(definition.tools) || definition.tools.length === 0) fail('needs at least one tool');
  // The placeholders a text holds, for the side it is shown on: a hosted text alone may name a limit.
  const texts = (text: unknown, label: string, kind: TextKind, where?: 'local' | 'hosted') => {
    if (typeof text !== 'string') return;
    const problem = textProblems(text, kind, where)[0];
    if (problem) fail(`${label}: ${problem}`);
  };
  const phrases = (makes: unknown) => Array.isArray(makes) && makes.every(phrase => typeof phrase === 'string' && phrase.trim() && !/[.]$/.test(phrase));
  if (definition.makes !== undefined && !phrases(definition.makes)) {
    fail('makes is a list of short phrases, like "launch films", without a final period');
  }
  if (definition.facts !== undefined) {
    const facts = definition.facts as unknown;
    if (!facts || typeof facts !== 'object' || Array.isArray(facts)) fail('facts is an object of numbers and short texts');
    const leaf = (value: unknown) => typeof value === 'string' ? value.trim() !== '' : typeof value === 'number' && Number.isFinite(value);
    for (const [key, value] of Object.entries(facts as Record<string, unknown>)) {
      if (!FACT_KEY.test(key)) fail(`facts.${key}: a fact's key is snake_case`);
      if (leaf(value)) continue;
      if (!value || typeof value !== 'object' || Array.isArray(value)) fail(`facts.${key} is a number, a short text, or an object of them`);
      for (const [sub, inner] of Object.entries(value as Record<string, unknown>)) {
        if (!/^[a-z0-9][a-z0-9_]*$/.test(sub)) fail(`facts.${key}.${sub}: a fact's key is snake_case`);
        if (!leaf(inner)) fail(`facts.${key}.${sub} is a number or a short text: facts go one level deep at most`);
      }
    }
  }
  for (const tool of definition.tools) {
    if (!NAME.test(tool.name)) fail(`tool name "${tool.name}" must be snake_case`);
    if (!tool.title || !tool.description) fail(`${tool.name} needs a title and a description`);
    if (tool.hostedDescription !== undefined && !tool.hostedDescription) fail(`${tool.name}: an empty hostedDescription`);
    // The description shows on a hosted server too when there is no hostedDescription.
    texts(tool.description, `${tool.name}.description`, 'kit', 'local');
    texts(tool.hostedDescription, `${tool.name}.hostedDescription`, 'kit', 'hosted');
    if (tool.asks !== undefined) {
      if (typeof tool.asks !== 'string' || !tool.asks.trim() || tool.asks.length > MAX_ASKS || /[.]$/.test(tool.asks.trim())) {
        fail(`${tool.name}.asks: what the user wants, at most ${MAX_ASKS} characters and without a final period`);
      }
      if (/^\s*(?:use it when|the user wants)\b/i.test(tool.asks)) fail(`${tool.name}.asks: the server writes "Use it when the user wants" itself`);
      texts(tool.asks, `${tool.name}.asks`, 'kit', 'local');
    }
    if (tool.makes !== undefined && !phrases(tool.makes)) {
      fail(`${tool.name}.makes is a list of short phrases, like "a check of any video", without a final period`);
    }
    if (tool.playbook !== undefined && !(typeof tool.playbook === 'string' && TOPIC_NAME.test(tool.playbook))) {
      fail(`${tool.name}.playbook names a topic, like launch-film`);
    }
    for (const field of ['next', 'hostedNext'] as const) {
      const lines = tool[field] as unknown;
      if (lines === undefined) continue;
      if (!lines || typeof lines !== 'object' || Array.isArray(lines)) fail(`${tool.name}.${field} is an object of states`);
      for (const [state, sentences] of Object.entries(lines as Record<string, unknown>)) {
        if (!(NEXT_STATES as readonly string[]).includes(state)) fail(`${tool.name}.${field}.${state}: the states are ${NEXT_STATES.join(', ')}`);
        if (state === 'done' && tool.check) fail(`${tool.name}.${field}.done: a check ends passed or check_failed`);
        if ((state === 'passed' || state === 'check_failed') && !tool.check) fail(`${tool.name}.${field}.${state}: only a check has ${state}`);
        if (!Array.isArray(sentences) || !sentences.length || !sentences.every(sentence => typeof sentence === 'string' && sentence.trim())) {
          fail(`${tool.name}.${field}.${state} is a list of sentences`);
        }
        for (const sentence of sentences as string[]) {
          texts(sentence, `${tool.name}.${field}.${state}`, 'next', field === 'hostedNext' ? 'hosted' : undefined);
          if (field === 'next' && /\{limit:/.test(sentence)) fail(`${tool.name}.next.${state}: a limit is for hostedNext`);
          for (const [, param] of sentence.matchAll(/\{input:([^{}]*)\}/g)) {
            if (!FILE_TYPES.has(tool.params[param!]?.type as ParamType)) fail(`${tool.name}.${field}.${state}: {input:${param}} names no parameter of ${tool.name} that takes a file`);
          }
        }
      }
    }
    // A file the call gives may stand in them as {<param>} or {<param>:name}: the words are then counted without it.
    const literal = (words: string) => words.replace(/\{[a-z][a-z0-9_]*(?::name)?\}/g, '');
    if (tool.refuses !== undefined && !(Array.isArray(tool.refuses) && tool.refuses.length
      && tool.refuses.every(words => typeof words === 'string' && literal(words).trim().length >= 8))) {
      fail(`${tool.name}.refuses lists words of the kit's refusals, at least 8 characters each, like "holds no earlier brand kit"`);
    }
    for (const words of tool.refuses ?? []) {
      for (const [whole, name] of words.matchAll(/\{([^{}:]*)(?::[^{}]*)?\}/g)) {
        const type = tool.params[name!]?.type;
        if (!/^\{[a-z][a-z0-9_]*(?::name)?\}$/.test(whole) || !FILE_TYPES.has(type as ParamType)) {
          fail(`${tool.name}.refuses: ${whole} is no file the call gives; write {<param>} for a file parameter's path as the kit gets it, or {<param>:name} for its name`);
        }
      }
    }
    if (tool.usesUnless !== undefined && !(tool.uses && Array.isArray(tool.usesUnless) && tool.usesUnless.length
      && tool.usesUnless.every(param => typeof param === 'string' && Object.hasOwn(tool.params, param) && FILE_TYPES.has(tool.params[param]!.type)))) {
      fail(`${tool.name}.usesUnless names parameters of ${tool.name} that take a file, given which the kit runs none of the kits in uses`);
    }
    if (tool.needs !== undefined && !(Array.isArray(tool.needs) && tool.needs.every(need => typeof need === 'string' && (definition.needs ?? []).includes(need)))) {
      fail(`${tool.name}.needs lists the programs the tool runs, some of its kit's needs (${(definition.needs ?? []).join(', ') || 'none'})`);
    }
    if (tool.out?.runFiles !== undefined && !(Array.isArray(tool.out.runFiles) && tool.out.runFiles.length
      && tool.out.runFiles.every(file => typeof file === 'string' && staysInside(file) && !/[\\/]/.test(file)))) {
      fail(`${tool.name}: out.runFiles names the files a run writes in its folder, like demo.mp4`);
    }
    if (tool.out?.ownOnly !== undefined && (typeof tool.out.ownOnly !== 'boolean' || !tool.out.flag)) {
      fail(`${tool.name}: out.ownOnly is true or false, for a tool whose folder the agent gives with out.flag`);
    }
    // A folder holds the runs of one file: a required parameter that is always a file, never a text or an address, and only
    // for a tool that makes a run, since out_dir's description of a check says nothing of the runs a folder holds.
    const runsOf = typeof tool.out?.runsOf === 'string' && Object.hasOwn(tool.params, tool.out.runsOf) ? tool.params[tool.out.runsOf]! : undefined;
    if (tool.out?.runsOf !== undefined && (!runsOf || !runsOf.required || runsOf.type !== 'path' || !tool.out.flag || tool.out.ownOnly || tool.check)) {
      fail(`${tool.name}: out.runsOf names the parameter whose file the folder's runs are of, like video, a required path, for a tool whose folder the agent gives with out.flag, that is not ownOnly and is no check`);
    }
    if (tool.writes !== undefined && !(Array.isArray(tool.writes) && tool.writes.every(file => typeof file === 'string' && staysInside(file)))) {
      fail(`${tool.name}.writes lists the files it writes in its folder, like card.png or logo-*.png`);
    }
    if (tool.siteLines !== undefined && !(Array.isArray(tool.siteLines) && tool.siteLines.length
      && tool.siteLines.every(start => typeof start === 'string' && start.trim().length >= 4 && !start.includes('\n')))) {
      fail(`${tool.name}.siteLines lists the starts of the summary's lines that quote the website, like "Saved the "`);
    }
    if (tool.docs !== undefined) {
      if (!Array.isArray(tool.docs)) fail(`${tool.name}.docs is a list`);
      const seen = new Set<string>();
      for (const entry of tool.docs) {
        const file = docFile(entry);
        if (file === undefined || !staysInside(file)) fail(`${tool.name}.docs: each entry is a file in the tool's folder, or { "file", "site" }`);
        if (typeof entry === 'object' && entry.site !== undefined && typeof entry.site !== 'boolean') fail(`${tool.name}.docs: site is true or false`);
        if (seen.has(file!)) fail(`${tool.name}.docs names ${file} twice`);
        seen.add(file!);
      }
    }
    for (const [name, param] of Object.entries(tool.params)) {
      if (!NAME.test(name) || RESERVED_PARAMS.has(name)) fail(`${tool.name}: "${name}" cannot be a parameter name`);
      if (!PARAM_TYPES.has(param.type)) fail(`${tool.name}.${name}: unknown type "${param.type}"`);
      texts(param.description, `${tool.name}.${name}.description`, 'kit', 'local');
      texts(param.hostedDescription, `${tool.name}.${name}.hostedDescription`, 'kit', 'hosted');
      if (param.where !== undefined) {
        if (param.where !== 'local') fail(`${tool.name}.${name}: where is "local", for a parameter a hosted server leaves out`);
        if (param.required || tool.args.includes(`{${name}}`)) fail(`${tool.name}.${name}: a local parameter cannot be required`);
      }
      if (param.hostedDefault !== undefined) {
        if (param.required) fail(`${tool.name}.${name}: hostedDefault is for a parameter a call may leave out on a hosted server`);
        if (!takesValue(param, param.hostedDefault)) {
          fail(`${tool.name}.${name}: hostedDefault is a value the parameter takes as it is: a number inside its min and max, a boolean, one of its values or, for a string parameter, a text; a parameter that takes a file, an address or a list has none`);
        }
      }
      if (param.type === 'enum' && !param.values?.length) fail(`${tool.name}.${name}: an enum needs values`);
      if (param.flag !== undefined && !/^--?[a-z]/.test(param.flag)) fail(`${tool.name}.${name}: bad flag "${param.flag}"`);
      if (param.hostedDescription !== undefined && !param.hostedDescription) fail(`${tool.name}.${name}: an empty hostedDescription`);
      if (param.type === 'text_or_path') {
        if (!param.pattern) fail(`${tool.name}.${name}: text_or_path needs the pattern of its text`);
        if (!isPattern(param.pattern)) fail(`${tool.name}.${name}: the pattern is not a regular expression`);
      } else if (param.pattern !== undefined) {
        fail(`${tool.name}.${name}: only text_or_path takes a pattern`);
      }
      if (param.filePattern !== undefined) {
        if (param.type !== 'url_or_path') fail(`${tool.name}.${name}: only url_or_path takes a filePattern`);
        if (!isPattern(param.filePattern)) fail(`${tool.name}.${name}: the filePattern is not a regular expression`);
      }
      if (param.reads !== undefined) {
        if (!FILE_TYPES.has(param.type)) fail(`${tool.name}.${name}: only a parameter that takes a file reads files it names`);
        if (!(Array.isArray(param.reads) && param.reads.length && param.reads.every(place => typeof place === 'string' && LISTED.test(place)))) {
          fail(`${tool.name}.${name}: reads lists places in the file, like brand or clips.image`);
        }
      }
      if ((param.min !== undefined || param.max !== undefined) && param.type !== 'integer' && param.type !== 'number') {
        fail(`${tool.name}.${name}: only numbers take min and max`);
      }
      if (param.min !== undefined && param.max !== undefined && param.min > param.max) fail(`${tool.name}.${name}: min is above max`);
      const used = tool.args.some(arg => arg === `{${name}}`);
      if (!param.flag && !used) fail(`${tool.name}.${name}: needs a flag or a place in args`);
      if (used && !param.required) fail(`${tool.name}.${name}: a positional parameter must be required`);
    }
    for (const arg of tool.args) {
      const match = /^\{(\w+)\}$/.exec(arg);
      if (match && !tool.params[match[1]]) fail(`${tool.name}: args use {${match[1]}}, which is not a parameter`);
    }
    if (tool.report !== undefined) {
      if (!tool.check) fail(`${tool.name}: only a check has a report`);
      if (tool.report !== 'stdout' && (!tool.out || !staysInside(tool.report))) {
        fail(`${tool.name}: report is "stdout" or a file in the tool's folder`);
      }
    }
    for (const [folder, kind] of Object.entries(tool.out?.replaces ?? {})) {
      const where = `${tool.name}: replaces.${folder}`;
      if (!tool.out?.flag) fail(`${tool.name}: replaces needs out.flag`);
      if (!kind || typeof kind !== 'object' || typeof kind.marker !== 'string') fail(`${where} needs a marker, the file such a folder holds`);
      if (kind.files !== undefined && !Array.isArray(kind.files)) fail(`${where}: files is a list`);
      if (![folder, kind.marker, ...(kind.files ?? [])].every(name => typeof name === 'string' && staysInside(name))) {
        fail(`${where}: it names folders and files inside the tool's folder`);
      }
      if (kind.version !== undefined && typeof kind.version !== 'number') fail(`${where}: version is a number`);
      if (kind.lists !== undefined && !(Array.isArray(kind.lists) && kind.lists.every(entry => typeof entry === 'string' && LISTED.test(entry)))) {
        fail(`${where}: lists are places in the marker, like logos.file`);
      }
      if (kind.from !== undefined && tool.params[kind.from]?.type !== 'path') fail(`${where}: from names a path parameter`);
      if (kind.addresses !== undefined) {
        const { pattern, about } = (kind.addresses ?? {}) as Partial<ReplacedFor>;
        if (!isPattern(pattern) || typeof about !== 'string' || !about) {
          fail(`${where}: addresses are a pattern, a regular expression, and about, what they are in words`);
        }
        if (!Object.values(tool.params).some(param => param.type === 'url' || param.type === 'url_or_path')) {
          fail(`${where}: addresses need a parameter that takes an address`);
        }
      }
      if (kind.names !== undefined) {
        if (!isPattern(kind.names)) fail(`${where}: names is a regular expression`);
        // Only a kit that makes the folder again where it is, for the other addresses, replaces files by their names.
        if (kind.addresses === undefined) fail(`${where}: names need addresses`);
      }
    }
  }
}

/**
 * Finds a kit's package: the path given for it in kitPaths when there is one
 * (a checkout, for development; a leading ~ is the home folder), else the package
 * installed next to makersmcp, which has every kit in kits/ in its dependencies.
 * The folders in a reason and the version, which check_setup and the tools' texts show,
 * are written as shownPath writes a path: a client's settings, a project's MCP config
 * and the checkout's package.json give them, not a call.
 */
export function resolveKit(
  definition: KitDefinition,
  kitPaths: Record<string, string> = {},
): InstalledKit | MissingKit {
  let dir: string;
  const given = kitPaths[definition.kit];
  if (given) {
    // A client's JSON settings and MAKERSMCP_KIT_PATHS reach makersmcp without a shell to read ~.
    dir = path.resolve(expandHome(given));
    if (!existsSync(path.join(dir, 'package.json'))) {
      return { definition, reason: `no package.json in ${shownPath(dir)}` };
    }
  } else {
    try {
      const require = createRequire(import.meta.url);
      dir = path.dirname(require.resolve(`${definition.package}/package.json`));
    } catch {
      return { definition, reason: `the ${definition.package} package is not installed` };
    }
  }

  const pkg = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')) as {
    version?: string;
    bin?: string | Record<string, string>;
  };
  const bin = typeof pkg.bin === 'string'
    ? pkg.bin
    : pkg.bin?.[definition.bin ?? definition.package] ?? Object.values(pkg.bin ?? {})[0];
  if (!bin) return { definition, reason: `${definition.package} has no bin to run` };
  const script = path.join(dir, bin);
  if (!existsSync(script)) return { definition, reason: `${shownPath(script)} is missing` };
  return { definition, dir, script, version: shownPath(String(pkg.version ?? '?')) };
}

export function isInstalled(kit: InstalledKit | MissingKit): kit is InstalledKit {
  return 'script' in kit;
}

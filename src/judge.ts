/**
 * The installed kit judges each call before a job starts: makersmcp hands the kit's own build(readObject()) the parameters the kit
 * would read, in a worker thread with limits on its heap, on the memory the process adds while it runs and on its time, and a call
 * the kit refuses there starts nothing, in the kit's own words with its flags written as the tool's arguments (inParameterWords),
 * as a failed job's words are, cut at REFUSAL_MOST and with every character that acts on a terminal, turns a line or does not
 * show as its escape (judgedWords). makersmcp's own checks, the bounds of a value and its own forms, as an address and a
 * film.json's ending, come first, in buildCommand, so no value past them reaches a kit's parse. A judgement that ends past its
 * memory, or with its worker gone, refuses the call in makersmcp's own words, and so does a kit whose module acts or changes the
 * process as it loads, which the worker watches (judge-worker.ts). One that ran out of its time alone, as on a slow machine or a cold
 * disk, says nothing of the call: on this machine the call goes on to its job, once the worker's thread is gone, as the kit judges
 * it again in its own run before any work, while a service's Start refuses it, as a job there counts as one of the user's. Either
 * way a slow pattern in a kit holds no event loop. LocalBackend asks it before each job; a service's own Start asks it through
 * kitRefusal, which makersmcp exports.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { MessageChannel, Worker } from 'node:worker_threads';
import type { KitDefinition, ToolDefinition } from './kits.js';
import { shownGiven, shownRefusal } from './quoted.js';
import { flagWords, inParameterWords } from './texts.js';

/** How long a kit has to judge a call, in milliseconds, counted from when its own judgement starts, after any wait for one. */
export const JUDGE_MS = 2000;

/**
 * How long a call that goes on past its judgement's time waits for the judgement's worker to end, in milliseconds. Its thread ends at
 * once, unless the system holds it, as in a read of a disk that does not answer; past this the call is refused.
 */
export const JUDGE_GONE_MS = 10_000;

/** The most judgements at once: a call past them waits for one to end before its own starts. */
export const JUDGES_AT_ONCE = 8;

/**
 * The most the process's resident set may grow while a judgement runs, in bytes, from what it was as the judgement started,
 * read every MEMORY_EVERY_MS: the worker's heap, held by LIMITS too, and the memory outside any heap that a kit's code can take,
 * Buffers, ArrayBuffers and WebAssembly memory, which no limit of a worker holds. It is the whole process's, so a judgement past it
 * ends those running beside it too, each refused as unable to check its parameters.
 */
export const JUDGE_MEMORY_MOST = 512 * 1024 * 1024;
const MEMORY_EVERY_MS = 10;

/** The most UTF-16 code units of a kit's refusal makersmcp hands on: the worker cuts a longer one there, with ... after it. */
export const REFUSAL_MOST = 4096;

/**
 * The settings Node's own loader reads as a thread starts, by which it finds the packages a package manager keeps in a store of its
 * own, as Yarn's PnP hooks it through NODE_OPTIONS.
 */
const LOADER_SETTINGS = ['NODE_OPTIONS', 'NODE_PATH'];

/** The resources a kit's judgement may take: a heap and a stack far past what a call's parameters need. */
const LIMITS = { maxOldGenerationSizeMb: 256, maxYoungGenerationSizeMb: 32, codeRangeSizeMb: 64, stackSizeMb: 4 };

/** Why a judgement ended, as `ended` is told: the kit's answer, or why there is none, as its time, which lets a call go on here. */
export type JudgementEnd = 'taken' | 'refused' | 'wordless' | 'unloaded' | 'impure' | 'unsettled' | 'time' | 'memory' | 'heap' | 'error' | 'exit' | 'message' | 'start';

/** makersmcp's own words for a judgement that did not end with the kit's answer: past its memory, or its time with hosted, or its worker gone. */
export function unjudgedWords(kit: string): string {
  return `makersmcp is temporarily unable to check these parameters with ${kit}, so nothing was started: try the call again in a moment.`;
}

/** makersmcp's own words for a refusal of the kit's that gives no words: a throw of no Error, or of one with no message. */
export function wordlessWords(kit: string): string {
  return `${kit} refused these parameters without saying why, so nothing was started: check each against the tool's description.`;
}

/** makersmcp's own words for a kit whose main script could not be loaded to judge the call. */
export function unloadedWords(kit: string): string {
  return `makersmcp could not load ${kit} to check these parameters, so nothing was started: check_setup says how ${kit} stands here.`;
}

/** makersmcp's own words for a kit whose module acted or changed the process as it loaded (`what`, as the worker names it). */
export function impureWords(kit: string, what: string): string {
  return `${kit}'s module did ${shownGiven(what)} as makersmcp loaded it to check these parameters, which a kit's module may not do, so nothing was started: run the ${kit} that comes with makersmcp.`;
}

/**
 * A kit's refusal as makersmcp hands it on, on this machine and to a service's Start alike: in the kit's words with its flags
 * written as the tool's arguments, as `where` names them (flagWords), and each character of shownRefusal's as its escape: a
 * control, C0 with the tab and the line feed, DEL and C1 with NEL, a line or paragraph separator, a bidi control, a format
 * character, a tag character, a default ignorable code point and a lone half of a surrogate pair. A kit's build throws the value
 * it quotes cut but not escaped, as the kits escape only when they print, so here an ESC or a CSI in a value starts no terminal
 * sequence, an OSC 52 sets no clipboard, a U+202E turns no line, a zero width space hides nothing, and the refusal stays on one line.
 */
function judgedWords(refused: string, kit: KitDefinition, tool: ToolDefinition, where: 'local' | 'hosted'): string {
  return shownRefusal(inParameterWords(refused, flagWords(kit, tool, where)));
}

/** The name of the package a script is part of, the nearest package.json above it that gives one, as read once for each script. */
const owners = new Map<string, string | undefined>();
function packageOf(script: string): string | undefined {
  if (!owners.has(script)) {
    let name: string | undefined;
    for (let dir = path.dirname(script); name === undefined; dir = path.dirname(dir)) {
      try {
        const given = (JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')) as { name?: unknown }).name;
        if (typeof given === 'string') name = given;
      } catch {
        // No package.json here, or none that parses: look in the folder above.
      }
      if (path.dirname(dir) === dir) break;
    }
    owners.set(script, name);
  }
  return owners.get(script);
}

/** The judgements running, by their workers, which end only once each worker's thread is gone. */
let live = 0;
/** How many judgements' workers are there now, ended or not, until each one's thread is gone. */
export function judgesRunning(): number {
  return live;
}

/** The judgements started, at most JUDGES_AT_ONCE, and those waiting for one to end. */
let started = 0;
const waiting: Array<() => void> = [];
function slot(): Promise<() => void> {
  return new Promise(resolve => {
    const take = () => {
      started += 1;
      let given = false;
      resolve(() => {
        if (given) return;
        given = true;
        started -= 1;
        waiting.shift()?.();
      });
    };
    if (started < JUDGES_AT_ONCE) take();
    else waiting.push(take);
  });
}

export interface JudgementOptions {
  /** Its time, in milliseconds, JUDGE_MS unless given. */
  ms?: number;
  /** The most the process's resident set may grow while it runs, in bytes, JUDGE_MEMORY_MOST unless given. */
  memory?: number;
  /**
   * 'hosted' for a service's Start, whose tools take no out_dir, so a kit's --out stays as it wrote it there, as in a failed job's
   * words, and whose jobs count as the user's, so a judgement past its time refuses the call there. 'local' unless given.
   */
  where?: 'local' | 'hosted';
  /** Told why the judgement ended, for a service's logs and the tests. */
  ended?: (why: JudgementEnd) => void;
}

/**
 * The refusal of a call by the installed kit, or undefined where the kit takes it, and, but with `where` hosted, where the
 * judgement's time alone ran out, its worker's thread gone by then. A kit whose kit file does not say judged, or whose script is no
 * part of a package of the kit file's own name, as a stand-in a test or a kit path gives in its place, is not judged, and the answer
 * is undefined too. A caller runs buildCommand first, which makes makersmcp's own checks, and gives `line` as the object of the line
 * buildCommand writes on the kit's stdin; `script` is the kit's main script as resolveKit finds it. The worker requires it, never
 * as main, and gets the line as JSON text; the judgement waits for one of JUDGES_AT_ONCE, and is ended at its time, counted from
 * its own start, or past its memory. It never throws, and a refusal is never empty text.
 */
export async function kitRefusal(script: string, kit: KitDefinition, tool: ToolDefinition, line: Record<string, unknown>, options: JudgementOptions = {}): Promise<string | undefined> {
  if (kit.judged !== true || packageOf(script) !== kit.package) return undefined;
  const release = await slot();
  try {
    return await judge(script, kit, tool, line, options);
  } finally {
    release();
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** One judgement in a worker of its own, whose answer comes on a port of its own that no code of the kit's can reach. */
function judge(script: string, kit: KitDefinition, tool: ToolDefinition, line: Record<string, unknown>, options: JudgementOptions): Promise<string | undefined> {
  return new Promise(resolve => {
    const { port1, port2 } = new MessageChannel();
    let worker: Worker | undefined;
    let ended = false;
    let late = false;
    let timer: NodeJS.Timeout | undefined;
    let watch: NodeJS.Timeout | undefined;
    const end = (words: string | undefined, why: JudgementEnd) => {
      if (ended) return;
      ended = true;
      clearTimeout(timer);
      clearInterval(watch);
      port1.close();
      void worker?.terminate();
      try {
        options.ended?.(why);
      } catch {
        // A caller's hook that throws changes no answer.
      }
      resolve(words);
    };
    const unjudged = (why: JudgementEnd) => end(unjudgedWords(kit.kit), why);
    const before = process.memoryUsage.rss();
    const start = (env?: Record<string, string | undefined>) => new Worker(new URL('./judge-worker.js', import.meta.url), {
      workerData: { script, line: JSON.stringify(line), port: port2, most: REFUSAL_MOST },
      transferList: [port2],
      resourceLimits: LIMITS,
      // A plain Node, as a kit's own run is: no option of makersmcp's own process, as one that reads its code from the command
      // line, which no worker can start with.
      execArgv: [],
      env,
      // What the kit's code writes on stdout or stderr goes to the worker's own streams, read and dropped here, never to the
      // process's, which are the MCP channel of a stdio server. A write to file descriptor 1 itself would get there, and a wait
      // outside JavaScript, as for a program, would hold terminate() until it ends: tests/kits.test.mjs holds that no kit's load
      // or build writes, reads or starts anything (the purity fixture).
      stdout: true,
      stderr: true,
    });
    try {
      try {
        // None of this process's settings, which in a service's hold its keys: Node's loader has its two as the thread starts, and
        // the worker takes them out before any code of the kit's runs.
        worker = start(Object.fromEntries(LOADER_SETTINGS.flatMap(name => (process.env[name] === undefined ? [] : [[name, process.env[name]]]))));
      } catch (error) {
        // Node 22.0 to 22.4 refuse a thread a given NODE_OPTIONS that holds an option for the whole process, as --use-openssl-ca,
        // though this process runs with it; 22.5 and later take the process's own. They refuse it before anything is handed over,
        // port2 too. With no settings given, Node hands the thread a copy of all of them and refuses none, so it is started once more
        // so, and the worker takes each of them out the same way. Those Nodes read that NODE_OPTIONS up to such an option, so a hook of
        // the loader in front of it is there for the kit's modules, and one behind it is not.
        if (!isRecord(error) || error.code !== 'ERR_WORKER_INVALID_EXEC_ARGV') throw error;
        worker = start();
      }
    } catch {
      port1.close();
      port2.close();
      resolve(unjudgedWords(kit.kit));
      return;
    }
    live += 1;
    worker.once('exit', () => {
      live -= 1;
    });
    worker.stdout.resume();
    worker.stderr.resume();
    timer = setTimeout(() => {
      if (options.where === 'hosted') {
        unjudged('time');
        return;
      }
      // The call goes on once the worker's thread is gone (exit, below), so no job starts beside it. Its memory is watched until then,
      // and an answer the kit gave meanwhile is taken.
      late = true;
      timer = setTimeout(() => unjudged('time'), JUDGE_GONE_MS);
      void worker!.terminate();
    }, options.ms ?? JUDGE_MS);
    watch = setInterval(() => {
      if (process.memoryUsage.rss() - before > (options.memory ?? JUDGE_MEMORY_MOST)) unjudged('memory');
    }, MEMORY_EVERY_MS);
    port1.on('message', (message: unknown) => {
      const keys = isRecord(message) ? Object.keys(message) : [];
      if (!isRecord(message) || keys.length !== 1) unjudged('message');
      else if (message.taken === true) end(undefined, 'taken');
      else if (typeof message.refused === 'string' && message.refused.trim() !== '') end(judgedWords(message.refused, kit, tool, options.where ?? 'local'), 'refused');
      else if (message.wordless === true) end(wordlessWords(kit.kit), 'wordless');
      else if (message.unloaded === true) end(unloadedWords(kit.kit), 'unloaded');
      // A build whose promise has not settled a turn of the event loop after it returned waits on something outside the call.
      else if (message.unsettled === true) unjudged('unsettled');
      else if (typeof message.impure === 'string' && message.impure !== '') end(impureWords(kit.kit, message.impure), 'impure');
      else unjudged('message');
    });
    worker.on('error', (error: unknown) => unjudged(isRecord(error) && error.code === 'ERR_WORKER_OUT_OF_MEMORY' ? 'heap' : 'error'));
    worker.on('exit', () => {
      if (late) end(undefined, 'time');
      else unjudged('exit');
    });
  });
}

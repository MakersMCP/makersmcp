/**
 * The installed kit judges each call before a job starts: makersmcp hands the kit's own build(readObject()) the parameters the kit
 * would read, in a worker thread with resource limits and a wall-clock timeout, and a call the kit refuses there starts nothing, in
 * the kit's own words with its flags written as the tool's arguments (inParameterWords), as a failed job's words are, and with every
 * character that acts on a terminal or turns a line as its escape (judgedWords). makersmcp's own checks, the bounds of a value and
 * its own forms, as an address and a film.json's ending, come first, in buildCommand, so no value past them reaches a kit's parse.
 * A judgement that ends past its time, or with the worker gone, refuses the call in makersmcp's own words, so a slow pattern in a
 * kit holds no event loop. LocalBackend asks it before each job; a service's own Start asks it through kitRefusal, which makersmcp
 * exports.
 */
import { Worker } from 'node:worker_threads';
import type { KitDefinition, ToolDefinition } from './kits.js';
import { shownPath } from './quoted.js';
import { flagWords, inParameterWords } from './texts.js';

/** How long a kit has to judge a call before makersmcp gives up on it, in milliseconds. */
export const JUDGE_MS = 2000;

/** The resources a kit's judgement may take: a heap and a stack far past what a call's parameters need. */
const LIMITS = { maxOldGenerationSizeMb: 256, maxYoungGenerationSizeMb: 32, codeRangeSizeMb: 64, stackSizeMb: 4 };

/** makersmcp's own words for a judgement that did not end: past its time, or with its worker gone. */
export function unjudgedWords(kit: string): string {
  return `makersmcp is temporarily unable to check these parameters with ${kit}, so nothing was started: try the call again in a moment.`;
}

/**
 * A kit's refusal as makersmcp hands it on, on this machine and to a service's Start alike: in the kit's words with its flags
 * written as the tool's arguments, as `where` names them (flagWords), and each control, C0 with the tab and the line feed, DEL and
 * C1 with NEL, each line or paragraph separator, bidi control, tag character and lone half of a surrogate pair as its escape, as
 * makersmcp's own lines write a path (shownPath). A kit's build throws the value it quotes cut but not escaped, as the kits escape
 * only when they print, so here an ESC or a CSI in a value starts no terminal sequence, an OSC 52 sets no clipboard, a U+202E turns
 * no line, and the refusal stays on one line.
 */
function judgedWords(refused: string, kit: KitDefinition, tool: ToolDefinition, where: 'local' | 'hosted'): string {
  return shownPath(inParameterWords(refused, flagWords(kit, tool, where)));
}

/**
 * The refusal of a call by the installed kit, or undefined where the kit takes it. `script` is the kit's main script, which the
 * worker requires and never runs as main; `line` the parameters the kit would read, as buildCommand writes them. The worker gets
 * them as JSON text, and is ended at its time. `where` is 'hosted' for a service's Start, whose tools take no out_dir, so a kit's
 * --out stays as it wrote it there, as in a failed job's words. A caller asks it only of a kit whose kit file says judged, run from
 * that kit's own installed package, after buildCommand has made makersmcp's own checks and written `line`, as LocalBackend does.
 */
export function kitRefusal(script: string, kit: KitDefinition, tool: ToolDefinition, line: Record<string, unknown>, options: { ms?: number; where?: 'local' | 'hosted' } = {}): Promise<string | undefined> {
  return new Promise(resolve => {
    let worker: Worker;
    let ended = false;
    let timer: NodeJS.Timeout | undefined;
    const end = (words: string | undefined) => {
      if (ended) return;
      ended = true;
      if (timer) clearTimeout(timer);
      void worker?.terminate();
      resolve(words);
    };
    try {
      worker = new Worker(new URL('./judge-worker.js', import.meta.url), {
        workerData: { script, line: JSON.stringify(line) },
        resourceLimits: LIMITS,
        stdout: true,
        stderr: true,
      });
    } catch {
      resolve(unjudgedWords(kit.kit));
      return;
    }
    worker.stdout.resume();
    worker.stderr.resume();
    timer = setTimeout(() => end(unjudgedWords(kit.kit)), options.ms ?? JUDGE_MS);
    worker.on('message', (message: { taken?: true; refused?: string }) => end(message.refused === undefined ? undefined : judgedWords(message.refused, kit, tool, options.where ?? 'local')));
    worker.on('error', () => end(unjudgedWords(kit.kit)));
    worker.on('exit', () => end(unjudgedWords(kit.kit)));
  });
}

/**
 * The small copies of a job's pictures that its answer shows the assistant, as the numbers on a plan's look.png or a contact
 * sheet, so that it can take the step its Next line asks for. The kit file says which (ToolDefinition.pictures); this file picks
 * them among what the job saved, and has a worker thread of its own make the copies (picture-worker.ts), one job at a time and for
 * COPIES_MS at most. A copy that cannot be made, for whatever reason, changes nothing of the job: the answer then says where the
 * picture is, as it does for every file.
 */
import type { Worker } from 'node:worker_threads';
import type { JobFile, JobPicture } from './backend.js';
import type { PictureEntry, ToolDefinition } from './kits.js';
import type { PictureDone, PictureWork } from './picture-worker.js';
import { startThread } from './thread.js';

/**
 * The most pictures of an answer, the parts of one in two counted, and the most bytes of them all: the Claude desktop app shows a
 * person the first four of a result, and with 48,000 letters of text the base64 of these stays under half of the 1 MB some
 * clients have been seen to take.
 */
export const PICTURES_MOST = 4;
export const TOGETHER_MOST = 300 * 1024;
/** The most bytes of one picture that is read for a copy, and of all of a job's. */
export const READ_MOST = 16 * 1024 * 1024;
export const READ_TOGETHER = 32 * 1024 * 1024;
/** The most bytes of pictures all jobs together hold until their copies are made, as each waits for its turn at the one thread. */
export const HELD_MOST = 128 * 1024 * 1024;
/** How long the thread has for all pictures of one job, in milliseconds, from its own start. */
export const COPIES_MS = 5000;
/** The most names of pictures without a copy a view carries (JobView.left). */
export const LEFT_MOST = 40;
/** The most the process's resident set may grow while a job's copies are made, as a judgement's (judge.ts). */
const MEMORY_MOST = 512 * 1024 * 1024;
const MEMORY_EVERY_MS = 10;
/** How long an ended thread is waited for: it ends at once, unless the system holds it, and no later job waits for one held. */
const GONE_MS = 10_000;
const LIMITS = { maxOldGenerationSizeMb: 256, maxYoungGenerationSizeMb: 32, stackSizeMb: 4 };

/**
 * Whether an app hands its model the pictures of an answer, by the name it gives itself in initialize, or its OAuth app's name on
 * a hosted service: every one does but those known not to. Cline writes a picture into its model's text as letters of base64, a
 * hundred thousand of them and more, and in ChatGPT, which calls as openai-mcp too, the model has been reported to see none.
 */
export function takesPictures(app?: string): boolean {
  return !(typeof app === 'string' && /\b(?:cline|chatgpt|openai-mcp)\b/i.test(app));
}

/** The tool's pictures this call asks for: without an entry whose `unless` names a parameter the call gives, or whose `with` names none it gives. `given` tells whether it gives one (kitGets). */
export function pictureEntries(tool: ToolDefinition, given: (name: string) => boolean): PictureEntry[] {
  return (tool.pictures ?? []).filter(entry => !entry.unless?.some(given) && (!entry.with || entry.with.some(given)));
}

/** Whether a file of a job, by its path in the job's folder, is the one or one of those a picture's `file` names. */
export function isPicture(entry: Pick<PictureEntry, 'file'>, file: string): boolean {
  const pattern = entry.file.split('*').map(part => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/NN/g, '\\d{2}')).join('[^/]*');
  return new RegExp(`^${pattern}$`).test(slashed(file));
}

/** A path of a job's file as the kit files write one, with slashes. */
export function slashed(file: string): string {
  return file.replace(/\\/g, '/');
}

/** A picture of a job's that its kit file asks for. */
export interface AskedPicture {
  file: string;
  of: PictureEntry['of'];
  side: number;
  /** False for one past the `most` of its entry, which gets no copy and is named as one without. */
  copied: boolean;
}

/** The pictures the entries ask for among the files a job saved, in the order of the entries, those of a pattern by their numbers. */
export function askedPictures(entries: readonly PictureEntry[], files: readonly JobFile[]): AskedPicture[] {
  const asked = new Map<string, AskedPicture>();
  for (const entry of entries) {
    const found = files.map(file => file.path).filter(file => !asked.has(file) && isPicture(entry, file))
      .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
    found.forEach((file, i) => asked.set(file, { file, of: entry.of, side: entry.side ?? 1024, copied: i < (entry.most ?? PICTURES_MOST) }));
  }
  return [...asked.values()];
}

/** What a view gives of a job's pictures: the copies, and the names of those asked for that have none (JobView). */
export interface Shown {
  pictures: JobPicture[];
  left: string[];
}

/** What a view gives while there is no copy, as before they are made. */
export function noneShown(asked: readonly AskedPicture[]): Shown {
  return { pictures: [], left: asked.map(({ file }) => slashed(file)).slice(0, LEFT_MOST) };
}

/** The bytes of the pictures that wait for their copies, and of those whose copies are being made. */
let held = 0;

/** How many bytes a job may read of its pictures now: a picture over it gets no copy and is named, as one past READ_MOST is. */
export function picturesRoom(): number {
  return Math.max(0, Math.min(READ_TOGETHER, HELD_MOST - held));
}

/** One job's copies at a time, as each may take a few hundred megabytes for a moment: the ones after it wait here. */
let turn: Promise<unknown> = Promise.resolve();

export interface CopyOptions {
  /** Their time, in milliseconds, COPIES_MS unless given. */
  ms?: number;
  /** The most the process's resident set may grow meanwhile, in bytes. */
  memory?: number;
  /** The thread's file, another one in a test. */
  worker?: URL;
}

/**
 * Makes the copies of a job's pictures, each given with its bytes, or without where it could not be read. It never throws: what
 * the thread made before its time ran out, or before it broke, is there, and the others are among `left`. The bytes are handed
 * over to the thread, so the caller's are empty after it.
 */
export function makeCopies(asked: ReadonlyArray<AskedPicture & { bytes?: Uint8Array<ArrayBuffer> }>, options: CopyOptions = {}): Promise<Shown> {
  const wanted = asked.filter((entry): entry is AskedPicture & { bytes: Uint8Array<ArrayBuffer> } => entry.copied && entry.bytes !== undefined);
  if (!wanted.length) return Promise.resolve(noneShown(asked));
  const bytes = wanted.reduce((sum, entry) => sum + entry.bytes.length, 0);
  held += bytes;
  const made = turn.then(() => inThread(wanted, options)).finally(() => {
    held -= bytes;
  });
  turn = made;
  return made.then(copies => ({
    pictures: wanted.flatMap(({ file, of }, at) => {
      const parts = copies.get(at) ?? [];
      return parts.map(({ data, width, height }, i): JobPicture => ({
        file: slashed(file), of, mimeType: 'image/jpeg', data: Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString('base64'), width, height,
        ...(parts.length > 1 ? { part: i === 0 ? 1 : 2 } : {}),
      }));
    }),
    left: noneShown(asked.filter(entry => !copies.get(wanted.findIndex(({ file }) => file === entry.file))?.length)).left,
  }));
}

/** The copies the thread made of each picture, by its place among those given, until it ended, its time ran out or it broke. */
function inThread(wanted: ReadonlyArray<AskedPicture & { bytes: Uint8Array<ArrayBuffer> }>, options: CopyOptions): Promise<Map<number, PictureDone['copies']>> {
  return new Promise(resolve => {
    const copies = new Map<number, PictureDone['copies']>();
    let worker: Worker;
    const work: PictureWork = { pictures: wanted.map(({ bytes, side }) => ({ bytes, side })), most: PICTURES_MOST, together: TOGETHER_MOST };
    const before = process.memoryUsage.rss();
    try {
      worker = startThread(options.worker ?? new URL('./picture-worker.js', import.meta.url), {
        workerData: { makersmcpPictures: work },
        transferList: wanted.map(({ bytes }) => bytes.buffer),
        resourceLimits: LIMITS,
      });
    } catch {
      resolve(copies);
      return;
    }
    // The answer waits for the thread to be gone, so no other job's copies start beside it.
    let gone: NodeJS.Timeout | undefined;
    const end = () => {
      gone ??= setTimeout(() => resolve(copies), GONE_MS);
      void worker.terminate();
    };
    const timer = setTimeout(end, options.ms ?? COPIES_MS);
    const watch = setInterval(() => {
      if (process.memoryUsage.rss() - before > (options.memory ?? MEMORY_MOST)) end();
    }, MEMORY_EVERY_MS);
    worker.on('message', (done: PictureDone) => {
      copies.set(done.at, done.copies);
      if (copies.size === wanted.length) end();
    });
    // An error ends the thread by itself, and what it made before stays.
    worker.on('error', () => {});
    worker.on('exit', () => {
      clearTimeout(timer);
      clearInterval(watch);
      clearTimeout(gone);
      resolve(copies);
    });
  });
}

/**
 * Runs one kit for makersmcp: node supervise.js <kit script> [arguments].
 *
 * makersmcp starts this script in a process group of its own, and the kit runs in that
 * group with the Chrome and ffmpeg it starts. makersmcp holds this process's stdin and
 * writes to it at most one line. When makersmcp is gone, however it ended (its client
 * closed it, a signal, or SIGKILL), the pipe closes and the whole group is stopped, so no
 * kit and no browser outlives it. Otherwise this process waits for the kit and ends the
 * way the kit ended, with its exit code or its signal.
 *
 * A kit whose input is params (a kit file's `input`) is started with the arguments
 * --params - alone: this process then reads the first line of its stdin, the call as one
 * JSON object that makersmcp wrote there, at most MOST_PARAMS_LINE_BYTES, and only then
 * starts the kit, with a pipe for its stdin that it ends with that line, so the kit reads
 * the object to its end and no value from outside stands on a command line. The end, a
 * close or an error of this process's stdin stays the stop: before the line has come it
 * ends this process with no kit started, and after it, it stops the kit's group.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { MOST_PARAMS_LINE_BYTES } from './params-line.js';
import { treeKillCommand } from './started.js';

const GRACE_MS = 1000;
const POSIX = process.platform !== 'win32';

const [script, ...args] = process.argv.slice(2);
// A params kit's arguments, as makersmcp gives them: its line comes on this process's stdin.
const params = args.length === 2 && args[0] === '--params' && args[1] === '-';
let kit: ChildProcess | undefined;

function stopGroup(signal: NodeJS.Signals): void {
  try {
    if (POSIX) process.kill(-process.pid, signal);
    // taskkill by its whole path (started.ts): this process starts in the job's folder, which Windows would look in first.
    else if (kit?.pid) spawnSync(...treeKillCommand(kit.pid), { stdio: 'ignore', windowsHide: true });
  } catch {
    // Nothing left to stop.
  }
}

/** Ends this process by `signal`, as the kit would have ended by it. */
function endBy(signal: NodeJS.Signals): void {
  for (const name of SIGNALS) process.removeAllListeners(name);
  process.kill(process.pid, signal);
  // Only reached when that signal does not end a process.
  setTimeout(() => process.exit(1), 100);
}

// A cancel signals the whole group, the kit included. This process passes the signal
// on, in case it came to it alone, and then waits to end the way the kit does. Before a
// params kit is started it ends by the signal at once, and the kit is never started.
const SIGNALS = ['SIGTERM', 'SIGINT', 'SIGHUP'] as const;
for (const signal of SIGNALS) {
  process.on(signal, () => {
    if (kit) kit.kill(signal);
    else endBy(signal);
  });
}

let orphaned = false;
const lost = () => {
  if (orphaned) return;
  orphaned = true;
  // makersmcp went before a params kit's line came: there is nothing to stop.
  if (!kit) process.exit(1);
  stopGroup('SIGTERM');
  setTimeout(() => {
    stopGroup('SIGKILL');
    process.exit(1);
  }, GRACE_MS);
};

/** Starts the kit, with `line` on its stdin for a params kit. */
function start(line?: Buffer): void {
  const child = spawn(process.execPath, [script ?? '', ...args], {
    stdio: [line === undefined ? 'ignore' : 'pipe', 'inherit', 'inherit'],
    windowsHide: true,
  });
  kit = child;
  child.on('error', error => {
    process.stderr.write(`makersmcp could not start the kit: ${error.message}\n`);
    process.exit(1);
  });
  child.on('exit', (code, signal) => {
    // With makersmcp gone, the timer stops whatever is left and ends this process.
    if (orphaned) return;
    // Anything the kit left running in its group, like a browser it did not close.
    // The copy of the signal this process gets goes to its listener above.
    if (POSIX) stopGroup('SIGTERM');
    if (!signal) process.exit(code ?? 1);
    // Ended by a signal: once that copy has arrived, end by the kit's signal too.
    setTimeout(() => endBy(signal), 50);
  });
  if (line !== undefined && child.stdin) {
    // A kit that ends before it reads its line, as one refused another way, closes the pipe: its exit says how it ended.
    child.stdin.on('error', () => {});
    child.stdin.end(Buffer.concat([line, Buffer.from('\n')]));
  }
}

process.stdin.on('end', lost);
process.stdin.on('close', lost);
process.stdin.on('error', lost);

if (params) {
  // The line, read to its first line feed; what comes after it is not read as the kit's.
  const chunks: Buffer[] = [];
  let bytes = 0;
  const onData = (chunk: Buffer) => {
    const feed = chunk.indexOf(0x0a);
    if (feed < 0) {
      chunks.push(chunk);
      bytes += chunk.length;
      if (bytes <= MOST_PARAMS_LINE_BYTES) return;
      process.stdin.off('data', onData);
      process.stderr.write(`makersmcp could not hand the kit its parameters: their line runs past ${MOST_PARAMS_LINE_BYTES / (1024 * 1024)} MiB.\n`);
      process.exit(1);
    }
    process.stdin.off('data', onData);
    chunks.push(chunk.subarray(0, feed));
    if (bytes + feed > MOST_PARAMS_LINE_BYTES) {
      process.stderr.write(`makersmcp could not hand the kit its parameters: their line runs past ${MOST_PARAMS_LINE_BYTES / (1024 * 1024)} MiB.\n`);
      process.exit(1);
    }
    // The rest of the pipe is read and let go, so its end still comes.
    process.stdin.resume();
    start(Buffer.concat(chunks));
  };
  process.stdin.on('data', onData);
} else {
  start();
  process.stdin.resume();
}

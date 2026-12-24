import { Worker, type WorkerOptions } from 'node:worker_threads';

/**
 * The settings Node's own loader reads as a thread starts, by which it finds the packages a package manager keeps in a store of its
 * own, as Yarn's PnP hooks it through NODE_OPTIONS.
 */
const LOADER_SETTINGS = ['NODE_OPTIONS', 'NODE_PATH'];

/**
 * Starts one of makersmcp's own worker threads, the judge of a call (judge.ts) or the one that makes the copies of a job's pictures
 * (pictures.ts), with none of this process's settings, which in a service's hold its keys, but the loader's two, and as a plain
 * Node. Throws where it cannot start.
 */
export function startThread(file: URL, options: Pick<WorkerOptions, 'workerData' | 'transferList' | 'resourceLimits'>): Worker {
  const start = (env?: Record<string, string | undefined>) => new Worker(file, {
    ...options,
    // A plain Node, as a kit's own run is: no option of makersmcp's own process, as one that reads its code from the command
    // line, which no worker can start with.
    execArgv: [],
    env,
    // What the thread writes on stdout or stderr goes to the worker's own streams, read and dropped below, never to the
    // process's, which are the MCP channel of a stdio server.
    stdout: true,
    stderr: true,
  });
  let worker: Worker;
  try {
    // Node's loader has its two as the thread starts, and the judge takes them out before any code of a kit's runs.
    worker = start(Object.fromEntries(LOADER_SETTINGS.flatMap(name => (process.env[name] === undefined ? [] : [[name, process.env[name]]]))));
  } catch (error) {
    // Node 22.0 to 22.4 refuse a thread a given NODE_OPTIONS that holds an option for the whole process, as --use-openssl-ca,
    // though this process runs with it; 22.5 and later take the process's own. They refuse it before anything is handed over,
    // a port in transferList too. With no settings given, Node hands the thread a copy of all of them and refuses none, so it is
    // started once more so, and the judge takes each of them out the same way. Those Nodes read that NODE_OPTIONS up to such an
    // option, so a hook of the loader in front of it is there for the kit's modules, and one behind it is not.
    if ((error as { code?: unknown } | null)?.code !== 'ERR_WORKER_INVALID_EXEC_ARGV') throw error;
    worker = start();
  }
  worker.stdout.resume();
  worker.stderr.resume();
  return worker;
}

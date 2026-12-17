/**
 * The worker thread in which kitRefusal (judge.ts) has a kit judge a call: it requires the kit's main script, never as main, as a
 * module whose loading changes nothing in the process, and runs the kit's own build(readObject()) on the call's parameters, given
 * as JSON text. It posts back the kit's refusal, the message it throws, or that the kit takes the call, and does nothing else.
 */
import { createRequire } from 'node:module';
import { parentPort, workerData } from 'node:worker_threads';

interface KitModule {
  readObject: (object: unknown) => unknown;
  build: (read: unknown) => unknown;
}

const { script, line } = workerData as { script: string; line: string };
try {
  const kit = createRequire(script)(script) as Partial<KitModule>;
  // A script that exports no judgement, as a kit's checkout from before, leaves the call to the kit's own run.
  if (typeof kit.readObject === 'function' && typeof kit.build === 'function') {
    const built = kit.build(kit.readObject(JSON.parse(line)));
    if (built && typeof (built as Promise<unknown>).then === 'function') await built;
  }
  parentPort!.postMessage({ taken: true });
} catch (error) {
  parentPort!.postMessage({ refused: String((error as Error | undefined)?.message ?? error) });
}

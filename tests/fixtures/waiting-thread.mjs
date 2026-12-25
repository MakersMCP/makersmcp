// In place of the thread that makes the copies: it gives the first picture's and then waits for the file whose path stands at
// the beginning of that picture's bytes, so the test says when it ends and no clock does. A thread has no setting of the
// process's own.
import { existsSync } from 'node:fs';
import { parentPort, workerData } from 'node:worker_threads';

const first = Buffer.from(workerData.makersmcpPictures.pictures[0].bytes);
const go = first.subarray(0, first.indexOf(0)).toString();
parentPort.postMessage({ at: 0, copies: [{ data: new Uint8Array(first.subarray(0, 4)), width: 1, height: 1 }] });
const pause = new Int32Array(new SharedArrayBuffer(4));
while (!existsSync(go)) Atomics.wait(pause, 0, 0, 20);

// In place of the thread that makes the copies: it gives the first picture's and then never comes to an end.
import { parentPort, workerData } from 'node:worker_threads';

const { pictures } = workerData.makersmcpPictures;
parentPort.postMessage({ at: 0, copies: [{ data: new Uint8Array(pictures[0].bytes).slice(0, 4), width: 1, height: 1 }] });
for (;;);

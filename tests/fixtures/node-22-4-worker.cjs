'use strict';
// Loaded with --require, it has makersmcp meet what Node 22.0 to 22.4 do: `new Worker` refuses a thread given settings of its own whose
// NODE_OPTIONS names an option for the whole process, here --openssl-legacy-provider, also where that is the NODE_OPTIONS the process
// itself runs with. Node 22.5 and later take the process's own, letter by letter, and refuse any other, so a space put after it has
// the Node that runs these tests refuse it by itself, with its own error and at the place in its constructor where it does.
// globalThis.threadStarts tells of each start the settings given, if any, and the code of its refusal; a code in
// globalThis.refuseStarts, taken in turn, refuses a start with that one instead.
const { syncBuiltinESMExports } = require('node:module');
const threads = require('node:worker_threads');

const { Worker } = threads;
globalThis.threadStarts = [];
globalThis.refuseStarts = [];
threads.Worker = function (file, options) {
  const start = { given: options.env ? Object.keys(options.env).sort() : 'none' };
  globalThis.threadStarts.push(start);
  try {
    const code = globalThis.refuseStarts.shift();
    if (code) throw Object.assign(new Error('refused by the test'), { code });
    const own = options.env?.NODE_OPTIONS ?? '';
    return new Worker(file, own.includes('--openssl-legacy-provider') ? { ...options, env: { ...options.env, NODE_OPTIONS: `${own} ` } } : options);
  } catch (error) {
    start.refused = error.code;
    throw error;
  }
};
syncBuiltinESMExports();

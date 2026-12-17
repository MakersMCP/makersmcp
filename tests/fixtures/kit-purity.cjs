// Requires a kit's module in this fresh process, never as main, with every way out of the process watched, then runs its
// build(readObject()) over a corpus of lines with fs, net, http, dns and child_process stubbed to throw. Prints what changed at
// load, what the load did and what the build did, as JSON (tests/kits.test.mjs). Usage: node kit-purity.cjs <module> <lines.json>
'use strict';
const fs = require('fs');
const writeSync = fs.writeSync;
const lines = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
const done = { load: [], build: [] };
let phase = 'load';
let stubbed = false;
const MARK = 'kit-purity stub ';
const wrap = (label, target) => {
  for (const key of Object.keys(target)) {
    const fn = target[key];
    if (typeof fn !== 'function' || /^[A-Z]/.test(key) || key === 'promises') continue;
    const wrapped = function (...args) {
      // Node's module loader reads a module's file through fs: at load that is the load itself, in a build a late require.
      const loader = ((new Error().stack || '').split('\n')[2] || '').includes('node:internal/modules');
      if (loader && phase === 'load') return fn.apply(this, args);
      done[phase].push(loader ? `require:${String(args[0]).split('/').pop()}` : `${label}.${key}`);
      if (stubbed && !loader) throw new Error(`${MARK}${label}.${key}`);
      return fn.apply(this, args);
    };
    Object.assign(wrapped, fn);
    target[key] = wrapped;
  }
};
wrap('fs', fs);
wrap('fs.promises', fs.promises);
for (const name of ['net', 'tls', 'http', 'https', 'http2', 'dns', 'dgram', 'child_process', 'worker_threads']) wrap(name, require(name));
for (const key of ['on', 'addListener', 'once', 'prependListener', 'prependOnceListener']) {
  const fn = process[key];
  process[key] = function (event, ...rest) {
    done[phase].push(`process.${key}(${String(event)})`);
    return fn.call(this, event, ...rest);
  };
}
for (const key of ['setTimeout', 'setInterval', 'setImmediate']) {
  const fn = globalThis[key];
  globalThis[key] = function (...args) {
    done[phase].push(key);
    return fn.apply(this, args);
  };
}
const env = process.env;
Object.defineProperty(process, 'env', {
  value: new Proxy(env, {
    get(target, key) {
      if (typeof key === 'string') done[phase].push(`env:${key}`);
      return Reflect.get(target, key);
    },
    set(target, key, value) {
      done[phase].push(`env set:${String(key)}`);
      return Reflect.set(target, key, value);
    },
  }),
  configurable: true,
  writable: true,
  enumerable: true,
});
const snapshot = () => ({
  listeners: Object.fromEntries(process.eventNames().map(name => [String(name), process.listenerCount(name)])),
  resources: process.getActiveResourcesInfo(),
  exitCode: process.exitCode,
  globals: Object.getOwnPropertyNames(globalThis).length,
});
const before = snapshot();
const kit = require(process.argv[2]);
const after = snapshot();
const changed = Object.keys(before).filter(key => JSON.stringify(before[key]) !== JSON.stringify(after[key]));
phase = 'build';
stubbed = true;
(async () => {
  for (const line of lines) {
    try {
      const built = kit.build(kit.readObject(line));
      if (built && typeof built.then === 'function') await built;
    } catch {
      // A refusal, or a stub's throw, which done holds.
    }
  }
  writeSync(1, JSON.stringify({ changed, load: [...new Set(done.load)], build: [...new Set(done.build)] }));
})();

/**
 * The worker thread in which kitRefusal (judge.ts) has a kit judge a call. It takes the judgement's own port out of workerData
 * before any code of the kit's runs, so only this file posts on it, and what the kit's code posts on parentPort reaches no one, and
 * it takes every setting out of its process.env, so the kit's code finds none. It requires the kit's main script, never as main,
 * watching what its module does as it loads, as the purity fixture of the kits watches it (tests/fixtures/kit-purity.cjs): a call
 * of a module that reaches outside the thread or reads the machine, a timer, a listener of process, a read or a write of
 * process.env, a network global, and a change of an own property of the global object, of a built-in constructor or prototype, of
 * process, or of the thread's active handles or listeners. A module that does any of these is not asked to judge. Else it runs the
 * kit's own build(readObject()) on the call's parameters, given as JSON text, and posts the kit's answer: taken, or refused with
 * the message of the Error the kit threw, cut at the bound it is given, or without words where the kit threw something else or an
 * Error with no message; a build whose promise has not settled a turn of the event loop after it returned, as one that waits on
 * something outside the call, is told so, as the purity fixture tells it. The thread then waits for makersmcp to end it, so the
 * answer reaches it first. It has no top-level await, so a build whose promise never settles leaves no warning on any stream.
 */
import { createRequire } from 'node:module';
import { workerData, type MessagePort } from 'node:worker_threads';

const data = workerData as { script: string; line: string; port?: MessagePort; most: number };
const port = data.port!;
delete data.port;
port.on('message', () => {});
// The thread's settings are the loader's alone (LOADER_SETTINGS in thread.ts), or a copy of all of the process's on a Node that refuses
// it those, and the loader has read its own by now, so the kit's code finds none.
for (const name of Object.keys(process.env)) delete process.env[name];
const post = (answer: Record<string, unknown>) => port.postMessage(answer);
/** One turn of the event loop, by this file's own setImmediate, taken before any code of the kit's runs. */
const setImmediateOwn = setImmediate;
const turn = () => new Promise<void>(resolve => setImmediateOwn(resolve));
const UNSETTLED = Symbol('unsettled');

/** A text cut at `most` UTF-16 code units, never inside a surrogate pair, with ... after it. */
function cut(text: string, most: number): string {
  if (text.length <= most) return text;
  const end = /[\ud800-\udbff]/.test(text[most - 1] ?? '') ? most - 1 : most;
  return `${text.slice(0, end)}...`;
}

const require = createRequire(import.meta.url);
/** fs's streams, which fs makes when first read, by a getter. */
const LAZY_STREAMS = ['ReadStream', 'WriteStream', 'FileReadStream', 'FileWriteStream'];

/**
 * Watches what a module does as it loads, until the stop it gives is called, which names the first few acts and changes, or
 * gives undefined where there were none. Node's own module loader reads the module's files and resolves its modules as it loads,
 * and that is no act.
 */
function watchLoad(): () => string | undefined {
  let watching = true;
  const acts: string[] = [];
  const fromLoader = () => {
    const stack = String(new Error().stack ?? '');
    for (const frame of stack.split('\n').slice(1)) {
      const where = /\(([^()]*)\)$/.exec(frame)?.[1] ?? frame.replace(/^\s*at\s+/, '');
      if (where.startsWith(import.meta.url) || where.includes('judge-worker.js')) continue;
      if (where.startsWith('node:internal/modules/')) return true;
      if (!where.startsWith('node:') && where !== '<anonymous>' && where !== 'native') return false;
    }
    return false;
  };
  const act = (what: string) => {
    if (watching && !fromLoader()) acts.push(what);
  };
  const proxies = new WeakMap<object, object>();
  const watch = (label: string, target: Record<PropertyKey, unknown>, keys: PropertyKey[] = Reflect.ownKeys(target)) => {
    for (const key of keys) {
      // Its own, or one it inherits, as process.on from EventEmitter, which is then watched as its own, and fs's streams, which fs
      // makes when first read, by a getter, read now and watched as values of their own.
      const descriptor = Reflect.getOwnPropertyDescriptor(target, key);
      const lazy = Boolean(descriptor && !('value' in descriptor) && typeof descriptor.get === 'function' && LAZY_STREAMS.includes(String(key)));
      const fn = descriptor && !lazy ? descriptor.value : target[key];
      if (typeof fn !== 'function' || (descriptor && !descriptor.configurable && (lazy || !descriptor.writable))) continue;
      const name = `${label}.${String(key)}`;
      if (!proxies.has(fn)) {
        const proxy: object = new Proxy(fn, {
          apply(to, self, args) {
            act(`${name}()`);
            return Reflect.apply(to, self, args);
          },
          construct(to, args, made) {
            act(`new ${name}()`);
            return Reflect.construct(to, args, made === proxy ? to : made);
          },
        });
        proxies.set(fn, proxy);
      }
      Reflect.defineProperty(target, key, descriptor && !lazy ? { ...descriptor, value: proxies.get(fn) } : { value: proxies.get(fn), writable: true, configurable: true, enumerable: descriptor ? descriptor.enumerable : false });
    }
  };
  // The globals and the properties of process that Node makes when first read, read now, so a module reading one changes nothing
  // here; but stdin, which would open a handle of its own.
  for (const key of Reflect.ownKeys(globalThis)) {
    try {
      void (globalThis as Record<PropertyKey, unknown>)[key];
    } catch {
      // A global that throws when read is left as it is.
    }
  }
  for (const key of Reflect.ownKeys(process)) {
    if (key === 'stdin') continue;
    try {
      void (process as unknown as Record<PropertyKey, unknown>)[key];
    } catch {
      // As above.
    }
  }
  for (const name of ['fs', 'fs/promises', 'os', 'net', 'tls', 'http', 'https', 'http2', 'dns', 'dns/promises', 'dgram', 'child_process', 'cluster', 'worker_threads', 'inspector', 'timers', 'timers/promises']) {
    watch(name, require(`node:${name}`) as Record<PropertyKey, unknown>);
  }
  watch('globalThis', globalThis as unknown as Record<PropertyKey, unknown>, ['fetch', 'WebSocket', 'EventSource', 'setTimeout', 'setInterval', 'setImmediate']);
  watch('process', process as unknown as Record<PropertyKey, unknown>, ['on', 'addListener', 'once', 'prependListener', 'prependOnceListener', 'off', 'removeListener', 'removeAllListeners', 'setMaxListeners', 'emit', 'chdir', 'umask', 'dlopen', 'binding', '_linkedBinding', 'emitWarning', 'kill', 'exit', 'reallyExit', 'abort', 'setuid', 'setgid', 'seteuid', 'setegid', 'setgroups', 'initgroups', 'setSourceMapsEnabled', 'setUncaughtExceptionCaptureCallback', 'loadEnvFile']);
  const env = process.env;
  Object.defineProperty(process, 'env', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: new Proxy(env, {
      get(to, key) {
        if (typeof key === 'string') act(`a read of the setting ${key}`);
        return Reflect.get(to, key);
      },
      has(to, key) {
        if (typeof key === 'string') act(`a read of the setting ${key}`);
        return Reflect.has(to, key);
      },
      ownKeys(to) {
        act('a read of the settings');
        return Reflect.ownKeys(to);
      },
      getOwnPropertyDescriptor(to, key) {
        if (typeof key === 'string') act(`a read of the setting ${key}`);
        return Reflect.getOwnPropertyDescriptor(to, key);
      },
      set(to, key, value) {
        act(`a write of the setting ${String(key)}`);
        return Reflect.set(to, key, value);
      },
      defineProperty(to, key, descriptor) {
        act(`a write of the setting ${String(key)}`);
        return Reflect.defineProperty(to, key, descriptor);
      },
      deleteProperty(to, key) {
        act(`a removal of the setting ${String(key)}`);
        return Reflect.deleteProperty(to, key);
      },
    }),
  });
  // The objects whose own properties are watched: the global object, each value it holds and its prototype, the hidden
  // intrinsics and process.
  const objects = new Map<string, object>();
  const keep = (name: string, value: unknown) => {
    if (value === null || (typeof value !== 'object' && typeof value !== 'function') || [...objects.values()].includes(value)) return;
    objects.set(name, value);
    const prototype = typeof value === 'function' ? Reflect.getOwnPropertyDescriptor(value, 'prototype')?.value : undefined;
    if (prototype && typeof prototype === 'object') keep(`${name}.prototype`, prototype);
  };
  keep('globalThis', globalThis);
  for (const key of Reflect.ownKeys(globalThis)) {
    const descriptor = Reflect.getOwnPropertyDescriptor(globalThis, key);
    if (descriptor && 'value' in descriptor) keep(String(key), descriptor.value);
  }
  const generator = Object.getPrototypeOf(function* () {});
  const asyncGenerator = Object.getPrototypeOf(async function* () {});
  const arrayIterator = Object.getPrototypeOf([][Symbol.iterator]());
  for (const [name, value] of Object.entries({
    '%TypedArray%': Object.getPrototypeOf(Int8Array),
    '%AsyncFunction%': Object.getPrototypeOf(async () => {}).constructor,
    '%GeneratorFunction%': generator.constructor,
    '%Generator%': generator,
    '%GeneratorPrototype%': generator.prototype,
    '%AsyncGeneratorFunction%': asyncGenerator.constructor,
    '%AsyncGenerator%': asyncGenerator,
    '%AsyncGeneratorPrototype%': asyncGenerator.prototype,
    '%IteratorPrototype%': Object.getPrototypeOf(arrayIterator),
    '%AsyncIteratorPrototype%': Object.getPrototypeOf(asyncGenerator.prototype),
    '%ArrayIteratorPrototype%': arrayIterator,
    '%StringIteratorPrototype%': Object.getPrototypeOf(''[Symbol.iterator]()),
    '%MapIteratorPrototype%': Object.getPrototypeOf(new Map()[Symbol.iterator]()),
    '%SetIteratorPrototype%': Object.getPrototypeOf(new Set()[Symbol.iterator]()),
    '%RegExpStringIteratorPrototype%': Object.getPrototypeOf(/a/[Symbol.matchAll]('')),
  })) keep(name, value);
  keep('process', process);
  const fields = ['value', 'get', 'set', 'writable', 'enumerable', 'configurable'] as const;
  const snapshot = () => ({
    own: new Map([...objects].map(([name, target]) => [name, new Map(Reflect.ownKeys(target).map(key => [key, Reflect.getOwnPropertyDescriptor(target, key)]))])),
    values: {
      'process.title': process.title,
      'process.exitCode': String(process.exitCode),
      'the settings': JSON.stringify(Object.entries(env)),
      'the listeners of process': JSON.stringify(process.eventNames().map(name => `${String(name)}:${process.listenerCount(name)}`)),
      'the active handles': JSON.stringify(process.getActiveResourcesInfo().sort()),
    } as Record<string, string>,
  });
  const before = snapshot();
  return () => {
    watching = false;
    const after = snapshot();
    const found = [...new Set(acts)];
    for (const [name, own] of after.own) {
      const was = before.own.get(name)!;
      for (const key of new Set([...was.keys(), ...own.keys()])) {
        const a = was.get(key);
        const b = own.get(key);
        if (!a || !b || fields.some(field => !Object.is(a[field], b[field]))) found.push(`a change of ${name}.${String(key)}`);
      }
    }
    for (const [name, value] of Object.entries(after.values)) if (before.values[name] !== value) found.push(`a change of ${name}`);
    return found.length ? found.slice(0, 3).join(', ') : undefined;
  };
}

void (async () => {
  const stop = watchLoad();
  let kit: { readObject?: unknown; build?: unknown };
  try {
    kit = require(data.script) as typeof kit;
  } catch {
    const impure = stop();
    post(impure !== undefined ? { impure } : { unloaded: true });
    return;
  }
  const impure = stop();
  if (impure !== undefined) {
    post({ impure });
    return;
  }
  // A script that exports no judgement, as a kit's checkout from before, leaves the call to the kit's own run.
  if (typeof kit.readObject !== 'function' || typeof kit.build !== 'function') {
    post({ taken: true });
    return;
  }
  try {
    const built: unknown = kit.build(kit.readObject(JSON.parse(data.line)));
    if (built && typeof (built as Promise<unknown>).then === 'function' && (await Promise.race([built, turn().then(() => UNSETTLED)])) === UNSETTLED) {
      post({ unsettled: true });
      return;
    }
    post({ taken: true });
  } catch (error) {
    const message = error instanceof Error && typeof error.message === 'string' ? error.message : '';
    post(message.trim() === '' ? { wordless: true } : { refused: cut(message, data.most) });
  }
})();

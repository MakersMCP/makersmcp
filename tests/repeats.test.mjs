import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { mock } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createMcpServer, resultFacts } from '../dist/server.js';

// An identical kit tool call continues the job of an earlier one whose answer did not reach
// its client, of one that ended in an error after its job started, or of one still waiting
// since retryAfterMs, instead of starting a second job, after Wiro-MCP's
// tests/run-model-retry.test.mjs. On a short clock: an identical call 300 ms
// after a still waiting one counts as its repeat, and one that ended unanswered can be
// continued for 5 seconds. In each test whose calls rest on those times the ledger reads the
// clock of node:test's mock timers (onMockClock), which moves only when the test moves it, so no
// call here races a time.
const TIMING = { retryAfterMs: 300, unansweredWindowMs: 5_000 };

/** The test's body with Date on node:test's mock timers, put back after it. */
const onMockClock = body => async () => {
  mock.timers.enable({ apis: ['Date'], now: Date.now() });
  try {
    await body();
  } finally {
    mock.timers.reset();
  }
};

const here = path.dirname(fileURLToPath(import.meta.url));
const fixtures = path.join(here, 'fixtures');
const definitions = ['fakekit.json', 'otherkit.json'].map(file => JSON.parse(readFileSync(path.join(fixtures, file), 'utf8')));
const text = result => result.content.map(item => item.text).join('\n');

/**
 * Waits until `check` holds, for up to 1,000 turns of the event loop: the service below runs in this process on promises
 * alone, so what a call does to it happens within a few turns, and no time is waited.
 */
async function until(check) {
  for (let turns = 0; turns < 1000 && !check(); turns++) await new Promise(resolve => setImmediate(resolve));
  assert.ok(check(), 'it never happened');
}

// A hosted service's jobs, which run until the test ends them, and a backend for one user of
// it, as MakersMCP-Server makes one for each request with the user as its identity.
class Service {
  jobs = new Map();
  started = [];
  waiters = new Map();
  /** While true, every wait ends in MakersMCP-Server's error for a job it cannot say how is doing. */
  waitFails = false;
  /** While true, every start ends in MakersMCP-Server's error for a start it cannot confirm, and starts nothing. */
  startFails = false;

  backend(identity) {
    return new ServiceBackend(this, identity);
  }

  end(id, status = 'done') {
    const view = this.jobs.get(id);
    Object.assign(view, { status, exitCode: status === 'done' ? 0 : 1, elapsedSeconds: 2, files: [] },
      status === 'done' ? { summary: 'Saved.' } : status === 'failed' ? { failure: 'It broke.' } : {});
    for (const wake of this.waiters.get(id) ?? []) wake();
  }
}

class ServiceBackend {
  where = 'hosted';
  place = 'on example.com';

  constructor(service, identity) {
    this.service = service;
    if (identity !== undefined) this.identity = identity;
  }

  available(kits) {
    return kits.map(definition => ({ definition, version: '9.9.9' }));
  }

  async start({ kit, tool, input }) {
    const { service } = this;
    if (service.startFails) throw new Error(`It is not known whether ${tool.title} started. Check list_jobs before you start it again.`);
    service.started.push({ identity: this.identity, tool: tool.name, input });
    const id = `job${service.started.length}`;
    const view = { id, kit: kit.definition.kit, tool: tool.name, title: tool.title, status: 'running', exitCode: null, elapsedSeconds: 0 };
    service.jobs.set(id, view);
    return { ...view };
  }

  async wait(id, seconds, { signal } = {}) {
    const { service } = this;
    const view = service.jobs.get(id);
    if (!view) return undefined;
    if (service.waitFails) throw new Error(`makersmcp.com could not say how job ${id} is doing. It is not known whether the job still runs: call wait_for_job again in a minute, never the tool that started it.`);
    if (view.status === 'running' && seconds > 0 && !signal?.aborted) {
      await new Promise(resolve => {
        const wake = () => {
          clearTimeout(timer);
          signal?.removeEventListener('abort', wake);
          service.waiters.get(id).delete(wake);
          resolve();
        };
        const timer = setTimeout(wake, seconds * 1000);
        signal?.addEventListener('abort', wake, { once: true });
        if (!service.waiters.has(id)) service.waiters.set(id, new Set());
        service.waiters.get(id).add(wake);
      });
    }
    return { ...view };
  }

  async cancel(id) {
    const view = this.service.jobs.get(id);
    if (view?.status === 'running') this.service.end(id, 'canceled');
    return view && { ...view };
  }

  async list() {
    return [...this.service.jobs.values()].reverse().map(view => ({ ...view }));
  }

  setupReport() {
    return 'hosted';
  }

  close() {}
}

let users = 0;
/** A user no other test has, as every server of this process shares one ledger. */
const newUser = () => `user-${++users}`;

async function connect(options) {
  const server = createMcpServer({ definitions, repeatTiming: TIMING, ...options });
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  return {
    client,
    async close() {
      await client.close();
      await server.close();
    },
  };
}

const ARGS = { url: 'https://example.com', wait_seconds: 20 };

function call(client, args = ARGS, options) {
  return client.callTool({ name: 'fake_make', arguments: args }, undefined, options);
}

/** A call the client cancels once its job has started, which sends notifications/cancelled. */
async function callAndCancel(client, until, args = ARGS) {
  const controller = new AbortController();
  const pending = call(client, args, { signal: controller.signal });
  await until();
  controller.abort('the user stopped it');
  await assert.rejects(pending);
}

const CONTINUED = /^This call continued job (\S+), which an identical call started \d+ seconds? ago, instead of starting a second job\. For a separate run, (change an argument|give another out_dir)\.\n\n## Fake make: /;

test('an identical call after one its client cancelled continues that job on any server of the process, instead of starting a second', onMockClock(async () => {
  const service = new Service();
  const user = newUser();
  // As MakersMCP-Server makes a server for each request, each with a backend for the user.
  const first = await connect({ backend: service.backend(user) });
  const second = await connect({ backend: service.backend(user) });
  try {
    await callAndCancel(first.client, () => until(() => service.started.length === 1));
    const again = call(second.client);
    // The job ends once the call after the cancel waits for it.
    await until(() => service.waiters.get('job1')?.size === 1);
    service.end('job1');
    const result = await again;
    assert.equal(service.started.length, 1);
    assert.equal(resultFacts(result).job_id, 'job1');
    assert.equal(resultFacts(result).status, 'done');
    assert.equal(resultFacts(result).continued, true);
    assert.deepEqual(CONTINUED.exec(text(result))?.slice(1), ['job1', 'change an argument'], text(result));
  } finally {
    await first.close();
    await second.close();
  }
}));

test('an identical call continues a job an earlier call still waits for once retryAfterMs have passed, and calls sent side by side start their own', onMockClock(async () => {
  const service = new Service();
  const session = await connect({ backend: service.backend(newUser()) });
  try {
    const first = call(session.client);
    const beside = call(session.client);
    await until(() => service.started.length === 2);
    mock.timers.tick(TIMING.retryAfterMs);
    const repeat = call(session.client);
    // The repeat waits for the second job, beside the call that started it.
    await until(() => service.waiters.get('job2')?.size === 2);
    assert.equal(service.started.length, 2);
    service.end('job1');
    service.end('job2');
    const results = await Promise.all([first, beside, repeat]);
    assert.deepEqual(results.map(result => resultFacts(result).job_id), ['job1', 'job2', 'job2']);
    assert.deepEqual(results.map(result => resultFacts(result).continued), [undefined, undefined, true]);
  } finally {
    await session.close();
  }
}));

test('an identical call after an answered one starts its own job, and so do one with other arguments, one of another user and one through a backend with no identity', onMockClock(async () => {
  const service = new Service();
  const user = newUser();
  const session = await connect({ backend: service.backend(user) });
  const other = await connect({ backend: service.backend(newUser()) });
  const nobody = await connect({ backend: service.backend(undefined) });
  try {
    // Answered with the job still running: the client has its job_id.
    const answered = await call(session.client, { ...ARGS, wait_seconds: 0 });
    assert.equal(resultFacts(answered).status, 'running');
    const after = await call(session.client, { ...ARGS, wait_seconds: 0 });
    assert.equal(resultFacts(after).job_id, 'job2');

    await callAndCancel(session.client, () => until(() => service.started.length === 3));
    for (const [client, args] of [[session.client, { ...ARGS, url: 'https://example.com/other' }], [other.client, ARGS]]) {
      const result = await call(client, { ...args, wait_seconds: 0 });
      assert.equal(resultFacts(result).continued, undefined);
    }
    assert.equal(service.started.length, 5);

    await callAndCancel(nobody.client, () => until(() => service.started.length === 6));
    const unkeyed = await call(nobody.client, { ...ARGS, wait_seconds: 0 });
    assert.equal(resultFacts(unkeyed).job_id, 'job7');
    assert.equal(resultFacts(unkeyed).continued, undefined);
  } finally {
    await session.close();
    await other.close();
    await nobody.close();
  }
}));

test('a continued job that failed or was canceled is replaced by one new job', onMockClock(async () => {
  for (const status of ['failed', 'canceled']) {
    const service = new Service();
    const session = await connect({ backend: service.backend(newUser()) });
    try {
      await callAndCancel(session.client, () => until(() => service.started.length === 1));
      service.end('job1', status);
      const again = call(session.client);
      await until(() => service.started.length === 2);
      service.end('job2');
      const result = await again;
      assert.equal(resultFacts(result).job_id, 'job2', status);
      assert.equal(resultFacts(result).status, 'done', status);
      // A new job, as if no earlier call had been made.
      assert.equal(resultFacts(result).continued, undefined, status);
      assert.doesNotMatch(text(result), /continued/);
    } finally {
      await session.close();
    }
  }
}));

// MakersMCP-Server's wait ends in an error when the API gives no word of a job for the whole wait
// and its process no longer keeps the job as last seen running, as once a list_jobs saw it end: it
// is not known whether the job still runs. Its start gave the job, but the call ended without the
// job's result, so an identical call continues it, as often as the wait fails, instead of starting
// a second job that uses up another of the jobs of any 24 hours.
test('an identical call after one whose wait ended in an error continues that job, instead of starting a second', onMockClock(async () => {
  const service = new Service();
  const session = await connect({ backend: service.backend(newUser()) });
  try {
    service.waitFails = true;
    for (let n = 0; n < 2; n++) {
      const failed = await call(session.client);
      assert.equal(failed.isError, true);
      assert.equal(text(failed), 'makersmcp.com could not say how job job1 is doing. It is not known whether the job still runs: call wait_for_job again in a minute, never the tool that started it.');
    }
    assert.equal(service.started.length, 1);
    service.waitFails = false;
    const again = call(session.client);
    // The job ends once the call after the errors waits for it.
    await until(() => service.waiters.get('job1')?.size === 1);
    service.end('job1');
    const result = await again;
    assert.equal(service.started.length, 1);
    assert.equal(resultFacts(result).job_id, 'job1');
    assert.equal(resultFacts(result).status, 'done');
    assert.equal(resultFacts(result).continued, true);
    assert.deepEqual(CONTINUED.exec(text(result))?.slice(1), ['job1', 'change an argument'], text(result));
    // The note does not say that the earlier call's answer did not reach the client, as this one's error named the job.
  } finally {
    await session.close();
  }
}));

// A service with a backend of its own may answer with a state makersmcp does not know, as queued. The call then ends without the job's
// result, so an identical one asks for that job again and starts no second one.
test('an identical call after one told of a state makersmcp does not know continues that job, instead of starting a second', onMockClock(async () => {
  const service = new Service();
  const session = await connect({ backend: service.backend(newUser()) });
  try {
    const first = call(session.client);
    await until(() => service.waiters.get('job1')?.size === 1);
    service.end('job1', 'queued');
    assert.match(text(await first), /^Fake make: job job1 is in a state makersmcp does not know \(`queued`\)/);
    const again = await call(session.client);
    assert.match(text(again), /^This call continued job job1, [^\n]+\n\nFake make: job job1 is in a state makersmcp does not know \(`queued`\)/);
    assert.equal(service.started.length, 1);
    service.jobs.get('job1').status = 'running';
    const last = call(session.client);
    await until(() => service.waiters.get('job1')?.size === 1);
    service.end('job1');
    assert.equal(resultFacts(await last).status, 'done');
    assert.equal(service.started.length, 1);
  } finally {
    await session.close();
  }
}));

// A start that ended in an error gave no job, so the call leaves the ledger nothing to continue.
test('a call whose start ended in an error leaves the ledger no job to continue', async () => {
  const { startLedger, callKey } = await import('../dist/repeats.js');
  const service = new Service();
  const user = newUser();
  const session = await connect({ backend: service.backend(user) });
  try {
    service.startFails = true;
    const failed = await call(session.client);
    assert.equal(failed.isError, true);
    assert.equal(text(failed), 'It is not known whether Fake make started. Check list_jobs before you start it again.');
    const { wait_seconds: _wait, ...input } = ARGS;
    assert.equal(startLedger.records.has(callKey(user, 'fake_make', input)), false);
    assert.equal(service.started.length, 0);
  } finally {
    await session.close();
  }
});

test('locally, the same call after one its client cancelled waits for that job, and one sent too soon beside a waiting call is told the job is its own', onMockClock(async () => {
  const { startLedger } = await import('../dist/repeats.js');
  const outDir = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-repeats-'));
  const fakekit = path.join(fixtures, 'fakekit');
  const session = await connect({ kitPaths: { fakekit, otherkit: fakekit }, outDir });
  const slow = { url: 'https://slow.example.com', wait_seconds: 20 };
  const jobs = async () => resultFacts(await session.client.callTool({ name: 'list_jobs', arguments: {} })).jobs;
  // A job is listed once makersmcp has started its kit's process, which took about 0.3 s here (2026-12-11): the poll fails the
  // test after 30 s, which holds on a machine many times slower.
  const listed = async count => {
    for (const end = performance.now() + 30_000; (await jobs()).length < count && performance.now() < end;) await sleep(20);
    assert.equal((await jobs()).length, count);
  };
  // The kit's slow job runs until slow.go is in the folder it runs in (tests/fixtures/fakekit/fake.js).
  const go = path.join(outDir, 'slow.go');
  try {
    // The client gives up on the call once its job is listed, and the job then ends.
    await callAndCancel(session.client, () => listed(1), slow);
    writeFileSync(go, '');
    const again = await call(session.client, slow);
    assert.equal(resultFacts(again).status, 'done', text(again));
    assert.equal(resultFacts(again).continued, true);
    assert.equal(CONTINUED.exec(text(again))?.[2], 'give another out_dir', text(again));
    assert.equal((await jobs()).length, 1);
    rmSync(go);

    // A call still waiting: the same call at once is refused for the folder, and after retryAfterMs it continues the job.
    const before = new Set(startLedger.records.values());
    const waiting = call(session.client, slow);
    await listed(2);
    const record = [...startLedger.records.values()].find(each => !before.has(each));
    const soon = await call(session.client, slow);
    assert.equal(soon.isError, true);
    assert.match(text(soon), /That is the job an identical call started \d+ s ago: wait for it with wait_for_job \(job_id job_\w+\), and do not call fake_make again for it\.$/);
    mock.timers.tick(TIMING.retryAfterMs);
    const later = call(session.client, slow);
    // The job ends once both calls wait for it.
    await until(() => record.active === 2);
    writeFileSync(go, '');
    const [first, after] = await Promise.all([waiting, later]);
    assert.equal(resultFacts(after).continued, true, text(after));
    assert.equal(resultFacts(after).job_id, resultFacts(first).job_id);
    assert.equal((await jobs()).length, 2);
  } finally {
    await session.close();
    rmSync(outDir, { recursive: true, force: true });
  }
}));

// A service that keeps answers for the jobs a call may continue, as MakersMCP-Server keeps the
// answers of its Kits/Start, follows the ledger's times and its bound from the package's main
// entry instead of copying them.
test('the package exports the ledger\'s times and the most calls it keeps, and the ledger keeps no more, the oldest going first', async () => {
  const makersmcp = await import('../dist/server.js');
  assert.deepEqual({ ...makersmcp.REPEAT_TIMING }, { retryAfterMs: 10_000, unansweredWindowMs: 10 * 60_000 });
  assert.ok(Object.isFrozen(makersmcp.REPEAT_TIMING));
  assert.equal(makersmcp.MAX_REPEAT_RECORDS, 1000);
  const { StartLedger } = await import('../dist/repeats.js');
  const ledger = new StartLedger();
  const view = id => ({ id, kit: 'fakekit', tool: 'fake_make', title: 'Fake make', status: 'running', exitCode: null, elapsedSeconds: 0 });
  const records = [];
  for (let n = 0; n < makersmcp.MAX_REPEAT_RECORDS + 5; n++) {
    const record = ledger.start(`key-${n}`, async () => view(`job_${n}`), n);
    ledger.attach(record);
    records.push(record);
  }
  await Promise.all(records.map(record => record.started));
  const keys = [...ledger.records.keys()];
  assert.equal(keys.length, makersmcp.MAX_REPEAT_RECORDS);
  assert.deepEqual([keys[0], keys.at(-1)], ['key-5', `key-${makersmcp.MAX_REPEAT_RECORDS + 4}`]);
});

// A service author reads the repeatTiming option and the ledger in the typings the package ships, so they say what the ledger
// does: a call that ended in an error after its job started leaves that job for an identical call to continue, as a call
// cancelled or cut off does (the test above of a wait that ended in an error), where they said only a call whose client got no
// answer, which told such an author that an error lets the job go.
test('the typings say that an identical call continues the job of a call that ended in an error after its job started, as of one cancelled or cut off', () => {
  const docOf = (file, declaration) => {
    const source = readFileSync(path.join(here, '..', 'dist', file), 'utf8');
    const at = source.indexOf(declaration);
    assert.ok(at > 0, `${file} has no ${declaration}`);
    return source.slice(source.lastIndexOf('/**', at) + 3, source.lastIndexOf('*/', at)).split('\n').map(line => line.replace(/^\s*\*\s?/, '')).join(' ').replace(/\s+/g, ' ').trim();
  };
  assert.equal(docOf('server.d.ts', 'repeatTiming?:'), 'When a kit tool call identical to an earlier one of the same backend identity continues that call\'s job instead of starting another: within unansweredWindowMs of that call ending with no answer that reached its client or in an error after its job started, or while it still waits, once retryAfterMs have passed since it began. Default: REPEAT_TIMING, 10 minutes and 10 seconds.');
  assert.equal(docOf('repeats.d.ts', 'unansweredWindowMs:'), 'How long after a call ended unanswered, cancelled, cut off or in an error after its job started, so that its client did not get the job\'s result, an identical call continues its job.');
  assert.equal(docOf('repeats.d.ts', 'unansweredAt?:'), 'When a call serving it last ended without the job\'s result reaching its client: cancelled, cut off, or in an error after the job started.');
  assert.equal(docOf('repeats.d.ts', 'find(key:'), 'The job an identical call should continue: one whose last call ended without the job\'s result reaching its client, cancelled, cut off or in an error after the job started, within the window, or one an identical call still waits for, begun at least retryAfterMs before.');
  assert.equal(docOf('repeats.d.ts', 'release(record:'), 'A call stops serving the job. answered: its client got the job, so an identical call after it is a new one. unanswered: its client did not get the job\'s result, as when the call was cancelled or cut off, or ended in an error after the job started, so an identical call soon after continues it. failed: there is no job to continue.');
  // markUnanswered is what a cancel or a closed connection calls, and says so.
  assert.equal(docOf('repeats.d.ts', 'markUnanswered(record:'), 'A call serving the job lost its client, so its answer will not arrive.');
});

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test, { mock } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { NotStartedError, createMcpServer, loadKitDefinitions, resultFacts } from '../dist/server.js';
import { DOC_END, DOC_NOTE, JOBS_NOTE } from '../dist/results.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixtures = path.join(here, 'fixtures');
const definitions = ['fakekit.json', 'otherkit.json']
  .map(file => JSON.parse(readFileSync(path.join(fixtures, file), 'utf8')));

const EXPIRES = Date.UTC(2026, 10, 8, 12, 30) / 1000;

// A backend like a hosted service's: it runs fakekit only, or every kit it is given,
// and keeps its jobs in memory.
class FakeHostedBackend {
  where = 'hosted';
  place = 'on example.com';
  started = [];
  jobs = new Map();
  closed = false;

  constructor({ runs = ['fakekit'] } = {}) {
    this.runs = runs;
  }

  available(kits) {
    return kits.map(definition => this.runs === 'all' || this.runs.includes(definition.kit)
      ? { definition, version: '9.9.9' }
      : { definition, reason: 'not running on example.com right now' });
  }

  async start({ kit, tool, input }) {
    this.started.push({ kit: kit.definition.kit, tool: tool.name, input });
    if (input.url === 'https://busy.example.com/') throw new NotStartedError('Too many jobs today. Try again in 3 hours.');
    const id = `job${this.jobs.size + 1}`;
    const view = {
      id, kit: kit.definition.kit, tool: tool.name, title: tool.title, status: 'running',
      exitCode: null, elapsedSeconds: 0, folder: `${tool.name} ${id}`, lastLine: 'Opening the page',
    };
    this.jobs.set(id, view);
    return view;
  }

  async wait(id, seconds, options = {}) {
    const view = this.jobs.get(id);
    if (!view) return undefined;
    options.onLine?.('Saving the files');
    if (seconds > 0) {
      Object.assign(view, {
        status: 'done', exitCode: 0, elapsedSeconds: 12, summary: 'Saved 2 files.', expiresAt: EXPIRES,
        files: [
          { path: 'REPORT.md', bytes: 120, url: `https://files.example.com/${id}/REPORT.md?s=1` },
          { path: 'logo.svg', bytes: 2048, url: `https://files.example.com/${id}/logo.svg?s=1` },
        ],
        docs: [{ name: 'REPORT.md', text: '# Report\n\nAll good.' }],
      });
      delete view.lastLine;
    }
    return view;
  }

  async cancel(id) {
    const view = this.jobs.get(id);
    if (view) view.status = 'canceled';
    return view;
  }

  async list() {
    return [...this.jobs.values()].reverse();
  }

  setupReport({ version, enabled }) {
    return `hosted ${version}: ${[...enabled].join(', ')}`;
  }

  close() {
    this.closed = true;
  }
}

async function withHosted(callback, { kits = definitions, runs, backend = new FakeHostedBackend({ runs }) } = {}) {
  const server = createMcpServer({ definitions: kits, backend });
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  try {
    await callback(client, backend);
  } finally {
    await client.close();
    await server.close();
  }
  return backend;
}

// The kits in kits/, as a hosted service lists them.
const withRealKits = callback => withHosted(callback, { kits: loadKitDefinitions(), runs: 'all' });

const text = result => result.content.map(item => item.text).join('\n');
// A doc as a result shows it: under its heading and the line for the kit's notes, in a fence.
const shownDoc = (name, body) => `### ${name}\n\n${DOC_NOTE}\n\`\`\`markdown\n${body}\n\`\`\`\n${DOC_END}`;
const escaped = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

test('a hosted backend gets the kits it runs, no out_dir, and file params that take links', async () => {
  await withHosted(async (client) => {
    const { tools } = await client.listTools();
    const names = tools.map(tool => tool.name);
    assert.ok(names.includes('fake_make') && names.includes('fake_file'));
    assert.ok(!names.includes('other_make'));
    const make = tools.find(tool => tool.name === 'fake_make');
    assert.equal(make.inputSchema.properties.out_dir, undefined);
    assert.match(make.description, /\(fakekit 9\.9\.9, on example\.com\.\)$/);
    assert.equal(make.annotations.openWorldHint, true);
    const file = tools.find(tool => tool.name === 'fake_file').inputSchema.properties.file;
    assert.match(file.description, /job:<job_id>\/<path>/);
    assert.ok(file.pattern);
  });
});

test('a hosted job returns links to its files and when they stop working', async () => {
  await withHosted(async (client, backend) => {
    const result = await client.callTool({ name: 'fake_make', arguments: { url: 'https://example.com/', deep: true } });
    assert.deepEqual(backend.started, [{ kit: 'fakekit', tool: 'fake_make', input: { url: 'https://example.com/', deep: true } }]);
    assert.equal(resultFacts(result).status, 'done');
    assert.equal(resultFacts(result).expires_at, '2026-11-08T12:30:00.000Z');
    assert.equal(resultFacts(result).files[1].url, 'https://files.example.com/job1/logo.svg?s=1');
    // A later job takes them as job:<job_id>/<path> until that time too, and not after, when the service deletes them.
    assert.match(text(result), /Files, to download or to give a later job as job:job1\/<path>, until 2026-11-08 12:30 UTC:\n\n- REPORT\.md \(120 B\): https:\/\/files\.example\.com\/job1\/REPORT\.md\?s=1/);
    // Under the links, that each opens one file: a folder has none, and a link made up from a file's leads nowhere.
    assert.match(text(result), /logo\.svg\?s=1\n\nEach link opens only the file it names, and none opens a folder: hand each file over with its own link\.\n\nWhat the kit printed, /);
    assert.ok(text(result).endsWith(shownDoc('REPORT.md', '# Report\n\nAll good.')), text(result));
    assert.doesNotMatch(text(result), /Folder:/);
  });
});

test('a hosted job whose view has a path or a text of another type gives its result and its line in list_jobs without it', async () => {
  // A hosted service's view is its JSON, which the server reads as it comes: a value of another type where a path goes
  // used to stop the job's result with a TypeError, and a time the links end that is no number stopped list_jobs too.
  class OddBackend extends FakeHostedBackend {
    async wait(id, seconds, options) {
      const view = await super.wait(id, seconds, options);
      return view?.status !== 'done' ? view : {
        ...view,
        folder: { name: 'fake_make job1' },
        summary: ['Saved 2 files.'],
        expiresAt: 'in three days',
        inputs: { file: ['job:job0/film.json'] },
        files: [
          ...view.files, { path: { name: 'x.png' }, bytes: 1 }, { path: 7, bytes: 2 }, { path: ['y.png'], bytes: 3 }, null, 'loose.txt',
          { path: 'sized.png', bytes: '12' }, { path: 'linked.png', bytes: 4, url: { href: 'https://files.example.com/linked.png' } },
        ],
        docs: [...view.docs, { name: { file: 'X.md' }, text: 'x' }, { name: 'Y.md', text: 5 }, null, { name: 'Z.md', text: '# Z', more: [] }],
      };
    }

    async list() {
      return Promise.all([...this.jobs.keys()].map(id => this.wait(id, 0)));
    }
  }
  await withHosted(async (client) => {
    const result = await client.callTool({ name: 'fake_make', arguments: { url: 'https://example.com/' } });
    assert.notEqual(result.isError, true, text(result));
    assert.equal(resultFacts(result).status, 'done');
    assert.deepEqual(resultFacts(result).files.map(file => file.path), ['REPORT.md', 'logo.svg', 'linked.png']);
    assert.equal(resultFacts(result).files[2].url, undefined);
    assert.deepEqual(resultFacts(result).docs.map(doc => doc.name), ['REPORT.md', 'Z.md']);
    assert.equal(resultFacts(result).folder, undefined);
    assert.equal(resultFacts(result).expires_at, undefined);
    assert.match(text(result), new RegExp('^## Fake make: done in 12 s\\n\\nJob ID: job1\\n\\nFiles:\\n\\n- REPORT\\.md \\(120 B\\): https:\\/\\/files\\.example\\.com\\/job1\\/REPORT\\.md\\?s=1\\n- logo\\.svg \\(2\\.0 KB\\): \\S+\\n- linked\\.png \\(4 B\\)\\n\\n'
      + 'Each link opens only the file it names, and none opens a folder: hand each file over with its own link\\.\\n\\n'
      + `${escaped(shownDoc('REPORT.md', '# Report\n\nAll good.'))}\\n\\n${escaped(shownDoc('Z.md', '# Z'))}$`));
    assert.doesNotMatch(text(result), /object|undefined|NaN/);
    const listed = await client.callTool({ name: 'list_jobs', arguments: {} });
    assert.notEqual(listed.isError, true, text(listed));
    assert.equal(text(listed), `## Jobs\n\n- job1: fake_make, done, 12 s, 3 files\n\n${JOBS_NOTE}`);
    assert.equal(resultFacts(listed).jobs[0].file_count, 3);
  }, { backend: new OddBackend() });
});

test('a hosted file param refuses a local path, and a job the service refuses is not started', async () => {
  await withHosted(async (client, backend) => {
    const local = await client.callTool({ name: 'fake_file', arguments: { file: '/home/me/film.json' } });
    assert.equal(local.isError, true);
    const linked = await client.callTool({ name: 'fake_file', arguments: { file: 'job:job0/film.json', wait_seconds: 0 } });
    assert.equal(resultFacts(linked).status, 'running');
    assert.deepEqual(resultFacts(linked).next_action, { tool: 'wait_for_job', arguments: { job_id: 'job1' } });

    const busy = await client.callTool({ name: 'fake_make', arguments: { url: 'https://busy.example.com/' } });
    assert.equal(busy.isError, true);
    assert.match(text(busy), /## Fake make: not started\n\nToo many jobs today/);
    assert.equal(backend.started.length, 2);
  });
});

test('hosted, an earlier job\'s file whose path holds a control character the schema lets through goes to the service as it is, which keeps its own files', async () => {
  await withHosted(async (client, backend) => {
    const result = await client.callTool({ name: 'fake_file', arguments: { file: 'job:job0/film\u0001.json', wait_seconds: 0 } });
    assert.equal(resultFacts(result).status, 'running', text(result));
    assert.deepEqual(backend.started.map(entry => entry.input.file), ['job:job0/film\u0001.json']);
  });
});

test('hosted, a call that gives out_dir is refused with why, and starts nothing', async () => {
  await withHosted(async (client, backend) => {
    const result = await client.callTool({ name: 'fake_make', arguments: { url: 'https://example.com', out_dir: 'mine' } });
    assert.equal(result.isError, true);
    assert.equal(text(result), 'MCP error -32602: Input validation error: Invalid arguments for tool fake_make: Unknown argument `out_dir`. '
      + 'This tool takes `url`, `deep`, `plain`, `sizes`, `page`, `theme`, `count`, `wait_seconds`. Nothing was started. '
      + 'Each job here saves in a folder of its own, so no tool here takes `out_dir`.');
    assert.deepEqual(backend.started, []);
  });
});

test('the core tools ask the hosted backend, and an unknown job says where to look', async () => {
  const backend = await withHosted(async (client, backend) => {
    await client.callTool({ name: 'fake_make', arguments: { url: 'https://example.com/', wait_seconds: 0 } });
    const waited = await client.callTool({ name: 'wait_for_job', arguments: { job_id: 'job1', wait_seconds: 5 } });
    assert.equal(resultFacts(waited).status, 'done');
    const listed = await client.callTool({ name: 'list_jobs', arguments: {} });
    assert.match(text(listed), /- job1: fake_make, done, 12 s, 2 files until 2026-11-08 12:30 UTC, fake_make job1\n/);
    const unknown = await client.callTool({ name: 'wait_for_job', arguments: { job_id: 'nope' } });
    assert.equal(unknown.isError, true);
    assert.match(text(unknown), /list_jobs shows your jobs/);
    const setup = await client.callTool({ name: 'check_setup', arguments: {} });
    assert.match(text(setup), /^hosted \d+\.\d+\.\d+: fakekit$/);
    assert.equal(backend.closed, false);
  });
  // Closing the server tells the backend.
  assert.equal(backend.closed, true);
});

test('hosted, a kit param that takes text or a file refuses a path on the server', async () => {
  await withRealKits(async (client, backend) => {
    const refused = [
      ['check_video', { film: 'job:job0/film.mp4', cuts: '/home/someone/.env.production' }],
      ['check_video', { film: 'job:job0/film.mp4', cuts: '../cuts.json' }],
      ['record_demo_video', { url: 'https://example.com', background: '/var/www/site/uploads/private.png' }],
      ['record_demo_video', { url: 'https://example.com', background: 'poster.png' }],
    ];
    for (const [name, args] of refused) {
      const result = await client.callTool({ name, arguments: args });
      assert.equal(result.isError, true, `${name} ${JSON.stringify(args)}`);
    }
    assert.equal(backend.started.length, 0, 'no job started');

    const taken = [
      ['check_video', { film: 'job:job0/film.mp4', cuts: '3.2,7.5' }],
      ['check_video', { film: 'job:job0/film.mp4', cuts: 'job:job0/cuts.json' }],
      ['check_video', { film: 'job:job0/film.mp4', cuts: 'https://example.com/cuts.json' }],
      ['record_demo_video', { url: 'https://example.com', background: '#0f172a, #1e293b' }],
      ['record_demo_video', { url: 'https://example.com', background: 'https://example.com/backdrop.png' }],
    ];
    for (const [name, args] of taken) {
      const result = await client.callTool({ name, arguments: { ...args, wait_seconds: 0 } });
      assert.notEqual(result.isError, true, `${name} ${JSON.stringify(args)}: ${text(result)}`);
    }
    assert.equal(backend.started.length, taken.length);

    const { tools } = await client.listTools();
    const cuts = tools.find(entry => entry.name === 'check_video').inputSchema.properties.cuts;
    assert.match(cuts.description, /For a file, give an https link to it, or job:<job_id>\/<path>/);
  });
});

test('hosted, no kit param that names a file is plain text, so none skips the file rules', () => {
  for (const kit of loadKitDefinitions()) {
    for (const entry of kit.tools) {
      for (const [name, param] of Object.entries(entry.params)) {
        if (['string', 'list', 'repeat'].includes(param.type)) {
          assert.doesNotMatch(param.description, /\bfiles?\b/i, `${entry.name}.${name} is ${param.type} but takes a file`);
        }
      }
    }
  }
});

test('hosted, the tool descriptions speak of the server, not of the agent\'s machine or of editing its files', async () => {
  await withRealKits(async client => {
    const { tools } = await client.listTools();
    for (const entry of tools) {
      const texts = [entry.description, ...Object.values(entry.inputSchema.properties ?? {}).map(param => param.description ?? '')];
      for (const words of texts) {
        assert.doesNotMatch(words, /this machine/i, entry.name);
        assert.doesNotMatch(words, /\bedit/i, entry.name);
      }
    }
    const byName = Object.fromEntries(tools.map(entry => [entry.name, entry]));
    // The description starts with "Use it when the user wants ..." once the kit file gives asks.
    assert.match(byName.render_launch_film.description, /Renders the film\.json of an earlier make_launch_film or plan_launch_film job/);
    assert.match(byName.render_launch_film.inputSchema.properties.film.description, /job:<job_id>\/film\.json/);
    assert.match(byName.plan_launch_film.description, /A film\.json cannot be changed here yet/);
    const source = byName.make_launch_stills.inputSchema.properties.source.description;
    assert.match(source, /job:<job_id>\/film\.json/);
    assert.match(source, /A link is read as the website, and one that ends in \.json is refused\./);
    assert.doesNotMatch(source, /Give an https link to the file/);
    // A manifest link works, since the kit fetches it.
    assert.match(byName.check_pwa_screenshots.inputSchema.properties.manifest.description, /Give an https link to the file/);
  });
});

test('hosted, the instructions do not promise that any file can be a link', async () => {
  await withRealKits(async client => {
    const instructions = client.getInstructions();
    assert.doesNotMatch(instructions, /Give files as https links/);
    // A film.json from a link would come alone, and make_launch_stills reads a link as the website.
    assert.match(instructions, /A file an earlier job saved goes in as job:<job_id>\/<path>, so the files it names come with it: give a film\.json or a brand kit so\./);
    assert.match(instructions, /; one for an address or a file reads a link only as the address\./);
    assert.doesNotMatch(instructions, /this machine/);
  });
});

// voiceoverfit's tools hosted: one take by link or as a job's file, no music, hit or out_dir, which only a run on the user's own
// machine takes, cues as seconds or a JSON list kept as text, a script with a line break kept as text, and every file a link or a
// job's file, never a path on the server.
test('hosted, fit_voice, clean_voice and check_voice take files as links or a job\'s files, cues and a script as text, and no music', async () => {
  await withRealKits(async (client, backend) => {
    const { tools } = await client.listTools();
    const byName = Object.fromEntries(tools.map(entry => [entry.name, entry]));
    const fit = byName.fit_voice.inputSchema.properties;
    for (const name of ['music', 'hit', 'out_dir']) assert.equal(Object.hasOwn(fit, name), false, `fit_voice takes ${name} here`);
    assert.equal(Object.hasOwn(byName.clean_voice.inputSchema.properties, 'out_dir'), false);
    assert.match(fit.voice.description, /job:<job_id>\/<path>/);
    assert.match(fit.cues.description, /whose video does not come with it, so give video again/);
    assert.match(byName.clean_voice.inputSchema.properties.voice.description, /up to 3600 seconds long here/);
    assert.match(byName.fit_voice.description, /fit_music lays music under the voice, given this fit's voice\.wav as voice\./);
    for (const [name, args] of [
      ['fit_voice', { voice: 'job:job0/take.wav', cues: '0,4.5,9', music: 'job:job0/track.mp3' }],
      ['fit_voice', { voice: '/home/someone/take.wav', cues: '0,4.5,9' }],
      ['fit_voice', { voice: 'job:job0/take.wav', cues: '../cues.json' }],
      ['fit_voice', { voice: 'job:job0/take.wav', cues: '0', script: '/home/someone/script.md' }],
      ['clean_voice', { voice: 'take.wav' }],
      ['check_voice', { voice: 'job:job0/voice.wav', out_dir: 'checks' }],
    ]) {
      const result = await client.callTool({ name, arguments: args });
      assert.equal(result.isError, true, `${name} ${JSON.stringify(args)}`);
    }
    assert.equal(backend.started.length, 0, 'no job started');
    const taken = [
      ['fit_voice', { voice: 'https://example.com/take.mp3', cues: '0,4.5,9', script: 'Open the board.\nAdd a card.\n' }],
      ['fit_voice', { voice: 'job:job0/take.wav', cues: '[0, 4.5, 9]', video: 'job:job0/demo.mp4' }],
      ['fit_voice', { voice: 'job:job0/take.wav', cues: 'job:job0/steps.json', clean: false, skip: ['denoise'] }],
      ['clean_voice', { voice: 'https://example.com/episode.wav', max_pause: 0.8 }],
      ['clean_voice', { voice: 'https://example.com/talk.mp4', max_pause: 0.6, cut: ['-0:12', '1:05-1:12'], keep: ['3:10-3:40'], words: 'job:job0/words.json' }],
      ['check_voice', { voice: 'job:job0/voice.wav', lufs: -16 }],
    ];
    for (const [name, args] of taken) {
      const result = await client.callTool({ name, arguments: { ...args, wait_seconds: 0 } });
      assert.notEqual(result.isError, true, `${name} ${JSON.stringify(args)}: ${text(result)}`);
    }
    assert.deepEqual(backend.started.map(started => [started.tool, started.input]), taken);
  });
});

test('hosted, make_launch_stills refuses a link to a film.json, which the kit would look for on its disk', async () => {
  await withRealKits(async (client, backend) => {
    const refused = [
      'https://example.com/film.json',
      'https://example.com/plans/FILM.JSON',
      // A file an earlier job saved that the kit would read as an address.
      'job:job0/film.txt',
      '/srv/jobs/job0/film.json',
      'film.json',
    ];
    for (const source of refused) {
      const result = await client.callTool({ name: 'make_launch_stills', arguments: { source } });
      assert.equal(result.isError, true, source);
    }
    assert.equal(backend.started.length, 0, 'no job started');

    // The website, a link the kit reads as the website, and the film.json an earlier job saved.
    const taken = ['https://linear.app', 'https://files.example.com/job0/film.json?sig=1', 'job:job0/film.json', 'job:job0/plans/FILM.JSON'];
    for (const source of taken) {
      const result = await client.callTool({ name: 'make_launch_stills', arguments: { source, wait_seconds: 0 } });
      assert.notEqual(result.isError, true, `${source}: ${text(result)}`);
    }
    assert.deepEqual(backend.started.map(job => job.input.source), taken);

    // A client that checks the schema itself gets the same rule.
    const { tools } = await client.listTools();
    const schema = tools.find(entry => entry.name === 'make_launch_stills').inputSchema.properties.source;
    const pattern = new RegExp(schema.pattern);
    assert.deepEqual([...refused, ...taken].map(value => pattern.test(value)), [...refused.map(() => false), ...taken.map(() => true)]);
  });
});

// A backend whose start takes `startMs`, as a hosted service's can, and whose jobs run past every wait. Its pauses are timers
// of the global setTimeout, which node:test's mock timers drive.
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
class SlowStartBackend extends FakeHostedBackend {
  waits = [];

  constructor(startMs) {
    super();
    this.startMs = startMs;
  }

  async start(request) {
    await pause(this.startMs);
    return super.start(request);
  }

  async wait(id, seconds) {
    this.waits.push(seconds);
    if (seconds > 0) await pause(seconds * 1000);
    return this.jobs.get(id);
  }
}

// The clock and the timers run on node:test's mock timers, which the test moves on 100 ms at a time while the call is not
// answered, once every promise of the turns before has run: the start, the wait and the call's own count of wait_seconds read
// that clock alone, so what each waits is exact, on any machine. A call never answered ends at the client's own request
// timeout, 60 s on that clock.
async function onMockClock(call) {
  const calledAt = Date.now();
  let settled;
  call().then(value => {
    settled = { value };
  }, error => {
    settled = { error };
  });
  while (!settled) {
    for (let turns = 0; turns < 10 && !settled; turns++) await new Promise(resolve => setImmediate(resolve));
    if (!settled) mock.timers.tick(100);
  }
  if (settled.error) throw settled.error;
  return { answer: settled.value, took: Date.now() - calledAt };
}

test('wait_seconds counts from the start of the call, so the time a start takes comes out of it', async () => {
  const backend = new SlowStartBackend(2000);
  await withHosted(async client => {
    mock.timers.enable({ apis: ['setTimeout', 'Date'] });
    try {
      const { answer: result, took } = await onMockClock(() => client.callTool({ name: 'fake_make', arguments: { url: 'https://example.com', wait_seconds: 3 } }));
      assert.equal(resultFacts(result).status, 'running');
      assert.deepEqual(backend.waits, [1]);
      assert.equal(took, 3000);

      // A start that takes longer than wait_seconds leaves nothing to wait.
      const { answer: quick, took: quickTook } = await onMockClock(() => client.callTool({ name: 'fake_make', arguments: { url: 'https://example.com', wait_seconds: 1 } }));
      assert.equal(resultFacts(quick).status, 'running');
      assert.deepEqual(backend.waits, [1, 0]);
      assert.equal(quickTook, 2000);
    } finally {
      mock.timers.reset();
    }
  }, { backend });
});

test('a call cancelled before its job starts starts none', async () => {
  const backend = new FakeHostedBackend();
  const server = createMcpServer({ definitions, backend });
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  try {
    // The call and its cancel arrive together, as from a client that gave up on it at once.
    void clientTransport.send({ jsonrpc: '2.0', id: 'call-1', method: 'tools/call', params: { name: 'fake_make', arguments: { url: 'https://example.com' } } });
    void clientTransport.send({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 'call-1', reason: 'gave up' } });
    // The server and this backend run on promises alone, in this process, so the cancelled call has done all it ever will
    // within a few turns of the event loop: the test waits 100 turns, not a time.
    for (let turns = 0; turns < 100; turns++) await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(backend.started, []);
    // The same call not cancelled starts its job.
    const started = await client.callTool({ name: 'fake_make', arguments: { url: 'https://example.com', wait_seconds: 0 } });
    assert.equal(resultFacts(started).status, 'running');
    assert.equal(backend.started.length, 1);
  } finally {
    await client.close();
    await server.close();
  }
});

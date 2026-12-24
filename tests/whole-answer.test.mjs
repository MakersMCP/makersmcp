// The text of an answer is the whole answer. Claude Code, VS Code and Codex give their model structuredContent alone where a result
// has both halves, and up to 0.2.12 every job's result had both: list_caption_styles wrote 5,168 letters of text, and 395 of the other
// half reached the model in Claude Code 2.1.354. What a kit noted, printed or found was in the text alone. So no tool here declares an
// outputSchema, which asks for that half, and no answer has it. A program finds a job's facts in the result's _meta.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { LINKS_BUDGET, MAX_LISTED, RESULT_BUDGET } from '../dist/results.js';
import { createMcpServer, loadKitDefinitions, RESULT_FACTS, resultFacts } from '../dist/server.js';

const fakekit = JSON.parse(readFileSync(new URL('./fixtures/fakekit.json', import.meta.url), 'utf8'));
const text = result => result.content.map(item => item.text).join('\n');
const SITE = { url: 'https://example.com/' };

/** A job as a backend shows it, done with two files and a note unless `over` says otherwise. */
const job = (id, over = {}) => ({
  id, kit: 'fakekit', tool: 'fake_make', title: 'Fake make', status: 'done', exitCode: 0, elapsedSeconds: 12, folder: '/home/me/fake',
  summary: 'Saved 2 files.', files: [{ path: 'REPORT.md', bytes: 120 }, { path: 'logo.svg', bytes: 2048 }],
  docs: [{ name: 'REPORT.md', text: '# Report\n\nThe third headline is cut.' }], ...over,
});
const LINKS = {
  folder: undefined, expiresAt: Date.UTC(2026, 11, 28, 12, 30) / 1000,
  files: [{ path: 'REPORT.md', bytes: 120, url: 'https://files.example.com/a/REPORT.md' }, { path: 'logo.svg', bytes: 2048, url: 'https://files.example.com/a/logo.svg' }],
};
const STATES = {
  'done here': job('job_1'),
  'done on a server': job('job_2', LINKS),
  'a check that did not pass': job('job_3', { tool: 'fake_check', title: 'Fake check', exitCode: 1, check: true, folder: undefined, files: undefined, docs: undefined, summary: 'The third headline is cut.' }),
  'a check that passed': job('job_4', { tool: 'fake_check', title: 'Fake check', check: true, folder: undefined, files: undefined, docs: undefined }),
  failed: job('job_5', { status: 'failed', exitCode: 2, folder: undefined, files: undefined, docs: undefined, summary: undefined, failure: 'fakekit: no page at that address' }),
  canceled: job('job_6', { status: 'canceled', exitCode: null, folder: undefined, files: undefined, docs: undefined, summary: undefined }),
  running: job('job_7', { status: 'running', exitCode: null, folder: undefined, files: undefined, docs: undefined, summary: undefined, lastLine: 'Drawing slide 3 of 9' }),
};

/** A client of a makersmcp whose backend answers every call with `views`: wait_for_job by its id, list_jobs with all of them. */
async function connected(where, views, callback, definitions = [fakekit]) {
  const byId = new Map(views.map(view => [view.id, view]));
  const backend = {
    where, place: where === 'hosted' ? 'on example.com' : 'on this machine', ...(where === 'local' ? { baseDir: '/home/me' } : {}),
    available: kits => kits.map(definition => ({ definition, version: '9.9.9' })),
    start: async () => views[0], wait: async id => byId.get(id), cancel: async id => byId.get(id), list: async () => views,
    setupReport: () => 'ready', close() {},
  };
  const server = createMcpServer({ definitions, backend });
  const client = new Client({ name: 'whole-answer-test', version: '1.0.0' });
  const [here, there] = InMemoryTransport.createLinkedPair();
  await server.connect(there);
  await client.connect(here);
  try {
    await callback(client);
  } finally {
    await client.close();
    await server.close();
  }
}

/** Every text a fact holds, so each can be looked for in the answer's own text. */
const texts = value => (value && typeof value === 'object' ? Object.values(value).flatMap(texts) : typeof value === 'string' ? [value] : []);

test('no tool asks for the half of an answer that hides the text, with every kit on, here and on a server', async () => {
  for (const where of ['local', 'hosted']) {
    await connected(where, [], async (client) => {
      const { tools } = await client.listTools();
      assert.ok(tools.length > 25, `${where}: ${tools.length} tools`);
      assert.deepEqual(tools.filter(tool => tool.outputSchema).map(tool => tool.name), [], where);
    }, loadKitDefinitions());
  }
});

test('no answer has that half: a job in any state, the list of jobs, a job that is not there and a call that is refused', async () => {
  for (const where of ['local', 'hosted']) {
    const views = Object.values(STATES);
    await connected(where, views, async (client) => {
      const answers = [
        await client.callTool({ name: 'fake_make', arguments: SITE }),
        await client.callTool({ name: 'fake_make', arguments: { ...SITE, no_such: 1 } }),
        await client.callTool({ name: 'list_jobs', arguments: {} }),
        await client.callTool({ name: 'cancel_job', arguments: { job_id: 'job_6' } }),
        await client.callTool({ name: 'wait_for_job', arguments: { job_id: 'job_none' } }),
      ];
      for (const { id } of views) answers.push(await client.callTool({ name: 'wait_for_job', arguments: { job_id: id } }));
      for (const answer of answers) {
        assert.equal(answer.structuredContent, undefined, text(answer));
        assert.ok(text(answer).length > 10);
      }
    });
  }
});

test('what the facts of a job say, its text says too, so an assistant that gets the text alone misses nothing', async () => {
  for (const [state, view] of Object.entries(STATES)) {
    await connected(view === STATES['done on a server'] ? 'hosted' : 'local', [view], async (client) => {
      const answer = await client.callTool({ name: 'wait_for_job', arguments: { job_id: view.id } });
      const { job_id, kit, tool, status, passed, next_action, expires_at, exit_code, elapsed_seconds, ...rest } = resultFacts(answer);
      const said = text(answer);
      // The words of each, as they stand: the folder, the files with their links, the last step, the notes' names and places, and the Next line.
      if (rest.docs) for (const doc of rest.docs) delete doc.path;
      for (const words of texts(rest)) assert.ok(said.includes(words), `${state}: ${words}\n${said}`);
      assert.ok(said.startsWith(`## ${view.title}: `) && said.includes(`${elapsed_seconds} s`), said);
      assert.equal(status, view.status);
      if (status === 'failed') assert.ok(said.includes(`(exit code ${exit_code})`) && said.includes(view.failure), said);
      if (passed !== undefined) assert.ok(said.startsWith(`## Fake check: ${passed ? 'passed' : 'failed the check'} `), said);
      if (expires_at) assert.ok(said.includes(`until ${expires_at.slice(0, 16).replace('T', ' ')} UTC`), said);
      if (next_action) assert.ok(said.includes('\n\nNext: Call wait_for_job with this job_id to keep waiting.'), said);
      // A done job's text has no use for the id, or gives it with its files (job:<job_id>/<path>); list_jobs gives it always.
      if (status !== 'done') assert.ok(said.includes(`Job ID: ${job_id}`), said);
      if (view.summary) assert.ok(said.includes(view.summary), said);
      for (const doc of view.docs ?? []) assert.ok(said.includes(doc.text), said);
    });
  }
});

test('the list of jobs says in its text how each one ended, how many files it has and what a running one does, and how to get a result', async () => {
  await connected('local', Object.values(STATES), async (client) => {
    const answer = await client.callTool({ name: 'list_jobs', arguments: {} });
    assert.equal(text(answer), [
      '## Jobs',
      [
        '- job_1: fake_make, done, 12 s, 2 files, /home/me/fake',
        '- job_2: fake_make, done, 12 s, 2 files',
        '- job_3: fake_check, failed the check, 12 s',
        '- job_4: fake_check, passed, 12 s',
        '- job_5: fake_make, failed, 12 s',
        '- job_6: fake_make, canceled, 12 s',
        '- job_7: fake_make, running, 12 s, last step: `Drawing slide 3 of 9`',
      ].join('\n'),
      "Next: Call wait_for_job with a job's id for its result. It waits for one that is still running.",
    ].join('\n\n'));
    const { jobs } = resultFacts(answer);
    assert.deepEqual(jobs.map(listed => [listed.job_id, listed.status, listed.passed, listed.file_count, listed.files]), [
      ['job_1', 'done', undefined, 2, undefined], ['job_2', 'done', undefined, 2, undefined], ['job_3', 'done', false, undefined, undefined],
      ['job_4', 'done', true, undefined, undefined], ['job_5', 'failed', undefined, undefined, undefined],
      ['job_6', 'canceled', undefined, undefined, undefined], ['job_7', 'running', undefined, undefined, undefined],
    ]);
  });
});

// A file on a server is reached by its link alone, and up to 0.2.12 the links past the fortieth stood in the other half. A folder
// here has every file, so its list ends at forty.
test('a job on a server lists every link that fits, past the forty files a list here ends at, and says how many it leaves out', async () => {
  const many = (count, name) => Array.from({ length: count }, (_, i) => ({ path: name(String(i + 1).padStart(3, '0')), bytes: 10 }));
  const linked = files => files.map(file => ({ ...file, url: `https://api.example.com/v1/Files/0f5c2e9a-1b2c-4d3e-8f90-123456789abc/${'k'.repeat(24)}/${file.path}` }));
  const note = '# Notes\n\nWhat the kit could not do.';
  const answerOf = async (where, over) => {
    let said;
    await connected(where, [job('job_9', { docs: [{ name: 'NOTES.md', text: note }], ...over })], async (client) => {
      said = text(await client.callTool({ name: 'wait_for_job', arguments: { job_id: 'job_9' } }));
    });
    return { said, lines: said.split('\n').filter(line => /^- .*\(10 B\)/.test(line)), more: /^- and (\d+) more$/m.exec(said)?.[1] };
  };
  const short = n => `shots/page-${n}.png`;
  const files = linked(many(130, short));
  const all = await answerOf('hosted', { ...LINKS, files });
  assert.deepEqual(all.lines, files.map(file => `- ${file.path} (10 B): ${file.url}`));
  assert.equal(all.more, undefined);

  // The most files a job lists, with names so long that not all their links fit: the notes keep their place in the answer.
  const long = linked(many(200, n => `shots/${'a-long-page-name-'.repeat(6)}${n}.png`));
  const some = await answerOf('hosted', { ...LINKS, files: long });
  assert.ok(some.lines.length > 60 && some.lines.length < 200, `${some.lines.length} files`);
  assert.equal(Number(some.more), 200 - some.lines.length);
  assert.ok(some.lines.join('\n').length <= LINKS_BUDGET);
  const full = await answerOf('hosted', { ...LINKS, files: long, docs: [{ name: 'NOTES.md', text: `${note}\n${'A line of the notes.\n'.repeat(3000)}` }], summary: 'word '.repeat(4000) });
  for (const { said } of [some, full]) assert.ok(said.includes(note) && said.length <= RESULT_BUDGET, `${said.length} characters`);

  const here = await answerOf('local', { files: many(130, short) });
  assert.deepEqual([here.lines.length, here.more], [MAX_LISTED, '90']);
  assert.ok(here.said.includes('/home/me/fake'), 'the folder, which has them all');
});

test('a job of one file is said to have one, and an empty list has no facts to miss', async () => {
  await connected('local', [job('job_8', { files: [{ path: 'logo.svg', bytes: 1 }] })], async (client) => {
    assert.match(text(await client.callTool({ name: 'list_jobs', arguments: {} })), /\n- job_8: fake_make, done, 12 s, 1 file, \/home\/me\/fake\n/);
  });
  await connected('local', [], async (client) => {
    const answer = await client.callTool({ name: 'list_jobs', arguments: {} });
    assert.equal(text(answer), 'No jobs yet.');
    assert.deepEqual(resultFacts(answer), { jobs: [] });
  });
});

test('the reader gives a result\'s facts, and nothing for an answer without them or with something else in their place', () => {
  const facts = { job_id: 'job_1', status: 'done' };
  assert.equal(RESULT_FACTS, 'com.makersmcp/result');
  assert.deepEqual(resultFacts({ content: [], _meta: { [RESULT_FACTS]: facts, other: 1 } }), facts);
  for (const answer of [{ content: [] }, { _meta: undefined }, { _meta: {} }, ...['done', null, [facts], 3].map(value => ({ _meta: { [RESULT_FACTS]: value } }))]) {
    assert.equal(resultFacts(answer), undefined, JSON.stringify(answer));
  }
});

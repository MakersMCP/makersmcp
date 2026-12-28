// A parameter that takes a list of files in an order (type "paths"), and a tool whose folder is the next free name (out.free), on
// listkit, a fixture that takes lists of files and saves only in a new or an empty folder. Everything a single path meets each file
// of a list meets too, so each check has a case with the bad file as item 2, whose place stands in the words.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ArgumentError, buildCommand, createMcpServer, isAvailable, LocalBackend, resolveKit, validateKitDefinition } from '../dist/server.js';
import { MOST_FREE } from '../dist/args.js';
import { refused, shownView } from '../dist/results.js';

const fixtures = fileURLToPath(new URL('./fixtures', import.meta.url));
const kitPaths = { listkit: path.join(fixtures, 'listkit'), fakekit: path.join(fixtures, 'fakekit') };
const definition = JSON.parse(readFileSync(path.join(fixtures, 'listkit.json'), 'utf8'));
const fakekit = JSON.parse(readFileSync(path.join(fixtures, 'fakekit.json'), 'utf8'));
const [make, again] = definition.tools;
const installed = new Map([definition, fakekit].map(kit => [kit.kit, resolveKit(kit, kitPaths)]));
const notPosix = process.platform === 'win32' && 'needs mkfifo and links';

/** Runs `callback` with a folder of its own, at its real path, that holds the photos 1.jpg to 3.jpg. */
async function withFolder(callback) {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'makersmcp-lists-')));
  const baseDir = path.join(root, 'work');
  mkdirSync(baseDir);
  for (const name of ['1.jpg', '2.jpg', '3.jpg']) writeFileSync(path.join(baseDir, name), name);
  try {
    return await callback({ root, baseDir, at: name => path.join(baseDir, name) });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const build = (tool, input, baseDir, more = {}) => buildCommand(tool, input, { baseDir, installed, ...more });
const line = built => JSON.parse(built.stdin);
const refusal = (tool, input, baseDir, more) => {
  try {
    build(tool, input, baseDir, more);
  } catch (error) {
    assert(error instanceof ArgumentError, `${error.stack}`);
    return error.message;
  }
  return assert.fail(`not refused: ${JSON.stringify(input).slice(0, 200)}`);
};

/** A backend on listkit and fakekit, and a start of list_make, or of another of its tools. */
function backendIn(baseDir, options = {}, used = fakekit) {
  const backend = new LocalBackend({ kitPaths, baseDir, ...options });
  const [kit] = backend.available([definition, used]).filter(isAvailable);
  return { backend, start: (input, tool = kit.definition.tools[0]) => backend.start({ kit, tool, input }) };
}

async function ended(backend, id) {
  let view = await backend.wait(id, 20);
  for (let waits = 1; waits < 6 && view.status === 'running'; waits += 1) view = await backend.wait(id, 20);
  return view;
}

async function withClient(options, callback) {
  const server = createMcpServer({ definitions: [definition, fakekit], kitPaths, ...options });
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  try {
    return await callback(client);
  } finally {
    await client.close();
    await server.close();
  }
}
const text = result => result.content.map(item => item.text).join('\n');

/** A hosted backend that keeps what it was started with and answers with `view`. */
const hostedWith = (view = {}) => ({
  where: 'hosted',
  place: 'on example.com',
  started: [],
  available: kits => kits.map(kit => ({ definition: kit, version: '9.9.9' })),
  async start({ kit, tool, input }) {
    this.started.push(input);
    return { id: 'job1', kit: kit.definition.kit, tool: tool.name, title: tool.title, status: 'done', exitCode: 0, elapsedSeconds: 1, files: [], ...view };
  },
  async wait() { return undefined; },
  async cancel() { return undefined; },
  async list() { return []; },
  setupReport: () => '',
  close() {},
});

test('the kit gets a list of files as a list in the order given, for one file too, and a file twice where it stands twice', async () => {
  await withFolder(async ({ baseDir, at }) => {
    assert.deepEqual(line(build(make, { photos: ['3.jpg', '1.jpg', '3.jpg'] }, baseDir)).photos, [at('3.jpg'), at('1.jpg'), at('3.jpg')]);
    const one = build(make, { photos: ['2.jpg'], title: 'Hi' }, baseDir);
    assert.deepEqual(line(one).photos, [at('2.jpg')]);
    assert.deepEqual(one.reads, [at('2.jpg')]);
    // Every file with its parameter and its place, and none of a list in inputs, which has one path a parameter.
    const two = build(make, { photos: ['3.jpg', '1.jpg'] }, baseDir);
    assert.deepEqual(two.given, [['photos', 1, at('3.jpg')], ['photos', 2, at('1.jpg')]]);
    assert.deepEqual(two.inputs, {});
  });
});

test('through a job the kit gets the files in their order, and the job\'s view has each with its place', { skip: notPosix }, async () => {
  await withFolder(async ({ baseDir, at }) => {
    const { backend, start } = backendIn(baseDir);
    const view = await ended(backend, (await start({ photos: ['2.jpg', '1.jpg', '2.jpg'] })).id);
    assert.equal(view.status, 'done', view.failure);
    assert.deepEqual(JSON.parse(readFileSync(path.join(view.folder, 'LIST.json'), 'utf8')).names, ['2.jpg', '1.jpg', '2.jpg']);
    assert.deepEqual(view.given, [['photos', 1, at('2.jpg')], ['photos', 2, at('1.jpg')], ['photos', 3, at('2.jpg')]]);
    assert.equal(view.inputs, undefined);
  });
});

test('a file of a list is refused as one a single path takes is, with its place in the words', { skip: notPosix }, async () => {
  await withFolder(async ({ root, baseDir, at }) => {
    const second = (item, more) => refusal(make, { photos: ['1.jpg', item] }, baseDir, more);
    assert.equal(second('nowhere.jpg'), `photos, item 2: there is nothing at ${at('nowhere.jpg')}`);
    assert.equal(second('https://example.com/2.jpg'), 'photos, item 2: the kit cannot read a link. Give a path on this machine. The photos, in the order of the slides.');
    assert.match(second('2.jpg '), /^photos, item 2: there is nothing at .*2\.jpg \. The value has white space or an invisible character at its start or end/);
    assert.match(second('x'.repeat(300)), /^photos, item 2: the path holds a name of 300 characters.*, so no file can be there\./);
    assert.match(second('a/'.repeat(2500)), /^photos, item 2: the path .*so no file can be there\./);
    // An empty item would name the folder the paths are read from.
    for (const empty of ['', null, undefined, []]) {
      assert.equal(second(empty), 'photos, item 2: it is empty. Give the path of a file, or leave the item out.', JSON.stringify(empty));
    }
    // What is no file on a disk: a pipe, which would hold the kit without an end.
    assert.equal(spawnSync('mkfifo', [at('pipe.jpg')]).status, 0);
    assert.match(second('pipe.jpg'), /^photos, item 2: .*pipe\.jpg/);
    // Outside the only folder a service's worker reads from, by its path and through a link.
    writeFileSync(path.join(root, 'out.jpg'), 'x');
    symlinkSync(path.join(root, 'out.jpg'), at('link.jpg'));
    for (const outside of ['../out.jpg', 'link.jpg']) assert.match(second(outside, { confine: true }), /^photos, item 2: .*outside/, outside);
    // Not a list at all, an empty one, and more than the kit takes, which is told before any file is looked at.
    assert.equal(refusal(make, { photos: '1.jpg' }, baseDir), 'photos is not a list: give it as a list of texts.');
    assert.equal(refusal(make, { photos: [] }, baseDir), 'photos is required: give it.');
    assert.equal(refusal(make, { photos: Array(16).fill('nowhere.jpg') }, baseDir), 'photos: listkit takes at most 15 items here, and was given 16.');
    // Past the 2 MiB makersmcp hands a kit as one value.
    assert.match(refusal(make, { photos: ['1.jpg', 'x'.repeat(2 * 1024 * 1024 + 1)] }, baseDir), /^photos, item 2\b.*2 MiB/);
  });
});

test('a list left out where it is not required, or empty, gives the kit nothing', async () => {
  await withFolder(async ({ baseDir }) => {
    for (const pictures of [undefined, null, '', []]) {
      const built = build(make, { photos: ['1.jpg'], pictures }, baseDir);
      assert.deepEqual(line(built).pictures, undefined, JSON.stringify(pictures));
      assert.deepEqual(built.given.map(([name]) => name), ['photos']);
    }
  });
});

test('what a file of a list names, holds in its folder or has beside it is read and held as a single file\'s is, with the item\'s place', { skip: notPosix }, async () => {
  await withFolder(async ({ root, baseDir, at }) => {
    for (const folder of ['a', 'b', 'kit']) mkdirSync(at(folder));
    writeFileSync(at('a/list.json'), JSON.stringify({ images: ['../1.jpg'] }));
    writeFileSync(at('b/list.json'), JSON.stringify({ images: ['../2.jpg'] }));
    writeFileSync(at('kit/brand.json'), '{}');
    const call = { photos: ['3.jpg'], pictures: ['a/list.json', 'b/list.json'], brands: ['kit'] };
    assert.deepEqual(new Set(build(make, call, baseDir).reads), new Set([
      at('3.jpg'), at('a/list.json'), at('b/list.json'), at('kit'), at('1.jpg'), at('2.jpg'), at('a/notes.json'), at('b/notes.json'), at('kit/brand.json'),
    ]));
    // One the second file names, or that stands beside it, outside the folder a worker reads from.
    writeFileSync(path.join(root, 'out.jpg'), 'x');
    writeFileSync(at('b/list.json'), JSON.stringify({ images: ['../../out.jpg'] }));
    assert.match(refusal(make, call, baseDir, { confine: true }), /^pictures, item 2: .*outside/);
    writeFileSync(at('b/list.json'), '{}');
    symlinkSync(path.join(root, 'out.jpg'), at('b/notes.json'));
    assert.match(refusal(make, call, baseDir, { confine: true }), /^pictures, item 2: .*outside/);
    mkdirSync(at('kit2'));
    symlinkSync(path.join(root, 'out.jpg'), at('kit2/brand.json'));
    assert.match(refusal(make, { photos: ['3.jpg'], brands: ['kit', 'kit2'] }, baseDir, { confine: true }), /^brands, item 2: .*outside/);
  });
});

test('a file of a list that the run would write over is refused, by whatever name it is given', { skip: notPosix }, async () => {
  await withFolder(async ({ baseDir, at }) => {
    mkdirSync(at('listkit-again'));
    writeFileSync(at('listkit-again/LIST.json'), '{}');
    linkSync(at('listkit-again/LIST.json'), at('same.json'));
    for (const file of ['listkit-again/LIST.json', 'same.json']) {
      assert.match(refusal(again, { photos: ['1.jpg', file] }, baseDir), /^photos, item 2: .* is the LIST\.json of .*listkit-again, where list_again saves, and a run there writes over that file\./, file);
    }
  });
});

test('a file of a list in a folder a running job writes waits for that job, there or not yet', { skip: notPosix }, async () => {
  await withFolder(async ({ baseDir, at }) => {
    writeFileSync(at('slow.jpg'), 'x');
    const { backend, start } = backendIn(baseDir);
    try {
      const running = await start({ photos: ['slow.jpg'], out_dir: 'first' });
      for (const file of ['first/1.jpg', 'first/there.jpg']) {
        if (file.includes('there')) {
          mkdirSync(at('first'), { recursive: true });
          writeFileSync(at(file), 'x');
        }
        await assert.rejects(start({ photos: ['1.jpg', file], out_dir: 'second' }), new RegExp(`${running.id} \\(list_make\\) is still writing to .*first.*Wait for it with wait_for_job`), file);
      }
    } finally {
      backend.close();
    }
  });
});

test('a call through the server is told the item of a list by its place: a line break, a link, an empty item, one of another type, and too many', async () => {
  await withFolder(async ({ baseDir }) => {
    await withClient({ outDir: baseDir }, async client => {
      const call = async args => {
        const result = await client.callTool({ name: 'list_make', arguments: args });
        assert.equal(result.isError, true, JSON.stringify(args).slice(0, 200));
        return text(result);
      };
      assert.match(await call({ photos: ['1.jpg', '2\n.jpg'] }), /photos, item 2: the path holds a line break or a control character \(U\+000A\).*give photos, item 2 without it/);
      assert.match(await call({ photos: ['1.jpg', 'https://example.com/2.jpg'] }), /photos, item 2: the kit cannot read a link/);
      assert.match(await call({ photos: ['1.jpg', ''] }), /at photos, item 2$/);
      assert.match(await call({ photos: ['1.jpg', '2.jpg', 3] }), /expected string, received number at photos, item 3$/);
      assert.match(await call({ photos: Array(16).fill('') }), /: photos: listkit takes at most 15 items here, and was given 16\.$/);
      assert.match(await call({ photos: '1.jpg' }), /expected array, received string at photos$/);
      assert.match(await call({ photos: ['1.jpg', 'x'.repeat(2 * 1024 * 1024 + 1)] }), /photos, item 2\b.*2 MiB/);
    });
  });
});

test('the listed schema of a list of files is an array of paths here, and of links or earlier files hosted, where an item is told by its place', async () => {
  await withFolder(async ({ baseDir }) => {
    const listed = async options => withClient(options, async client => (await client.listTools()).tools.find(tool => tool.name === 'list_make'));
    const local = await listed({ outDir: baseDir });
    const { description, ...schema } = local.inputSchema.properties.photos;
    assert.equal(description, 'The photos, in the order of the slides.');
    assert.deepEqual(schema, { type: 'array', items: { type: 'string', minLength: 1 }, minItems: 1, maxItems: 15 });
    const backend = hostedWith();
    const photos = (await listed({ backend })).inputSchema.properties.photos;
    assert.equal(photos.maxItems, 15);
    assert.equal(photos.minItems, 1);
    const pattern = new RegExp(photos.items.pattern);
    for (const taken of ['https://example.com/1.jpg', 'job:0b1c/slides/1.jpg']) assert(pattern.test(taken), taken);
    for (const not of ['/etc/passwd', '1.jpg', 'job:0b1c']) assert(!pattern.test(not), not);
    assert.match(photos.description, / Give each file as an https link to it, or as job:<job_id>\/<path> for one an earlier job saved, until the time its result gave\.$/);
    await withClient({ backend }, async client => {
      const call = args => client.callTool({ name: 'list_make', arguments: args });
      const good = ['https://example.com/1.jpg', 'job:0b1c/2.jpg', 'https://example.com/1.jpg'];
      await call({ photos: good });
      assert.deepEqual(backend.started.map(input => input.photos), [good]);
      assert.match(text(await call({ photos: [good[0], '/etc/passwd'] })), /an https link, or job:<job_id>\/<path> at photos, item 2$/);
      assert.match(text(await call({ photos: [good[0], ' https://example.com/2.jpg'] })), /an https link, or job:<job_id>\/<path> at photos, item 2\. The value has white space/);
      assert.equal(backend.started.length, 1);
    });
  });
});

test('a kit run needs another kit unless a list of files gives it one', async () => {
  await withFolder(async ({ baseDir, at }) => {
    mkdirSync(at('kit'));
    const alone = { installed: new Map([['listkit', installed.get('listkit')]]) };
    assert.equal(refusal(make, { photos: ['1.jpg'] }, baseDir, alone), 'list_make runs fakekit, which is not one of the kits here. Given brands, listkit runs no fakekit.');
    assert.deepEqual(line(build(make, { photos: ['1.jpg'], brands: ['kit'] }, baseDir, alone)).brands, [at('kit')]);
  });
});

test('a kit\'s refusal that names a file of a list is told as one, whichever file it is, and a service\'s view of another shape is read as none', () => {
  const tool = { ...make, refuses: ['could not read {photos}: it', '{photos:name} is no picture'] };
  const view = { status: 'failed', exitCode: 1, given: [['photos', 1, '/a/1.jpg'], ['photos', 2, '/a/{photos}.jpg']] };
  assert.equal(refused({ ...view, failure: 'listkit: could not read /a/{photos}.jpg: it is no picture' }, tool), true);
  assert.equal(refused({ ...view, failure: 'listkit: 1.jpg is no picture' }, tool), true);
  assert.equal(refused({ ...view, failure: 'listkit: could not read /a/3.jpg: it is no picture' }, tool), false);
  assert.equal(refused({ ...view, given: undefined, failure: 'listkit: could not read /a/1.jpg: it' }, tool), false);
  // A view from before given has its files by parameter alone.
  assert.equal(refused({ ...view, given: undefined, inputs: { photos: '/a/1.jpg' }, failure: 'could not read /a/1.jpg: it' }, tool), true);
  const shown = given => shownView({ id: 'x', kit: 'k', tool: 't', title: 't', status: 'done', exitCode: 0, elapsedSeconds: 1, given }).given;
  assert.deepEqual(shown([['photos', 1, '/a'], ['voice', null, '/b'], ['photos', 'x', '/c'], ['photos', 2], 'photos', null, [1, 2, '/d'], ['photos', 3, '']]), [['photos', 1, '/a'], ['voice', null, '/b']]);
  for (const other of ['x', {}, 3, [['photos']]]) assert.equal(shown(other), undefined, JSON.stringify(other));
});

test('a kit file with a list of files or a free folder is held to what they need as it loads', () => {
  assert.doesNotThrow(() => validateKitDefinition(structuredClone(definition)));
  const broken = change => {
    const copy = structuredClone(definition);
    change(copy.tools[0], copy);
    return () => validateKitDefinition(copy);
  };
  // Whether a file of an earlier job brings its folder is the author's to say wherever the kit reads others beside it.
  for (const [field, value] of [['reads', ['images']], ['beside', [{ name: 'notes.json' }]], ['inFolder', ['brand.json']]]) {
    const change = hostedFolder => broken((tool) => { Object.assign(tool.params.photos, { [field]: value }, hostedFolder === undefined ? {} : { hostedFolder }); });
    assert.throws(change(undefined), /list_make\.photos: a paths with reads, beside or inFolder says hostedFolder/, field);
    for (const said of [true, false]) assert.doesNotThrow(change(said), field);
  }
  const cases = [
    [tool => { delete tool.params.photos.mostItems; }, /list_make\.photos: a paths needs mostItems/],
    [tool => { delete tool.params.photos.flag; tool.stdin.photos = '{photos}'; }, /list_make\.photos: a paths needs a flag and has no place in stdin/],
    [tool => { tool.stdin.photo = '{photos}'; }, /list_make\.photos: a paths needs a flag and has no place in stdin/],
    [tool => { tool.params.photos.hostedFolder = 'yes'; }, /list_make\.photos: hostedFolder is true or false/],
    [tool => { tool.params.title.hostedFolder = true; }, /list_make\.title: hostedFolder is true or false, for a paths/],
    [tool => { tool.params.photos.most = 5; }, /list_make\.photos: only a text, a list or a repeat takes most/],
    [tool => { tool.out.name = 'listkit-{stem:photos}'; }, /list_make: out\.name uses \{stem:photos\}, and photos takes a list of files/],
    [tool => { tool.out.name = '{photos}'; }, /list_make: out\.name uses \{photos\}, and photos takes a list of files/],
    [tool => { tool.next = { done: ['Look at {input:photos}.'] }; }, /list_make\.next\.done: \{input:photos\} is one file's path, and photos takes a list of files/],
    [tool => { tool.refuses = ['could not lay {photos} on {pictures}']; }, /list_make\.refuses: .* names the files of two lists/],
    [tool => { delete tool.out.free; tool.destructive = true; tool.out.runsOf = 'photos'; }, /list_make: out\.runsOf names the parameter/],
    [tool => { tool.out.free = 'yes'; }, /list_make: out\.free is true, false or "own"/],
    [tool => { tool.out.readsBeside = 'yes'; }, /list_make: out\.readsBeside is true or false, for a tool whose folder the agent gives with out\.flag/],
    [tool => { tool.out.ownOnly = true; }, /list_make: out\.free is for a tool/],
    [tool => { tool.out.runFiles = ['LIST.json']; }, /list_make: out\.free is for a tool/],
    [tool => { tool.destructive = true; }, /list_make: out\.free true is for a kit that replaces nothing/],
    [tool => { tool.out.free = 'own'; }, /list_make: out\.free "own" is for a kit that replaces an earlier run of its own/],
    [tool => { tool.out.free = 'own'; tool.destructive = true; tool.out.ownOnly = true; }, /list_make: out\.free is for a tool/],
    [(tool, kit) => { delete kit.input; delete kit.paramsSince; for (const each of kit.tools) { each.args = [each.stdin.command]; delete each.stdin; } }, /list_make\.photos: a paths is for a kit whose input is params/],
  ];
  for (const [change, words] of cases) assert.throws(broken(change), words, `${words}`);
  // A kit that replaces an earlier run of its own where it is given that run's folder, and a check that keeps its files.
  assert.doesNotThrow(broken(tool => { tool.out.free = 'own'; tool.destructive = true; }));
  assert.doesNotThrow(broken(tool => { tool.out.readsBeside = true; }));
  assert.doesNotThrow(broken(tool => { tool.check = true; tool.report = 'LIST.json'; }));
  assert.doesNotThrow(broken(tool => { tool.out.free = 'own'; tool.destructive = true; tool.check = true; tool.report = 'LIST.json'; }));
});

test('without out_dir a run gets the first free name, and leaves files, links and folders that hold something as they are', { skip: notPosix }, async () => {
  await withFolder(async ({ baseDir, at }) => {
    const folder = (input = {}, more) => {
      const built = build(make, { photos: ['1.jpg'], ...input }, baseDir, more);
      assert.equal(line(built).out, built.folder);
      return [path.basename(built.folder), built.skipped];
    };
    assert.deepEqual(folder(), ['listkit', undefined]);
    // An empty folder, or one with only what a system leaves in it, is as good as none.
    mkdirSync(at('listkit'));
    assert.deepEqual(folder(), ['listkit', undefined]);
    writeFileSync(at('listkit/.DS_Store'), 'x');
    assert.deepEqual(folder(), ['listkit', undefined]);
    writeFileSync(at('listkit/note.txt'), 'x');
    const skipped = { folder: at('listkit') };
    assert.deepEqual(folder(), ['listkit-2', skipped]);
    writeFileSync(at('listkit-2'), 'a file');
    mkdirSync(at('empty'));
    symlinkSync(at('empty'), at('listkit-3'));
    symlinkSync(at('nowhere'), at('listkit-4'));
    assert.deepEqual(folder(), ['listkit-5', skipped]);
    assert.deepEqual(folder({}, { confine: true }), ['listkit-5', skipped]);
    // One a run is about to fill, with nothing there yet.
    assert.deepEqual(folder({}, { taken: each => each === at('listkit-5') }), ['listkit-6', skipped]);
    // A folder given stays as given.
    assert.deepEqual(folder({ out_dir: 'listkit' }), ['listkit', undefined]);
    assert.equal(readFileSync(at('listkit/note.txt'), 'utf8'), 'x');
    for (let number = 5; number < 100; number += 1) writeFileSync(at(`listkit-${number}`), '');
    assert.equal(refusal(make, { photos: ['1.jpg'] }, baseDir), `out_dir: listkit to listkit-99 are all taken in ${baseDir}: give out_dir a new or an empty folder.`);
  });
});

test('the bound of a folder\'s path is held for the longest of the free names, whichever a call would get', async () => {
  await withFolder(async ({ baseDir, at }) => {
    const bounded = most => ({ ...make, out: { ...make.out, most } });
    const longest = Buffer.byteLength(at('listkit-99'));
    assert.doesNotThrow(() => build(bounded(longest), { photos: ['1.jpg'] }, baseDir));
    assert.equal(refusal(bounded(longest - 1), { photos: ['1.jpg'] }, baseDir),
      `out_dir: listkit takes at most ${longest - 1} bytes in the path of the folder it saves in, and the folder list_make saves in here has up to ${longest} as a whole path: give out_dir a folder with a shorter path.`);
  });
});

test('two calls at once get a folder each, two identical ones one job, and a refused call frees its name', { skip: notPosix }, async () => {
  await withFolder(async ({ baseDir, at }) => {
    for (const name of ['slow.jpg', 'slow2.jpg']) writeFileSync(at(name), 'x');
    const { backend, start } = backendIn(baseDir);
    try {
      const [one, two] = await Promise.all([start({ photos: ['slow.jpg'] }), start({ photos: ['slow2.jpg'] })]);
      assert.deepEqual([one.folder, two.folder].map(folder => path.basename(folder)).sort(), ['listkit', 'listkit-2']);
      const second = [one, two].find(view => view.folder === at('listkit-2'));
      assert.deepEqual(second.skipped, { folder: at('listkit'), busy: true });
      // An identical call while its job runs is told to wait for that one, and starts none, though it would get another folder.
      const words = new RegExp(`^${one.id} \\(list_make\\) is still writing to .*${path.basename(one.folder)}\\. That is the job an identical call started \\d+ s ago: wait for it with wait_for_job \\(job_id ${one.id}\\), and do not call list_make again for it\\.$`);
      await assert.rejects(start({ photos: ['slow.jpg'] }), error => words.test(error.message) && error.jobId === one.id || assert.fail(error.stack));
      // In another order, or with a title, it is another call.
      const other = await start({ photos: ['slow.jpg'], title: 'Another' });
      assert.equal(path.basename(other.folder), 'listkit-3');
      assert.equal(backend.jobs.list().length, 3);
      // Two identical calls at once: whichever starts its job first, the other is told of it.
      const both = await Promise.allSettled([start({ photos: ['slow.jpg', 'slow2.jpg'] }), start({ photos: ['slow.jpg', 'slow2.jpg'] })]);
      assert.deepEqual(both.map(each => each.status).sort(), ['fulfilled', 'rejected']);
      assert.match(both.find(each => each.status === 'rejected').reason.message, /That is the job an identical call started \d+ s ago/);
      assert.equal(backend.jobs.list().length, 4);
      writeFileSync(at('slow.go'), '');
      for (const job of backend.jobs.list()) assert.equal((await ended(backend, job.id)).status, 'done');
      // Once it has ended, the same call is a new run in the next folder.
      const later = await ended(backend, (await start({ photos: ['slow.jpg'] })).id);
      assert.equal(path.basename(later.folder), 'listkit-5');
      assert.deepEqual(later.skipped, { folder: at('listkit') });
    } finally {
      backend.close();
    }
  });
});

test('a call whose free names all lie in a running job\'s folder is told of that job, not that the names are taken', { skip: notPosix }, async () => {
  await withFolder(async ({ baseDir, at }) => {
    writeFileSync(at('slow.jpg'), 'x');
    const { backend, start } = backendIn(baseDir);
    try {
      const running = await start({ photos: ['slow.jpg'], out_dir: '.' }, again);
      await assert.rejects(start({ photos: ['https://example.com/1.jpg'] }), /photos, item 1: the kit cannot read a link/);
      const elsewhere = path.join(path.dirname(baseDir), 'other.jpg');
      writeFileSync(elsewhere, 'x');
      await assert.rejects(start({ photos: [elsewhere] }), new RegExp(`^NotStartedError: ${running.id} \\(list_again\\) is still writing to .*, which holds .*listkit\\. Wait for it`));
    } finally {
      backend.close();
    }
  });
});

test('a call refused after its folder was chosen frees the name for the next one', { skip: notPosix }, async () => {
  await withFolder(async ({ baseDir }) => {
    // A setting of the kit it runs that names no program stops the call after its folder is held.
    const { backend, start } = backendIn(baseDir, { env: { ...process.env, CHROME_PATH: baseDir } }, { ...fakekit, needs: ['chrome'] });
    try {
      const [first, second] = await Promise.allSettled([start({ photos: ['1.jpg'] }), start({ photos: ['2.jpg'] })]);
      for (const each of [first, second]) assert.match(each.reason?.message ?? 'started', /CHROME_PATH/);
      assert.equal(backend.starting.size, 0);
      // Given a list of brands the kit runs no fakekit, so its Chrome counts for nothing.
      mkdirSync(path.join(baseDir, 'kit'));
      const view = await ended(backend, (await start({ photos: ['1.jpg'], brands: ['kit'] })).id);
      assert.equal(path.basename(view.folder), 'listkit');
      assert.equal(view.skipped, undefined);
    } finally {
      backend.close();
    }
  });
});

test('a result in the next free name says under its folder what was there already, and only then', { skip: notPosix }, async () => {
  await withFolder(async ({ baseDir, at }) => {
    await withClient({ outDir: baseDir }, async client => {
      const run = async args => text(await client.callTool({ name: 'list_make', arguments: args }));
      const first = await run({ photos: ['1.jpg'] });
      assert(first.includes(`Folder: ${at('listkit')}\n\n- LIST.json`), first);
      const before = readFileSync(at('listkit/LIST.json'), 'utf8');
      // The same call again, once the first is answered, is a new run.
      const second = await run({ photos: ['1.jpg'] });
      assert(second.includes(`Folder: ${at('listkit-2')}\n\nlistkit was there already and stays as it is, so this run has a folder of its own.\n\n- LIST.json`), second);
      assert.equal(readFileSync(at('listkit/LIST.json'), 'utf8'), before);
      // A folder given that holds files is the kit's to refuse.
      const given = await run({ photos: ['1.jpg'], out_dir: 'listkit' });
      assert.match(given, /holds files already/);
      assert.deepEqual(readdirSync(baseDir).filter(name => name.startsWith('listkit')).sort(), ['listkit', 'listkit-2']);
      assert(!existsSync(at('listkit-3')));
    });
  });
});

test('a tool with a free folder says so in out_dir, is not destructive, and hosted has neither', async () => {
  await withFolder(async ({ baseDir }) => {
    const listed = options => withClient(options, async client => (await client.listTools()).tools);
    const tools = await listed({ outDir: baseDir });
    const tool = name => tools.find(each => each.name === name);
    assert.equal(tool('list_make').inputSchema.properties.out_dir.description,
      `Folder to save into, absolute or relative to ${baseDir}. Default: listkit, or listkit-2 and on where that is there. A folder given must be new or empty.`);
    assert.equal(tool('list_make').annotations.destructiveHint, false);
    assert.equal(tool('list_make').annotations.readOnlyHint, false);
    assert.match(tool('list_again').inputSchema.properties.out_dir.description, /A run replaces the files an earlier run of this kit left there/);
    assert.equal(tool('list_again').annotations.destructiveHint, true);
    const backend = hostedWith({ folder: 'List make', skipped: { folder: '/srv/listkit' } });
    const hosted = await listed({ backend });
    assert.equal(hosted.find(each => each.name === 'list_make').inputSchema.properties.out_dir, undefined);
    const result = await withClient({ backend }, client => client.callTool({ name: 'list_make', arguments: { photos: ['https://example.com/1.jpg'] } }));
    assert.doesNotMatch(text(result), /was there already/);
  });
});

test('a tool that replaces an earlier run of its own takes the next free name all the same, and says in out_dir which folder it takes', { skip: notPosix }, async () => {
  const own = structuredClone(definition);
  own.tools[0].out.free = 'own';
  own.tools[0].destructive = true;
  await withFolder(async ({ baseDir, at }) => {
    const folder = input => {
      const built = build(own.tools[0], { photos: ['1.jpg'], ...input }, baseDir);
      return [built.folder, built.skipped];
    };
    assert.deepEqual(folder(), [at('listkit'), undefined]);
    // Without out_dir nothing is replaced, whatever the folder holds: that run is an earlier one of the tool's own here.
    mkdirSync(at('listkit'));
    writeFileSync(at('listkit/LIST.json'), '{}');
    assert.deepEqual(folder(), [at('listkit-2'), { folder: at('listkit') }]);
    // A folder given is the kit's to take or to refuse.
    assert.deepEqual(folder({ out_dir: 'listkit' }), [at('listkit'), undefined]);
    const tools = await withClient({ outDir: baseDir, definitions: [own, fakekit] }, async client => (await client.listTools()).tools);
    const tool = tools.find(each => each.name === 'list_make');
    assert.equal(tool.inputSchema.properties.out_dir.description,
      `Folder to save into, absolute or relative to ${baseDir}. Default: listkit, or listkit-2 and on where that is there. A folder given must be new, empty or an earlier run of this tool, which the new one replaces once it has ended well.`);
    assert.equal(tool.annotations.destructiveHint, true);
  });
});

test('a check with a folder of its own for each run that fails keeps its files and names the one it left alone', { skip: notPosix }, async () => {
  const checked = structuredClone(definition);
  Object.assign(checked.tools[0], { check: true, report: 'LIST.json' });
  await withFolder(async ({ baseDir, at }) => {
    writeFileSync(at('flawed.jpg'), 'x');
    await withClient({ outDir: baseDir, definitions: [checked, fakekit] }, async client => {
      const run = async args => text(await client.callTool({ name: 'list_make', arguments: args }));
      assert.match(await run({ photos: ['1.jpg'] }), /passed/);
      const failed = await run({ photos: ['flawed.jpg'] });
      assert.match(failed, /failed the check|check failed/i);
      assert(failed.includes(`Folder: ${at('listkit-2')}\n\nlistkit was there already and stays as it is, so this run has a folder of its own.`), failed);
      assert(existsSync(at('listkit-2/LIST.json')));
    });
  });
});

test('docs/kits.md, the README and jobs-and-files say what a list of files and a free folder do, with the numbers and words the code has', () => {
  const read = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
  const kits = read('docs/kits.md');
  assert.ok(kits.includes('"photos, item 7: the kit cannot read a link. Give a path on this machine."'));
  assert.ok(kits.includes(`"<name> was there already and stays as it is, so this run has a folder of its own."`));
  assert.ok(kits.includes(`the first of \`name\`, \`name-2\` and on to \`name-${MOST_FREE}\``));
  assert.ok(read('README.md').includes(`the next free name, with \`-2\` to \`-${MOST_FREE}\` at its end`));
  assert.ok(read('playbooks/jobs-and-files.md').includes('A refusal names a file of a list by its place, counted from 1, like "item 7".'));
});

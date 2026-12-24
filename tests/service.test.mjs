// LocalBackend the way a service runs it: each kit started through a launcher, as one that
// runs kits as another user does, and what a kit left in its folder read without trusting
// it. Another user's processes are stood in for by refusing every signal this process
// sends, the way the system refuses them (EPERM).
import assert from 'node:assert/strict';
import { ChildProcess, spawn, spawnSync } from 'node:child_process';
import fs, { existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test, { mock } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { JobManager, LocalBackend, createMcpServer, isAvailable, judgesRunning, listFiles, readDocs, resultFacts } from '../dist/server.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixtures = path.join(here, 'fixtures');
const fakekitDir = path.join(fixtures, 'fakekit');
const fakeScript = path.join(fakekitDir, 'fake.js');
const supervisor = path.join(here, '..', 'dist', 'supervise.js');
const definitions = ['fakekit.json', 'otherkit.json']
  .map(file => JSON.parse(readFileSync(path.join(fixtures, file), 'utf8')));
const kitPaths = { fakekit: fakekitDir, otherkit: fakekitDir };
const notPosix = process.platform === 'win32' && 'the launcher here is a shell script, and the docs use links and a fifo';

const text = result => result.content.map(item => item.text).join('\n');
const alive = pid => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code !== 'ESRCH';
  }
};
// Waits for what a process does: a launcher's run, or a kit's start or end. Here the fake kit started in about 0.3 s and was
// gone about 10 ms after its stop (2026-12-11), so the 30 s bound holds on a machine many times slower, and a test that waits
// that long has failed.
async function until(check, ms = 30_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return true;
    await sleep(50);
  }
  return check();
}
// A process a test here runs with spawnSync or watches, as one that would read a fifo or /proc/self/pagemap, is ended after 10 s
// or 30 s only so that a hang fails the test instead of holding the run; no test here asserts a time, and each such test took
// at most about 0.6 s whole here (2026-12-11), so those bounds hold on a machine many times slower.
const groupOf = pid => Number(spawnSync('ps', ['-o', 'pgid=', '-p', String(pid)], { encoding: 'utf8' }).stdout.trim());
const sh = value => `'${value.replace(/'/g, "'\\''")}'`;

/**
 * A launcher the way sudo and a wrapper make one: called as <launcher> run <kit script>
 * [arguments], it writes down its process id, its folder, what it was given and two
 * variables, and execs makersmcp's supervisor with the rest in place of itself. With
 * `supervises` false it becomes a process that never reads its stdin instead, like a
 * supervisor a kit stopped.
 */
function writeLauncher(dir, { supervises = true } = {}) {
  const file = path.join(dir, 'launch');
  const log = path.join(dir, 'launched');
  writeFileSync(file, [
    '#!/bin/sh',
    `{ echo "$$"; pwd -P; echo "\${ONLY_FOR_THE_KIT:-}"; echo "\${SECRET_OF_THE_SERVICE:-}"; printf '%s\\n' "$@"; } > ${sh(log)}`,
    '[ "$1" = run ] || { echo "launch: run <kit script> [arguments]" >&2; exit 2; }',
    'shift',
    supervises
      ? `exec ${sh(process.execPath)} ${sh(supervisor)} "$@"`
      : `exec ${sh(process.execPath)} -e 'setInterval(() => {}, 1000)'`,
  ].join('\n') + '\n', { mode: 0o755 });
  const launched = () => {
    const [pid, cwd, only, secret, ...words] = readFileSync(log, 'utf8').replace(/\n$/, '').split('\n');
    return { pid: Number(pid), cwd, only, secret, words };
  };
  return { launcher: [file, 'run'], log, launched };
}

/** A folder for one test, with a job's folder in it, cleaned up after. */
async function withFolder(callback) {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'makersmcp-service-')));
  const baseDir = path.join(root, 'job');
  mkdirSync(baseDir);
  try {
    await callback({ root, baseDir });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/** Starts a fakekit tool on a LocalBackend made with `options`. */
function backendWith(options) {
  const backend = new LocalBackend({ kitPaths, ...options });
  const kits = backend.available(definitions).filter(isAvailable);
  const start = (name, input) => {
    const kit = kits.find(entry => entry.definition.tools.some(tool => tool.name === name));
    return backend.start({ kit, tool: kit.definition.tools.find(tool => tool.name === name), input });
  };
  return { backend, start };
}

/** Runs `callback` while no signal this process sends reaches another process, as when the kits are another user's. */
async function asAnotherUser(callback) {
  const { kill } = process;
  const childKill = ChildProcess.prototype.kill;
  const refused = () => Object.assign(new Error('kill EPERM'), { code: 'EPERM', errno: -1, syscall: 'kill' });
  process.kill = (pid, signal) => {
    if (signal === 0) return kill.call(process, pid, 0);
    throw refused();
  };
  // ChildProcess.kill reports a refused signal as an error event, not by throwing.
  ChildProcess.prototype.kill = function (signal) {
    if (signal === 0) return childKill.call(this, 0);
    this.emit('error', refused());
    return false;
  };
  try {
    return await callback();
  } finally {
    process.kill = kill;
    ChildProcess.prototype.kill = childKill;
  }
}

/** Stops what a test left running, once signals reach it again. */
function stop(pids) {
  for (const pid of pids) {
    if (!pid || !alive(pid)) continue;
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // Gone.
      }
    }
  }
}

test('a launcher starts each kit\'s supervisor in place of node, with the kit\'s script and arguments after its own words, in baseDir', { skip: notPosix }, async () => {
  await withFolder(async ({ root, baseDir }) => {
    const { launcher, launched } = writeLauncher(root);
    process.env.SECRET_OF_THE_SERVICE = 'only the service';
    try {
      const { backend, start } = backendWith({ baseDir, launcher, confine: true, env: { PATH: process.env.PATH, ONLY_FOR_THE_KIT: 'yes' } });
      const started = await start('fake_make', { url: 'https://example.com' });
      // Waited for to its end, the wait called again while the job runs, so no time decides the test; a quick job of the fake
      // kit ended here in about 0.3 s (2026-12-11), and one still running after six waits of 20 s has hung.
      let view = await backend.wait(started.id, 20);
      for (let waits = 1; waits < 6 && view.status === 'running'; waits++) view = await backend.wait(started.id, 20);
      assert.equal(view.status, 'done', view.failure);
      const folder = path.join(baseDir, 'fakekit-example.com');
      const call = launched();
      assert.deepEqual(call.words, ['run', fakeScript, 'https://example.com', '--out', folder, '--with', fakeScript]);
      assert.equal(call.cwd, baseDir);
      // The launcher gets the environment the backend was given, and what it passes on is its own affair.
      assert.equal(call.only, 'yes');
      assert.equal(call.secret, '');
      // It became the supervisor: the job's process is the launcher's.
      assert.equal(backend.jobs.get(started.id).pid, call.pid);
      // A job of its own folder, under confine, still returns its docs and files.
      assert.deepEqual(view.files.map(file => file.path), ['REPORT.md', path.join('parts', 'data.json')]);
      assert.deepEqual(view.docs.map(doc => doc.name), ['REPORT.md']);
      assert.match(view.docs[0].text, /Made from https:\/\/example\.com/);
    } finally {
      delete process.env.SECRET_OF_THE_SERVICE;
    }
  });
});

// An embedder's launcher named by a bare name is started by its whole path in an absolute folder of PATH, as the kits' resolver
// finds it (src/started.ts), never one of that name in the folder the job starts in, which . and an empty entry of PATH stand for;
// and a launcher named by a path from no folder in particular starts nothing, in makersmcp's words. A LocalBackend's job has a PATH of
// absolute folders alone (wholePath), and one a service starts itself through JobManager the PATH the service gives, so there only the
// whole path keeps the system from the folder the job starts in.
test('a launcher named by a bare name is started from an absolute folder of PATH, never from the folder the job starts in', { skip: notPosix }, async () => {
  await withFolder(async ({ root, baseDir }) => {
    const real = path.join(root, 'real');
    mkdirSync(real);
    const { launched, log } = writeLauncher(real);
    const planted = path.join(root, 'planted-ran');
    writeFileSync(path.join(baseDir, 'launch'), `#!/bin/sh\necho planted > ${sh(planted)}\nexit 1\n`, { mode: 0o755 });
    for (const PATH of [`.:${real}:${process.env.PATH}`, `:${real}:${process.env.PATH}`, `${real}:${process.env.PATH}`]) {
      rmSync(log, { force: true });
      const { backend, start } = backendWith({ baseDir, launcher: ['launch', 'run'], env: { PATH } });
      const started = await start('fake_make', { url: 'https://example.com' });
      let view = await backend.wait(started.id, 20);
      for (let waits = 1; waits < 6 && view.status === 'running'; waits++) view = await backend.wait(started.id, 20);
      assert.equal(view.status, 'done', `${PATH}: ${view.failure}`);
      assert.equal(launched().cwd, baseDir, PATH);
      assert.equal(existsSync(planted), false, `${PATH}: the launcher in the job's folder ran`);
      await backend.close();
    }
    for (const PATH of [`.:${real}:${process.env.PATH}`, `:${real}:${process.env.PATH}`]) {
      rmSync(log, { force: true });
      const jobs = new JobManager();
      const job = jobs.start({ kit: 'fakekit', tool: 'fake_make', title: 'Fake make', script: fakeScript, args: ['https://example.com'], cwd: baseDir, launcher: ['launch', 'run'], env: { PATH } });
      for (let waits = 0; waits < 6 && job.status === 'running'; waits++) await job.wait(20_000);
      assert.equal(existsSync(planted), false, `${PATH}: the launcher in the folder of a job of JobManager's ran`);
      assert.equal(job.status, 'done', `${PATH}: ${job.stderr}`);
      assert.equal(launched().cwd, baseDir, PATH);
    }
    // The job's own PATH, as the launcher and the kit get it, holds no ., empty or relative entry (wholePath).
    const told = path.join(root, 'path-told');
    writeFileSync(path.join(real, 'pathlog'), `#!/bin/sh\nprintf '%s' "$PATH" > ${sh(told)}\nshift\nexec ${sh(process.execPath)} ${sh(supervisor)} "$@"\n`, { mode: 0o755 });
    {
      const { backend, start } = backendWith({ baseDir, launcher: ['pathlog', 'run'], env: { PATH: `.:${real}::rel:${process.env.PATH}:` } });
      const started = await start('fake_make', { url: 'https://example.com' });
      let view = await backend.wait(started.id, 20);
      for (let waits = 1; waits < 6 && view.status === 'running'; waits++) view = await backend.wait(started.id, 20);
      assert.equal(view.status, 'done', view.failure);
      const entries = readFileSync(told, 'utf8').split(':');
      assert.ok(entries.length > 1 && entries.every(entry => entry !== '' && path.isAbsolute(entry)), entries.join(':'));
      assert.equal(entries[0], real);
      await backend.close();
    }
    const { backend, start } = backendWith({ baseDir, launcher: ['./launch', 'run'], env: { PATH: process.env.PATH } });
    const started = await start('fake_make', { url: 'https://example.com' });
    let view = await backend.wait(started.id, 20);
    for (let waits = 1; waits < 6 && view.status === 'running'; waits++) view = await backend.wait(started.id, 20);
    assert.equal(view.status, 'failed');
    assert.match(view.failure, /The launcher \.\/launch is a path from no folder in particular, which would be read from the folder the job starts in: give its whole path, or its name on PATH\./);
    assert.equal(existsSync(planted), false);
    await backend.close();
  });
});

// A kit starts in the folder it saves in, so a temp folder given from no folder in particular, as TMPDIR=./tmp, is made whole from the
// folder makersmcp runs in before a job gets it (kitEnvironment), and one that is whole stays as it is.
test('a temp folder given from no folder in particular reaches a job as a whole path from the folder makersmcp runs in', { skip: notPosix }, async () => {
  await withFolder(async ({ root, baseDir }) => {
    const told = path.join(root, 'temp-told');
    const launch = path.join(root, 'templog');
    writeFileSync(launch, `#!/bin/sh\nprintf '%s\\n' "$TMPDIR" "$TMP" "$TEMP" > ${sh(told)}\nshift\nexec ${sh(process.execPath)} ${sh(supervisor)} "$@"\n`, { mode: 0o755 });
    const { backend, start } = backendWith({ baseDir, launcher: [launch, 'run'], env: { PATH: process.env.PATH, TMPDIR: './tmp', TMP: 'other', TEMP: '/var/tmp/' } });
    const started = await start('fake_make', { url: 'https://example.com' });
    let view = await backend.wait(started.id, 20);
    for (let waits = 1; waits < 6 && view.status === 'running'; waits++) view = await backend.wait(started.id, 20);
    assert.equal(view.status, 'done', view.failure);
    assert.notEqual(process.cwd(), baseDir);
    assert.deepEqual(readFileSync(told, 'utf8').trimEnd().split('\n'), [path.join(process.cwd(), 'tmp'), path.join(process.cwd(), 'other'), '/var/tmp/']);
    await backend.close();
  });
});

test('a launcher job\'s cancel closes its supervisor\'s stdin, which stops the kit and what it started, where no signal reaches them', { skip: notPosix }, async () => {
  await withFolder(async ({ root, baseDir }) => {
    const { launcher, launched } = writeLauncher(root);
    const { backend, start } = backendWith({ baseDir, launcher });
    const started = await start('fake_make', { url: 'https://tree.example.com' });
    const job = backend.jobs.get(started.id);
    const file = path.join(baseDir, 'fakekit-tree.example.com', 'pids.json');
    let pids = {};
    try {
      assert.ok(await until(() => existsSync(file)), 'the kit started its browser');
      pids = JSON.parse(readFileSync(file, 'utf8'));
      // The kit and its browser are in the supervisor's process group, the one a sweep keeps.
      assert.equal(job.pid, launched().pid);
      assert.equal(groupOf(pids.kit), job.pid);
      assert.equal(groupOf(pids.browser), job.pid);
      const canceled = await asAnotherUser(() => backend.cancel(started.id));
      assert.equal(canceled.status, 'canceled');
      // The launcher's clean-up may still be ending the kit, so nobody has looked at what it saved.
      assert.equal(canceled.files, undefined);
      assert.ok(await until(() => !alive(pids.kit) && !alive(pids.browser)), 'the kit and its browser are gone');
    } finally {
      stop([job?.pid, pids.kit, pids.browser]);
    }
  });
});

test('closing a launcher\'s backend closes every running supervisor\'s stdin', { skip: notPosix }, async () => {
  await withFolder(async ({ root, baseDir }) => {
    const { launcher } = writeLauncher(root);
    const { backend, start } = backendWith({ baseDir, launcher });
    const jobs = [];
    const pids = [];
    try {
      for (const url of ['https://tree.example.com', 'https://tree-two.example.com']) {
        const started = await start('fake_make', { url });
        jobs.push(backend.jobs.get(started.id));
        const file = path.join(baseDir, `fakekit-${new URL(url).hostname}`, 'pids.json');
        assert.ok(await until(() => existsSync(file)), url);
        pids.push(...Object.values(JSON.parse(readFileSync(file, 'utf8'))));
      }
      await asAnotherUser(async () => {
        backend.close();
        await Promise.all(jobs.map(job => job.finished));
      });
      assert.deepEqual(jobs.map(job => job.status), ['canceled', 'canceled']);
      assert.ok(await until(() => pids.every(pid => !alive(pid))), 'every kit and browser is gone');
    } finally {
      stop([...jobs.map(job => job.pid), ...pids]);
    }
  });
});

test('a launcher job that does not stop is given up on after killAfterMs, and left to the launcher to stop', { skip: notPosix }, async () => {
  await withFolder(async ({ root, baseDir }) => {
    const { launcher, log } = writeLauncher(root, { supervises: false });
    const { backend, start } = backendWith({ baseDir, launcher });
    const started = await start('fake_make', { url: 'https://example.com' });
    const job = backend.jobs.get(started.id);
    try {
      assert.ok(await until(() => existsSync(log)), 'the launcher ran');
      // The cancel's timer runs on node:test's mock timers: the job ends as canceled once 300 ms have passed on that clock and
      // not before, while what the launcher started still runs, so the cancel did not wait for the kit, and no time is waited.
      // The cancel is asked as another user, whose signals fail; a launcher's cancel sends none, and the test's own clean-up
      // signals as itself again, so a cancel that never ends fails the test instead of holding it.
      mock.timers.enable({ apis: ['setTimeout'] });
      try {
        let settled = false;
        let asked;
        await asAnotherUser(async () => {
          asked = job.cancel(300);
        });
        const canceled = asked.then(() => {
          settled = true;
        });
        mock.timers.tick(299);
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(settled, false, 'the cancel ended the job before its 300 ms');
        mock.timers.tick(1);
        for (let turns = 0; turns < 10 && !settled; turns++) await new Promise(resolve => setImmediate(resolve));
        assert.equal(settled, true, 'the cancel did not end the job at its 300 ms');
        await canceled;
      } finally {
        mock.timers.reset();
      }
      assert.equal(job.status, 'canceled');
      assert.match(job.stderr, /The kit had not stopped 0\.3 s after the cancel, so stopping it is left to its launcher\./);
      assert.ok(alive(job.pid), 'what the launcher started still runs, for its own clean-up');
    } finally {
      stop([job?.pid]);
    }
  });
});

test('a launcher that is not a command is refused before any kit runs', () => {
  for (const launcher of [[], [''], ['sudo', ''], 'sudo -n', [42], [null]]) {
    assert.throws(() => new LocalBackend({ baseDir: os.tmpdir(), launcher }), TypeError, JSON.stringify(launcher));
  }
  assert.doesNotThrow(() => new LocalBackend({ baseDir: os.tmpdir(), launcher: ['sudo', '-n', '-u', 'kits', '--', '/usr/local/lib/run-kit', 'run'] }));
});

test('a kit\'s doc is read only as a regular file with one name: a link, a hard link or a fifo is left out, and a fifo holds nothing up', { skip: notPosix }, async () => {
  await withFolder(async ({ root, baseDir }) => {
    const secret = path.join(root, 'secret.env');
    writeFileSync(secret, 'DB_PASSWORD=only-the-service\n');
    const folder = path.join(baseDir, 'out');
    mkdirSync(folder);
    writeFileSync(path.join(folder, 'REPORT.md'), '# Report\n');
    symlinkSync(secret, path.join(folder, 'LINKED.md'));
    linkSync(secret, path.join(folder, 'HARD.md'));
    assert.equal(spawnSync('mkfifo', [path.join(folder, 'FIFO.md')]).status, 0, 'mkfifo');
    const names = ['REPORT.md', 'LINKED.md', 'HARD.md', 'FIFO.md', 'MISSING.md'];
    // In a process of its own, so a doc that holds it cannot hold the tests.
    const script = `import { readDocs } from ${JSON.stringify(pathToFileURL(path.join(here, '..', 'dist', 'server.js')).href)};\n`
      + `process.stdout.write(JSON.stringify(readDocs(${JSON.stringify(folder)}, ${JSON.stringify(names)})));`;
    const run = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', timeout: 10_000 });
    assert.equal(run.status, 0, run.error ? `readDocs did not return: ${run.error.message}` : run.stderr);
    assert.deepEqual(JSON.parse(run.stdout), [{ name: 'REPORT.md', text: '# Report\n' }]);
  });
});

// A fifo no one writes to would hold a kit that reads it for good, so one given as a file, named in a film.json or as the brand.json
// of the brand folder given is refused before anything starts. makersmcp only looks at a fifo, there and as the brand.json of the
// brand/ a kit makes again, which is not one a kit made, and never opens it. buildCommand runs in a process of its own, which this test
// kills after 30 s, and which tells every path it opened.
test('a fifo given as a file, named in a film.json or as the brand.json of the brand folder given is refused before anything starts, and is never opened', { skip: process.platform === 'win32' && 'Windows makes no fifo' }, async () => {
  const { NOT_ON_DISK } = await import('../dist/args.js');
  await withFolder(async ({ baseDir }) => {
    const film = path.join(baseDir, 'film.json');
    const marker = path.join(baseDir, 'kit', 'brand.json');
    const made = path.join(baseDir, 'out', 'brand', 'brand.json');
    mkdirSync(path.join(baseDir, 'kit'));
    mkdirSync(path.join(baseDir, 'out', 'brand'), { recursive: true });
    for (const fifo of [film, marker, made]) assert.equal(spawnSync('mkfifo', [fifo]).status, 0, 'mkfifo');
    writeFileSync(path.join(baseDir, 'named.json'), JSON.stringify({ clips: [{ image: 'film.json' }] }));
    const render = {
      name: 'fake_render', title: 'Fake render', description: 'Renders a file where it is.', args: ['render', '{file}'], out: { name: '{dir:file}' },
      params: { file: { type: 'path', required: true, reads: ['brand', 'clips.image'], description: 'A film.json.' } },
    };
    const script = 'import fs from \'node:fs\';\nimport { syncBuiltinESMExports } from \'node:module\';\n'
      + 'const opened = [];\nconst { openSync } = fs;\n'
      + 'fs.openSync = (file, ...rest) => { opened.push(String(file)); return openSync(file, ...rest); };\nsyncBuiltinESMExports();\n'
      + `const { buildCommand, loadKitDefinitions } = await import(${JSON.stringify(pathToFileURL(path.join(here, '..', 'dist', 'server.js')).href)});\n`
      + 'const film = loadKitDefinitions().flatMap(kit => kit.tools).find(entry => entry.name === \'make_launch_film\');\n'
      + `const said = (tool, input) => { try { return { args: buildCommand(tool, input, { baseDir: ${JSON.stringify(baseDir)}, installed: new Map() }).args }; } catch (error) { return { refused: error.message }; } };\n`
      + `const answers = [said(${JSON.stringify(render)}, { file: 'film.json' }), said(${JSON.stringify(render)}, { file: 'named.json' }), said(film, { url: 'https://acme.com', brand: 'kit', out_dir: 'x' }), said(film, { url: 'https://apps.apple.com/app/id12345', out_dir: 'out' })];\n`
      + `process.stdout.write(JSON.stringify({ answers, opened: opened.filter(file => ${JSON.stringify([film, marker, made])}.includes(file)) }));`;
    const run = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', timeout: 30_000, killSignal: 'SIGKILL' });
    assert.equal(run.status, 0, run.error ? `buildCommand did not return: ${run.error.message}` : run.stderr);
    const { answers, opened } = JSON.parse(run.stdout);
    assert.deepEqual(answers.slice(0, 3), [
      { refused: `file: ${film} ${NOT_ON_DISK}` },
      { refused: `file: ${film} ${NOT_ON_DISK}` },
      { refused: `brand: ${marker} ${NOT_ON_DISK}` },
    ]);
    assert.equal(answers[3].refused, `make_launch_film replaces the brand folder in ${path.join(baseDir, 'out')} with its own for an App Store page, deleting what is there, and ${made} is not one a kit made. Give another out_dir, or move those files first.`);
    assert.deepEqual(opened, []);
  });
});

// A fifo where a parameter's beside names a file the kit reads next to a file given or named, as reframekit reads the steps.json
// and the .timeline.json beside a video, would hold the kit for good, so it is refused before anything starts, and makersmcp only
// looks at it, and so is one a folder up that an entry's folder leads to; where the kit reads such a file only as a regular file
// and passes over anything else, as launch-film 0.3.5 reads a film's timeline and the cues.json beside a film's music
// (regularOnly), the call starts, and makersmcp does not even look at it. buildCommand runs in a process of its own, which this
// test kills after 30 s, and which tells every path it opened.
test('a fifo a parameter\'s beside names next to a file given or named is refused before anything starts, unless the kit reads it only as a regular file, and is never opened', { skip: process.platform === 'win32' && 'Windows makes no fifo' }, async () => {
  const { NOT_ON_DISK } = await import('../dist/args.js');
  await withFolder(async ({ baseDir }) => {
    for (const folder of ['steps', 'timeline', 'music/track', 'above/of']) mkdirSync(path.join(baseDir, folder), { recursive: true });
    for (const file of ['steps/v.mp4', 'timeline/v.mp4', 'music/track/song.wav', 'above/of/v.mp4']) writeFileSync(path.join(baseDir, file), 'not a video');
    writeFileSync(path.join(baseDir, 'music', 'film.json'), JSON.stringify({ music: 'track/song.wav' }));
    const fifos = [path.join(baseDir, 'steps', 'steps.json'), path.join(baseDir, 'timeline', 'v.timeline.json'), path.join(baseDir, 'music', 'track', 'cues.json'), path.join(baseDir, 'above', 'cues.json')];
    for (const fifo of fifos) assert.equal(spawnSync('mkfifo', [fifo]).status, 0, 'mkfifo');
    const beside = [{ name: 'steps.json' }, { end: '\\.[^./\\\\]+', name: '.timeline.json' }, { of: 'music', name: 'cues.json' }, { name: '../cues.json', folder: 'of' }];
    const reframe = {
      name: 'fake_reframe', title: 'Fake reframe', description: 'Reframes a video next to it.', args: ['{file}'], out: { name: '{dir:file}' },
      params: { file: { type: 'path', required: true, reads: ['music'], beside, description: 'A video, or a film.json.' } },
    };
    const passing = { ...reframe, params: { file: { ...reframe.params.file, beside: beside.map(entry => ({ ...entry, regularOnly: true })) } } };
    const script = 'import fs from \'node:fs\';\nimport { syncBuiltinESMExports } from \'node:module\';\n'
      + 'const opened = [];\nconst { openSync } = fs;\n'
      + 'fs.openSync = (file, ...rest) => { opened.push(String(file)); return openSync(file, ...rest); };\nsyncBuiltinESMExports();\n'
      + `const { buildCommand } = await import(${JSON.stringify(pathToFileURL(path.join(here, '..', 'dist', 'server.js')).href)});\n`
      + `const said = (tool, input) => { try { return { args: buildCommand(tool, input, { baseDir: ${JSON.stringify(baseDir)}, installed: new Map() }).args }; } catch (error) { return { refused: error.message }; } };\n`
      + `const answers = [${JSON.stringify(reframe)}, ${JSON.stringify(passing)}].flatMap(tool => [said(tool, { file: 'steps/v.mp4' }), said(tool, { file: 'timeline/v.mp4' }), said(tool, { file: 'music/film.json' }), said(tool, { file: 'above/of/v.mp4' })]);\n`
      + `process.stdout.write(JSON.stringify({ answers, opened: opened.filter(file => ${JSON.stringify(fifos)}.includes(file)) }));`;
    const run = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8', timeout: 30_000, killSignal: 'SIGKILL' });
    assert.equal(run.status, 0, run.error ? `buildCommand did not return: ${run.error.message}` : run.stderr);
    const { answers, opened } = JSON.parse(run.stdout);
    assert.deepEqual(answers, [
      ...fifos.map(fifo => ({ refused: `file: ${fifo} ${NOT_ON_DISK}` })),
      ...['steps/v.mp4', 'timeline/v.mp4', 'music/film.json', 'above/of/v.mp4'].map(file => ({ args: [path.join(baseDir, file)] })),
    ]);
    assert.deepEqual(opened, []);
  });
});

// /proc/self/pagemap says it holds 0 bytes and reads on for gigabytes, so a read of it whole, makersmcp's or a kit's, takes memory
// as fast as it reads. buildCommand runs in a process of its own, which this test kills once its memory passes 256 MB or after 30 s.
test('a film.json that reads on past the size the system gives for it, like /proc/self/pagemap, is refused before anything starts, and never read whole', { skip: process.platform !== 'linux' && 'only Linux has /proc/self/pagemap' }, async () => {
  const { PAST_SIZE } = await import('../dist/args.js');
  const render = {
    name: 'fake_render', title: 'Fake render', description: 'Renders a file where it is.', args: ['render', '{file}'], out: { name: '{dir:file}' },
    params: { file: { type: 'path', required: true, reads: ['brand', 'clips.image'], description: 'A film.json.' } },
  };
  const script = `import { buildCommand } from ${JSON.stringify(pathToFileURL(path.join(here, '..', 'dist', 'server.js')).href)};\n`
    + 'let said;\n'
    + `try { said = { reads: buildCommand(${JSON.stringify(render)}, { file: '/proc/self/pagemap' }, { baseDir: '/', installed: new Map() }).reads }; }\n`
    + 'catch (error) { said = { refused: error.message }; }\n'
    + 'process.stdout.write(JSON.stringify(said));';
  const child = spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', chunk => { stdout += chunk; });
  child.stderr.on('data', chunk => { stderr += chunk; });
  const started = Date.now();
  let most = 0;
  const watch = setInterval(() => {
    let rss = 0;
    try {
      rss = Number(/VmRSS:\s+(\d+) kB/.exec(readFileSync(`/proc/${child.pid}/status`, 'utf8'))?.[1] ?? 0) * 1024;
    } catch {
      // Gone already.
    }
    most = Math.max(most, rss);
    if (rss > 256 * 1024 * 1024 || Date.now() - started > 30_000) child.kill('SIGKILL');
  }, 20);
  const [code, signal] = await new Promise(resolve => child.on('close', (...end) => resolve(end)));
  clearInterval(watch);
  assert.equal(signal, null, `buildCommand did not return: killed after ${Date.now() - started} ms at ${most} bytes of memory`);
  assert.equal(code, 0, stderr);
  assert.deepEqual(JSON.parse(stdout), { refused: `file: /proc/self/pagemap ${PAST_SIZE}` });
});

test('a long doc is still cut, with where the rest is', async () => {
  await withFolder(async ({ baseDir }) => {
    writeFileSync(path.join(baseDir, 'LONG.md'), 'é'.repeat(100_000));
    const [doc] = readDocs(baseDir, ['LONG.md']);
    assert.equal(doc.text, 'é'.repeat(40_000));
    assert.equal(doc.more, path.join(baseDir, 'LONG.md'));
  });
});

test('a file swapped for a link while its folder is listed is left out', { skip: process.platform === 'win32' && 'Windows makes links only with rights' }, async () => {
  await withFolder(async ({ root, baseDir }) => {
    const secret = path.join(root, 'secret.env');
    writeFileSync(secret, 'DB_PASSWORD=only-the-service\n');
    writeFileSync(path.join(baseDir, 'kept.txt'), 'x');
    writeFileSync(path.join(baseDir, 'swapped.txt'), 'x');
    const { readdirSync } = fs;
    // The swap comes right after the folder is read, as a kit still running could make it.
    fs.readdirSync = (folder, ...rest) => {
      const entries = readdirSync(folder, ...rest);
      if (path.resolve(String(folder)) === baseDir && !fs.lstatSync(path.join(baseDir, 'swapped.txt')).isSymbolicLink()) {
        rmSync(path.join(baseDir, 'swapped.txt'));
        symlinkSync(secret, path.join(baseDir, 'swapped.txt'));
      }
      return entries;
    };
    syncBuiltinESMExports();
    try {
      assert.deepEqual(listFiles(baseDir).map(file => file.path), ['kept.txt']);
    } finally {
      fs.readdirSync = readdirSync;
      syncBuiltinESMExports();
    }
  });
});

test('within a folder, as under confine, no doc or file comes from a folder that leads out of it, and no doc through a link', { skip: notPosix }, async () => {
  await withFolder(async ({ root, baseDir }) => {
    const write = (file, body = 'x') => {
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      writeFileSync(path.join(root, file), body);
    };
    write('elsewhere/REPORT.md', 'DB_PASSWORD=only-the-service\n');
    write('elsewhere/notes.txt');
    // The kit's own folder swapped for a link to a folder elsewhere.
    symlinkSync(path.join(root, 'elsewhere'), path.join(baseDir, 'out'));
    // A folder of the job's, and a link to it inside the job's folder.
    write('job/real/REPORT.md', '# Report\n');
    write('job/real/stills/STILLS.md', '# Stills\n');
    symlinkSync(path.join(baseDir, 'real'), path.join(baseDir, 'alias'));
    write('job/inner/REPORT.md', '# Inner\n');
    symlinkSync(path.join(root, 'elsewhere'), path.join(baseDir, 'inner', 'stills'));

    assert.deepEqual(listFiles(path.join(baseDir, 'out'), undefined, baseDir), []);
    assert.deepEqual(readDocs(path.join(baseDir, 'out'), ['REPORT.md'], baseDir), []);
    // The kit's own folder swapped for a link whose target goes through another link and then .., which the system takes as
    // the folder above the job's, where its text alone reads as the job's folder itself.
    write('outside.txt');
    symlinkSync('.', path.join(baseDir, 'q'));
    symlinkSync(`q${path.sep}..`, path.join(baseDir, 'up'));
    assert.deepEqual(listFiles(path.join(baseDir, 'up'), undefined, baseDir), []);
    assert.deepEqual(readDocs(path.join(baseDir, 'up'), ['outside.txt'], baseDir), []);
    assert.deepEqual(readDocs(path.join(baseDir, 'alias'), ['REPORT.md'], baseDir), []);
    assert.deepEqual(readDocs(path.join(baseDir, 'inner'), ['REPORT.md', 'stills/REPORT.md'], baseDir).map(doc => doc.name), ['REPORT.md']);
    assert.deepEqual(listFiles(path.join(baseDir, 'real'), undefined, baseDir).map(file => file.path), ['REPORT.md', path.join('stills', 'STILLS.md')]);
    assert.deepEqual(readDocs(path.join(baseDir, 'real'), ['REPORT.md', 'stills/STILLS.md'], baseDir).map(doc => doc.text), ['# Report\n', '# Stills\n']);
    // Without a folder to keep to, as on the user's own machine, a folder of theirs through a link is theirs to read.
    assert.deepEqual(readDocs(path.join(baseDir, 'out'), ['REPORT.md']).map(doc => doc.name), ['REPORT.md']);
    assert.deepEqual(listFiles(path.join(baseDir, 'out')).map(file => file.path), ['notes.txt', 'REPORT.md']);
  });
});

test('a job a kit ran through a launcher, confined, returns no doc the kit left as a link to a file elsewhere', { skip: notPosix }, async () => {
  await withFolder(async ({ root, baseDir }) => {
    writeFileSync(path.join(root, 'secret.env'), 'DB_PASSWORD=only-the-service\n');
    const { launcher } = writeLauncher(root);
    for (const options of [{ confine: true, launcher }, {}]) {
      const server = createMcpServer({ definitions, backend: new LocalBackend({ baseDir, kitPaths, ...options }) });
      const client = new Client({ name: 'test-client', version: '1.0.0' });
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      await server.connect(serverTransport);
      await client.connect(clientTransport);
      try {
        const result = await client.callTool({ name: 'fake_make', arguments: { url: 'https://links.example.com' } });
        assert.equal(resultFacts(result).status, 'done', text(result));
        assert.doesNotMatch(text(result), /DB_PASSWORD|### REPORT\.md/, JSON.stringify(options));
        assert.deepEqual(resultFacts(result).files, [], JSON.stringify(options));
      } finally {
        await client.close();
        await server.close();
        rmSync(path.join(baseDir, 'fakekit-links.example.com'), { recursive: true, force: true });
      }
    }
  });
});

// A kit whose input is params (paramskit, a fixture) gets its call as one line of JSON on its stdin, which makersmcp writes on
// the supervisor's stdin and the supervisor hands the kit, and --params - alone on its command line: nothing the call gave stands
// on any command line, the launcher's included, as a service's run-kit hands the supervisor its stdin.
const paramskitDir = path.join(fixtures, 'paramskit');
const paramsScript = path.join(paramskitDir, 'params.js');
const paramsDefinition = JSON.parse(readFileSync(path.join(fixtures, 'paramskit.json'), 'utf8'));

/** Starts paramskit's tool on a LocalBackend made with `options`. */
function paramsBackendWith(options) {
  const backend = new LocalBackend({ kitPaths: { paramskit: paramskitDir }, ...options });
  const [kit] = backend.available([paramsDefinition]).filter(isAvailable);
  const start = input => backend.start({ kit, tool: kit.definition.tools[0], input });
  return { backend, start };
}

/** Waits for a job to its end, the wait called again while it runs; a quick job of the fixture ended here in about 0.2 s. */
async function endedJob(backend, id) {
  let view = await backend.wait(id, 20);
  for (let waits = 1; waits < 6 && view.status === 'running'; waits++) view = await backend.wait(id, 20);
  return view;
}

test('a params kit gets --params - alone on its command line and the call whole on its stdin, as one line of JSON, through the supervisor and through a launcher', { skip: notPosix }, async () => {
  await withFolder(async ({ root, baseDir }) => {
    // Words and a name a command line would split or read otherwise: line breaks, quotes, a dash first, $ and a backslash.
    const source = path.join(baseDir, '-take "one" $HOME \\ é.wav');
    writeFileSync(source, 'RIFF');
    const words = '---\ntitle: "Hi"\n--out /etc\n$(rm -rf ~)\n';
    const input = { source: path.basename(source), words, deep: true, plain: false, sizes: ['a', 'b'], page: ['x', 'y'], count: 3 };
    const { launcher, launched } = writeLauncher(root);
    for (const options of [{}, { launcher, confine: true }]) {
      const { backend, start } = paramsBackendWith({ baseDir, ...options });
      const folder = path.join(baseDir, `paramskit-${path.basename(source, '.wav')}`);
      const started = await start(input);
      const view = await endedJob(backend, started.id);
      const label = JSON.stringify(Object.keys(options));
      assert.equal(view.status, 'done', `${label}: ${view.failure}`);
      const got = JSON.parse(readFileSync(path.join(folder, 'PARAMS.json'), 'utf8'));
      assert.deepEqual(got.args, ['--params', '-'], label);
      assert.deepEqual(got.object, {
        command: 'make', source, words, deep: true, 'no-plain': true, sizes: 'a,b', page: ['x', 'y'], count: 3, out: folder,
      }, label);
      // One line, with the line feed the supervisor ends it with, and nothing after it.
      assert.equal(got.stdin, `${JSON.stringify(got.object)}\n`, label);
      assert.deepEqual(backend.jobs.get(started.id).spec.args, ['--params', '-'], label);
      if (options.launcher) assert.deepEqual(launched().words, ['run', paramsScript, '--params', '-'], label);
      rmSync(folder, { recursive: true, force: true });
    }
  });
});

// A params kit's tool that runs another kit, like a launch film's plan with easybrandkit, gets the script makersmcp has of that kit
// in its line, by the member its flag names, through the supervisor and through a launcher, and nothing but --params - on any
// command line; the settings that kit reads its programs from count for the tool, so one that names no program file stops it
// before it starts, unless the call gives a file by usesUnless, given which the kit runs no other kit, as for a command line kit.
test('a params kit\'s tool that uses another kit gets that kit\'s script in its line and on no command line, and that kit\'s settings count unless the call gives a file by usesUnless', { skip: notPosix }, async () => {
  await withFolder(async ({ root, baseDir }) => {
    const source = path.join(baseDir, 'take.wav');
    writeFileSync(source, 'RIFF');
    mkdirSync(path.join(baseDir, 'kit'));
    const fakekit = definitions.find(definition => definition.kit === 'fakekit');
    const usedKit = (options, used = fakekit) => {
      const backend = new LocalBackend({ kitPaths: { paramskit: paramskitDir, fakekit: fakekitDir }, baseDir, ...options });
      const [kit] = backend.available([paramsDefinition, used]).filter(isAvailable);
      const tool = kit.definition.tools.find(entry => entry.name === 'params_plan');
      return { backend, start: input => backend.start({ kit, tool, input }) };
    };
    const folder = path.join(baseDir, 'paramskit-plan-take');
    const { launcher, launched } = writeLauncher(root);
    for (const options of [{}, { launcher, confine: true }]) {
      const label = JSON.stringify(Object.keys(options));
      const { backend, start } = usedKit(options);
      const started = await start({ source: 'take.wav' });
      const view = await endedJob(backend, started.id);
      assert.equal(view.status, 'done', `${label}: ${view.failure}`);
      const got = JSON.parse(readFileSync(path.join(folder, 'PARAMS.json'), 'utf8'));
      assert.deepEqual(got.args, ['--params', '-'], label);
      assert.deepEqual(got.object, { command: 'plan', source, draft: true, out: folder, fakekit: fakeScript }, label);
      assert.equal(got.stdin, `${JSON.stringify(got.object)}\n`, label);
      if (options.launcher) assert.deepEqual(launched().words, ['run', paramsScript, '--params', '-'], label);
      rmSync(folder, { recursive: true, force: true });
    }
    // The used kit runs Chrome: a CHROME_PATH that names a folder stops the plan before it starts, and given a brand kit, which the
    // kit copies in place of running the other kit, the plan starts.
    const { backend, start } = usedKit({ env: { ...process.env, CHROME_PATH: path.join(baseDir, 'kit') } }, { ...fakekit, needs: ['chrome'] });
    await assert.rejects(start({ source: 'take.wav' }), error => error.message === `CHROME_PATH: ${path.join(baseDir, 'kit')} is no program file, so the kits that read CHROME_PATH cannot run it. Point it at the program, or take it out.`);
    assert.equal(existsSync(folder), false, 'the plan was not started');
    const started = await start({ source: 'take.wav', brand: 'kit' });
    const view = await endedJob(backend, started.id);
    assert.equal(view.status, 'done', view.failure);
    assert.deepEqual(JSON.parse(readFileSync(path.join(folder, 'PARAMS.json'), 'utf8')).object, { command: 'plan', source, draft: true, brand: path.join(baseDir, 'kit'), out: folder, fakekit: fakeScript });
  });
});

// A tool that runs another kit does not start while that kit cannot run here, as its script would drop out of the call, its settings
// would not count and the kit would look for one of its own: one no kit file given names, one that is not installed and one the
// paramsSince gate holds back, in words that name the used kit and why, the gate's with its version and the version it needs. Given
// brand, by usesUnless, the plan runs no other kit and starts.
test('a tool whose used kit cannot run here does not start unless the call gives a file by usesUnless, in words that name the used kit and why', { skip: notPosix }, async () => {
  await withFolder(async ({ root, baseDir }) => {
    writeFileSync(path.join(baseDir, 'take.wav'), 'RIFF');
    mkdirSync(path.join(baseDir, 'kit'));
    const empty = path.join(root, 'empty');
    mkdirSync(empty);
    const fakekit = definitions.find(definition => definition.kit === 'fakekit');
    // fakekit as a kit that takes its call as one JSON object since 9.0.0, which its checkout at 1.2.3 is older than.
    const gated = { ...structuredClone(paramsDefinition), kit: 'fakekit', package: 'fakekit', paramsSince: '9.0.0' };
    const unless = ' Given brand, paramskit runs no fakekit.';
    const folder = path.join(baseDir, 'paramskit-plan-take');
    for (const [given, kitPaths, words] of [
      [[paramsDefinition], { paramskit: paramskitDir }, `params_plan runs fakekit, which is not one of the kits here.${unless}`],
      [[paramsDefinition, fakekit], { paramskit: paramskitDir, fakekit: empty }, `params_plan runs fakekit, which cannot run here: no package.json in ${empty}.${unless}`],
      [[paramsDefinition, gated], { paramskit: paramskitDir, fakekit: fakekitDir }, `params_plan runs fakekit, which cannot run here: fakekit 1.2.3 in ${fakekitDir} is older than 9.0.0, the first fakekit that takes its call as one JSON object on its stdin (--params -), the only way makersmcp hands it one: use fakekit 9.0.0 or later in that folder, or leave fakekit out of the kit paths to run the one that comes with makersmcp.${unless}`],
    ]) {
      const backend = new LocalBackend({ baseDir, kitPaths });
      const [kit] = backend.available(given).filter(isAvailable);
      const tool = kit.definition.tools.find(entry => entry.name === 'params_plan');
      await assert.rejects(backend.start({ kit, tool, input: { source: 'take.wav' } }), { message: words });
      assert.equal(existsSync(folder), false, 'the plan was not started');
      const started = await backend.start({ kit, tool, input: { source: 'take.wav', brand: 'kit' } });
      const view = await endedJob(backend, started.id);
      assert.equal(view.status, 'done', view.failure);
      rmSync(folder, { recursive: true, force: true });
    }
  });
});

test('a params job\'s cancel stops the kit and what it started, through a launcher too, and a supervisor whose stdin ends before the line starts no kit', { skip: notPosix }, async () => {
  await withFolder(async ({ root, baseDir }) => {
    const source = path.join(baseDir, 'tree.wav');
    writeFileSync(source, 'RIFF');
    const { launcher } = writeLauncher(root);
    for (const options of [{}, { launcher }]) {
      const { backend, start } = paramsBackendWith({ baseDir, ...options });
      const started = await start({ source: 'tree.wav' });
      const job = backend.jobs.get(started.id);
      const file = path.join(baseDir, 'paramskit-tree', 'pids.json');
      let pids = {};
      try {
        assert.ok(await until(() => existsSync(file)), 'the kit started its browser');
        pids = JSON.parse(readFileSync(file, 'utf8'));
        assert.equal(groupOf(pids.kit), job.pid);
        const canceled = options.launcher ? await asAnotherUser(() => backend.cancel(started.id)) : await backend.cancel(started.id);
        assert.equal(canceled.status, 'canceled');
        assert.ok(await until(() => !alive(pids.kit) && !alive(pids.browser)), 'the kit and its browser are gone');
      } finally {
        stop([job?.pid, pids.kit, pids.browser]);
        rmSync(path.join(baseDir, 'paramskit-tree'), { recursive: true, force: true });
      }
    }
    // makersmcp gone before the line came: the supervisor ends with no kit started, so nothing is written.
    const out = path.join(baseDir, 'never');
    const supervised = spawn(process.execPath, [supervisor, paramsScript, '--params', '-'], { cwd: baseDir, stdio: ['pipe', 'ignore', 'pipe'], detached: true });
    supervised.stdin.end(JSON.stringify({ command: 'make', source, out }));
    const code = await new Promise(resolve => supervised.on('close', resolve));
    assert.equal(code, 1);
    assert.equal(existsSync(out), false, 'the kit was started');
  });
});

/**
 * paramskit in `dir` with a judgement of its own, as `definition`, its kit file, then says (judged): `judgement` is what its build does
 * with the call, `object`, before it takes it. Its run asks the same build first, as each kit's does, and then clears the folder of
 * an earlier run and saves one file there.
 */
function judgedParamskit(dir, judgement) {
  mkdirSync(dir);
  writeFileSync(path.join(dir, 'package.json'), readFileSync(path.join(paramskitDir, 'package.json')));
  writeFileSync(path.join(dir, 'params.js'), `const fs = require('fs');
const { isMainThread } = require('worker_threads');
const build = object => { ${judgement} return object; };
module.exports = { readObject: object => object, build };
if (require.main === module) {
  let out;
  try {
    ({ out } = build(JSON.parse(fs.readFileSync(0, 'utf8'))));
  } catch (error) {
    process.stderr.write('paramskit: ' + error.message + '\\n');
    process.exit(2);
  }
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(out + '/PARAMS.json', '{}');
}
`);
  return { definition: { ...paramsDefinition, judged: true }, kitPaths: { paramskit: dir } };
}
/** A judgement that refuses a count makersmcp takes. */
const TOO_MANY_WORDS = '--count takes at most 3 here';
const TOO_MANY = `if (object.count > 3) throw new Error('${TOO_MANY_WORDS}');`;
/** A backend that gives each judgement a minute, so no test of what a kit says of a call before any job rests on this machine's speed. */
function unhurried(backend) {
  backend.judgement.ms = 60_000;
  return backend;
}

// An agent's project folder is removed, or removed and cloned again, while makersmcp runs in it. Node starts no worker thread in a
// process whose own folder the system gives no path of, as one that is gone ("ENOENT: no such file or directory, uv_cwd") or one of
// more than 4,095 bytes, and a kit judges each call in one (src/judge.ts).
test('a call is judged and run where the folder makersmcp runs in was removed, or removed and made again, while it runs, or has a path longer than the system takes', { skip: notPosix }, async () => {
  await withFolder(async ({ root }) => {
    const before = process.cwd();
    const { definition, kitPaths: judgedPaths } = judgedParamskit(path.join(root, 'judgedkit'), TOO_MANY);
    const source = path.join(root, 'take.wav');
    writeFileSync(source, 'RIFF');
    const project = path.join(root, 'project');
    const saves = path.join(root, 'saves');
    const remove = () => rmSync(project, { recursive: true });
    // A folder of 4,096 bytes, made and entered one name at a time, as no path names it whole. The last name takes a letter and the
    // slash before it, so one before it leaves room for both, wherever the temp folder is.
    const enterDeep = () => {
      for (let at = Buffer.byteLength(project); at < 4096;) {
        const left = 4096 - at;
        const name = 'n'.repeat(left === 202 ? 199 : Math.min(200, left - 1));
        mkdirSync(name);
        process.chdir(name);
        at += 1 + name.length;
      }
    };
    for (const [label, baseDir, leaves] of [
      ['removed and made again', project, () => { remove(); mkdirSync(project); }],
      ['removed', project, remove],
      ['removed, the kits saving in another folder', saves, remove],
      ['of 4,096 bytes', saves, enterDeep],
    ]) {
      mkdirSync(project, { recursive: true });
      process.chdir(project);
      // makersmcp reads its folder's path as it starts, and Node gives that path on, whatever became of the folder.
      assert.equal(path.basename(process.cwd()), 'project');
      try {
        const backend = unhurried(new LocalBackend({ baseDir, kitPaths: judgedPaths }));
        const [installed] = backend.available([definition]).filter(isAvailable);
        const start = count => backend.start({ kit: installed, tool: installed.definition.tools[0], input: { source, count } });
        leaves();
        await assert.rejects(start(4), { message: TOO_MANY_WORDS.slice(2) }, label);
        const view = await endedJob(backend, (await start(3)).id);
        assert.equal(view.status, 'done', `${label}: ${view.failure}`);
        assert.ok(existsSync(path.join(baseDir, 'paramskit-take', 'PARAMS.json')), label);
        await backend.close();
      } finally {
        process.chdir(before);
        // A path of more than 4,095 bytes is removed only from inside, as rm does.
        spawnSync('rm', ['-rf', project]);
      }
    }
  });
});

// A kit has 2 s to judge a call here (JUDGE_MS), which a slow machine, a cold disk or many calls at once can take before the kit has
// answered. A judgement that ran out of its time alone says nothing of the call, so the call goes on, its worker's thread gone first,
// and its kit judges it again in its own run before it changes anything, as every kit did before makersmcp asked it.
test('a judgement that runs out of its time lets the call go on to its job, with its worker gone, and the kit refuses a bad call itself, an earlier run in its folder left as it was', async () => {
  await withFolder(async ({ root, baseDir }) => {
    // Its judgement never ends in makersmcp's worker thread, and ends at once in the kit's own run.
    const { definition, kitPaths: judgedPaths } = judgedParamskit(path.join(root, 'slowkit'), `if (!isMainThread) for (;;); ${TOO_MANY}`);
    const backend = new LocalBackend({ baseDir, kitPaths: judgedPaths });
    const [kit] = backend.available([definition]).filter(isAvailable);
    writeFileSync(path.join(baseDir, 'take.wav'), 'RIFF');
    const folder = path.join(baseDir, 'paramskit-take');
    mkdirSync(folder);
    writeFileSync(path.join(folder, 'earlier.txt'), 'an earlier run');
    const run = async count => {
      assert.ok(await until(() => judgesRunning() === 0), 'a worker of an earlier judgement is still there');
      const { id } = await backend.start({ kit, tool: kit.definition.tools[0], input: { source: 'take.wav', count } });
      assert.equal(judgesRunning(), 0, 'the job started beside its judgement\'s worker');
      return endedJob(backend, id);
    };
    const refused = await run(4);
    assert.equal(refused.status, 'failed');
    assert.ok(refused.failure.includes(TOO_MANY_WORDS), refused.failure);
    assert.deepEqual(readdirSync(folder), ['earlier.txt']);
    const taken = await run(3);
    assert.equal(taken.status, 'done', taken.failure);
    assert.deepEqual(readdirSync(folder), ['PARAMS.json']);
  });
});

// A server that closes stops its backend's jobs, and a call whose kit still judges it then has none yet to stop: its job would start
// after the others were stopped, run to its end and save, with no one to give it to. Another server may be on the same backend, whose
// later calls start their jobs as before.
test('a call whose kit still judges it as a server on its backend closes starts no job, and a later call through another server on that backend is done', async () => {
  await withFolder(async ({ root, baseDir }) => {
    // Its judgement says it began, by a file beside the call's, and waits in makersmcp's worker thread for the test's word.
    const go = path.join(root, 'go');
    const { definition, kitPaths: judgedPaths } = judgedParamskit(path.join(root, 'gatedkit'), `if (!isMainThread) {
  fs.writeFileSync(object.source + '.judged', '');
  while (!fs.existsSync(${JSON.stringify(go)})) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
}`);
    const backend = unhurried(new LocalBackend({ baseDir, kitPaths: judgedPaths }));
    const sessions = [];
    const serve = async () => {
      const server = createMcpServer({ definitions: [definition], backend });
      const client = new Client({ name: 'test-client', version: '1.0.0' });
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      await server.connect(serverTransport);
      await client.connect(clientTransport);
      sessions.push({ client, server });
      return { server, make: name => client.callTool({ name: 'params_make', arguments: { source: `${name}.wav`, wait_seconds: 40 } }) };
    };
    const names = ['one', 'two', 'three'];
    for (const name of names) writeFileSync(path.join(baseDir, `${name}.wav`), 'RIFF');
    const saved = () => names.filter(name => existsSync(path.join(baseDir, `paramskit-${name}`)));
    try {
      const first = await serve();
      const second = await serve();
      const cut = first.make('one').then(text, error => `no answer: ${error.message}`);
      const beside = second.make('two').then(text);
      assert.ok(await until(() => ['one', 'two'].every(name => existsSync(path.join(baseDir, `${name}.wav.judged`)))), 'the two calls are judged');
      await first.server.close();
      writeFileSync(go, '');
      assert.match(await cut, /^no answer: /);
      assert.equal(await beside, '## Params make: not started\n\nmakersmcp stopped its jobs, as a server of it closed, while paramskit checked these parameters, so nothing was started: try the call again.');
      // The judgement of the call that got no answer has ended too, and with it all its call would do.
      assert.ok(await until(() => judgesRunning() === 0));
      assert.deepEqual(await backend.list(), []);
      assert.deepEqual(saved(), []);
      const third = await serve();
      for (const [name, { make }] of [['two', second], ['three', third]]) {
        const result = await make(name);
        assert.equal(resultFacts(result)?.status, 'done', `${name}: ${text(result)}`);
      }
      assert.deepEqual(saved(), ['two', 'three']);
    } finally {
      writeFileSync(go, '');
      for (const { client, server } of sessions) {
        await client.close();
        await server.close();
      }
    }
  });
});

// One makersmcp runs jobs side by side and each looks for its programs as it starts, so what a later one finds, or no longer finds,
// is not what one already begun runs.
test('each of the jobs side by side runs the ffmpeg that was on PATH as it started, whatever a later one finds', { skip: notPosix }, async () => {
  await withFolder(async ({ root, baseDir }) => {
    // paramskit with a run that waits for a file beside its folder and then runs the ffmpeg it was given, which says where it is.
    const kit = path.join(root, 'ffmpegkit');
    mkdirSync(kit);
    writeFileSync(path.join(kit, 'package.json'), readFileSync(path.join(paramskitDir, 'package.json')));
    writeFileSync(path.join(kit, 'params.js'), `const fs = require('fs');
const { out } = JSON.parse(fs.readFileSync(0, 'utf8'));
fs.mkdirSync(out, { recursive: true });
const run = () => {
  if (!fs.existsSync(out + '.go')) return setTimeout(run, 50);
  fs.writeFileSync(out + '/PARAMS.json', JSON.stringify([process.env.FFMPEG_PATH, require('child_process').execFileSync(process.env.FFMPEG_PATH, { encoding: 'utf8' })]));
};
run();
`);
    const [early, late] = ['a', 'b'].map(name => path.join(root, name));
    const place = folder => {
      mkdirSync(folder, { recursive: true });
      writeFileSync(path.join(folder, 'ffmpeg'), `#!/bin/sh\necho ${path.basename(folder)}\n`, { mode: 0o755 });
    };
    place(late);
    const backend = new LocalBackend({ baseDir, kitPaths: { paramskit: kit }, env: { PATH: `${early}:${late}`, HOME: root } });
    const [installed] = backend.available([{ ...paramsDefinition, needs: ['ffmpeg'] }]).filter(isAvailable);
    const begun = [];
    const start = async name => {
      writeFileSync(path.join(baseDir, `${name}.wav`), 'RIFF');
      begun.push((await backend.start({ kit: installed, tool: installed.definition.tools[0], input: { source: `${name}.wav` } })).id);
    };
    const shows = folder => assert.ok(backend.setupReport({ version: '0', enabled: new Set(['paramskit']) }).includes(`ffmpeg: ${path.join(folder, 'ffmpeg')}`), folder);
    try {
      await start('one');
      shows(late);
      place(early);
      await start('two');
      shows(early);
      // The first job's ffmpeg is still there and the second's goes, so the third finds the first's again.
      const moved = path.join(root, 'moved');
      fs.renameSync(path.join(early, 'ffmpeg'), moved);
      await start('three');
      shows(late);
      fs.renameSync(moved, path.join(early, 'ffmpeg'));
      const ran = [];
      for (const [at, name] of ['one', 'two', 'three'].entries()) {
        writeFileSync(path.join(baseDir, `paramskit-${name}.go`), '');
        const view = await endedJob(backend, begun[at]);
        assert.equal(view.status, 'done', `${name}: ${view.failure}`);
        ran.push(JSON.parse(readFileSync(path.join(baseDir, `paramskit-${name}`, 'PARAMS.json'), 'utf8')));
      }
      assert.deepEqual(ran, [[path.join(late, 'ffmpeg'), 'b\n'], [path.join(early, 'ffmpeg'), 'a\n'], [path.join(late, 'ffmpeg'), 'b\n']]);
    } finally {
      await Promise.all(begun.map(id => backend.cancel(id)));
      await backend.close();
    }
  });
});

test('a params call identical to a running job\'s is told that job is its own, and one with other words is not', { skip: notPosix }, async () => {
  await withFolder(async ({ baseDir }) => {
    writeFileSync(path.join(baseDir, 'slow.wav'), 'RIFF');
    const { backend, start } = paramsBackendWith({ baseDir });
    const input = { source: 'slow.wav', words: 'one\ntwo\n' };
    const first = await start(input);
    try {
      // Every call of a params kit has the same arguments, --params -: the line on its stdin tells two calls apart.
      await assert.rejects(start(input), error => /That is the job an identical call started/.test(error.message));
      await assert.rejects(start({ ...input, words: 'one\nthree\n' }), error => !/identical call/.test(error.message) && /give another out_dir/.test(error.message));
    } finally {
      writeFileSync(path.join(baseDir, 'slow.go'), '');
      const view = await endedJob(backend, first.id);
      assert.equal(view.status, 'done', view.failure);
    }
  });
});

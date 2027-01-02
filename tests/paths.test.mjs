// The paths makersmcp takes are held to what a path may have on Linux, 4,095 bytes, and a name in one to what its disk takes, so the
// kits' own bounds and room hold, and what makersmcp says of a path the system cannot take is its own words, never Node's raw ones
// nor a wrong cause: the folder the kits save in, --out or MAKERSMCP_OUT, leaves room in it for a folder of 255 bytes, and
// check_setup says so where it would have said the first job makes it; a folder makersmcp cannot make is told why in its words; a
// path parameter too long for any file is told so, not that nothing is at it; and a folder a kit saved in whose files' paths are too
// long to read is told so, not listed as holding no files.
//
// A disk's bound on one name is its own: most of Linux's take 255 bytes, and NTFS takes 255 characters as UTF-16 counts them, on
// Linux too, so a project folder named with 99 Japanese letters, 297 bytes, works on a Windows disk and is no name on ext4. So a name
// is refused by its form alone only past 255 such characters, and any other is asked of its disk before a job starts, with nothing
// made; and never a name of a folder that is there, the one makersmcp starts in among them. And a kit starts in the folder the kits
// save in, so a temp folder given from no folder in particular reaches it whole.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { buildCommand, LocalBackend, loadKitDefinitions, resultFacts } from '../dist/server.js';
import { folderProblem, kitEnvironment, SAVE_FOLDER_MOST, startFolderProblem } from '../dist/setup.js';
import { ADDRESS_PADDED } from '../dist/args.js';
import { listFiles, unreadWords } from '../dist/local-backend.js';

const linux = process.platform !== 'linux' && 'its cases are held on Linux, where a path takes 4,095 bytes';
const bin = fileURLToPath(new URL('../dist/index.js', import.meta.url));
const fakekit = fileURLToPath(new URL('./fixtures/fakekit', import.meta.url));
const kits = loadKitDefinitions();
const tool = name => kits.flatMap(kit => kit.tools).find(entry => entry.name === name);
/** Every kit as a call finds it installed, the kits a tool runs among them; buildCommand starts none. */
const installed = new Map(kits.map(kit => [kit.kit, { definition: kit, dir: '', script: `/kits/${kit.kit}.js`, version: '' }]));

/** What makersmcp says of a name longer than a disk takes, `units` UTF-16 characters, and of one longer than its disk takes, `bytes` bytes. */
const pastAny = units => `holds a name of ${units} characters, as UTF-16 counts them, more than the 255 a disk takes in one name`;
const pastDisk = bytes => `holds a name of ${bytes} bytes, longer than its disk takes in one name`;

/**
 * Names at the edges of what a disk takes, each with what makersmcp says of one still to be made on the disk here, which takes 255
 * bytes in a name, and on NTFS, which takes 255 characters as UTF-16 counts them, or nothing where the disk takes it: plain letters,
 * letters of two bytes and of three, and emoji, four bytes and two characters each.
 */
const NAMES = [
  ['n'.repeat(255), undefined, undefined],
  [`${'\u00e9'.repeat(127)}n`, undefined, undefined],
  ['\u00e9'.repeat(128), pastDisk(256), undefined],
  ['\u65e5'.repeat(99), pastDisk(297), undefined],
  ['\u{1f600}'.repeat(64), pastDisk(256), undefined],
  ['\u00e9'.repeat(255), pastDisk(510), undefined],
  [`${'\u{1f600}'.repeat(127)}n`, pastDisk(509), undefined],
  ['n'.repeat(256), pastAny(256), pastAny(256)],
  ['\u00e9'.repeat(256), pastAny(256), pastAny(256)],
  ['\u{1f600}'.repeat(128), pastAny(256), pastAny(256)],
];

/** Runs `callback` with each function of fs in `stands` in the place of Node's, for every module that reads them. */
async function withFs(stands, callback) {
  const original = Object.fromEntries(Object.keys(stands).map(name => [name, fs[name]]));
  for (const [name, stand] of Object.entries(stands)) fs[name] = stand(original[name]);
  syncBuiltinESMExports();
  try {
    return await callback();
  } finally {
    Object.assign(fs, original);
    syncBuiltinESMExports();
  }
}

/** Runs `callback` with lstat answering for a name as it does on NTFS: ENAMETOOLONG past 255 characters as UTF-16 counts them, and nothing there for a shorter one the disk here does not take. */
const onNtfs = callback => withFs({
  lstatSync: lstat => function (file, ...rest) {
    const told = code => Object.assign(new Error(`${code}: lstat '${file}'`), { code });
    if (path.basename(String(file)).length > 255) throw told('ENAMETOOLONG');
    try {
      return lstat.call(this, file, ...rest);
    } catch (error) {
      if (error.code !== 'ENAMETOOLONG') throw error;
      if (rest[0]?.throwIfNoEntry === false) return undefined;
      throw told('ENOENT');
    }
  },
}, callback);

/** Runs `callback` with the folder `stand` seen at `long` too, a path whose name the disk here does not take, as on a disk that takes it. */
const asThere = (long, stand, callback) => withFs(Object.fromEntries(
  ['lstatSync', 'statSync', 'existsSync', 'accessSync', 'readdirSync', 'openSync', 'readlinkSync', 'mkdirSync'].map(name => [name, original => function (file, ...rest) {
    return original.call(this, file === long || String(file).startsWith(`${long}${path.sep}`) ? `${stand}${String(file).slice(long.length)}` : file, ...rest);
  }]),
), callback);

/** Removes `root` with every file in it, entering each folder to remove what it holds, as a file whose whole path is too long is removed only from inside its folder. */
function removeAll(root) {
  const here = process.cwd();
  const walk = dir => {
    process.chdir(dir);
    for (const entry of fs.readdirSync('.', { withFileTypes: true })) {
      if (entry.isDirectory()) {
        fs.chmodSync(entry.name, 0o755);
        walk(entry.name);
        process.chdir('..');
        fs.rmdirSync(entry.name);
      } else {
        fs.unlinkSync(entry.name);
      }
    }
  };
  try {
    if (fs.existsSync(root)) walk(root);
  } finally {
    process.chdir(here);
  }
  fs.rmdirSync(root);
}

/** A path of exactly `bytes` bytes below `base`, in names of at most 250 bytes, which need not be there. */
function pathOfBytes(base, bytes) {
  let made = base;
  for (let n = 0; Buffer.byteLength(made) < bytes; n++) {
    const room = bytes - Buffer.byteLength(made) - 1;
    const take = room > 251 ? Math.min(250, room - 2) : room;
    made = path.join(made, `${n % 10}${'o'.repeat(take - 1)}`);
  }
  assert.equal(Buffer.byteLength(made), bytes);
  return made;
}

test('the folder the kits save in leaves room in it for a folder of 255 bytes, and check_setup says so where it said the first job makes it', { skip: linux }, () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'makersmcp-paths-')));
  try {
    assert.equal(SAVE_FOLDER_MOST, 3839);
    assert.equal(folderProblem(pathOfBytes(root, SAVE_FOLDER_MOST)), 'It does not exist yet; the first job makes it.');
    const past = pathOfBytes(root, SAVE_FOLDER_MOST + 1);
    assert.equal(folderProblem(past), 'It is 3,840 bytes as a whole path, more than the 3,839 makersmcp takes for the folder the kits save in, which leaves room in it for a folder of 255 bytes within the 4,095 a path may have. Set --out or MAKERSMCP_OUT to a folder with a shorter path.');
  } finally {
    removeAll(root);
  }
});

// lstat stops at the first folder that is not there, so a name past it, as in new/<name>, is asked for right under the nearest
// folder that is.
test('the folder the kits save in, not there yet, is held to the names its disk takes, by asking the disk, and by its form alone only past 255 characters, in check_setup and --check', { skip: linux }, async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'makersmcp-paths-')));
  const said = words => (words === undefined ? 'It does not exist yet; the first job makes it.' : `It ${words}. Set --out or MAKERSMCP_OUT to a folder with a shorter name.`);
  try {
    for (const [name, here, ntfs] of NAMES) {
      for (const dir of [path.join(root, name), path.join(root, 'new', name), path.join(root, name, 'kits')]) {
        assert.equal(folderProblem(dir), said(here), `here: ${dir.slice(root.length)}`);
        await onNtfs(() => assert.equal(folderProblem(dir), said(ntfs), `on NTFS: ${dir.slice(root.length)}`));
      }
    }
    for (const name of ['\u00e9'.repeat(128), 'n'.repeat(256)]) {
      const dir = path.join(root, name);
      const run = spawnSync(process.execPath, [bin, '--check', '--kits', 'easybrandkit', '--out', dir], { cwd: root, encoding: 'utf8' });
      assert.equal(run.status, 0, run.stderr);
      assert.ok(run.stdout.includes(`Files go to ${dir} (set it with --out or MAKERSMCP_OUT). ${said(NAMES.find(([each]) => each === name)[1])}\n`), run.stdout);
    }
    assert.deepEqual(fs.readdirSync(root), [], 'the disk is asked with nothing made');
  } finally {
    removeAll(root);
  }
});

// What is there, its disk took: a start folder of 99 Japanese letters on NTFS, and one of 300 letters on a disk that takes longer
// names still, as one FUSE serves can.
test('a folder that is there is never refused for its names, the one makersmcp starts in among them, while a name given below it is held to its disk', { skip: linux }, async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'makersmcp-paths-')));
  const stand = path.join(root, 'stand');
  fs.mkdirSync(path.join(stand, 'shots'), { recursive: true });
  fs.writeFileSync(path.join(stand, 'song.wav'), '');
  try {
    for (const name of ['\u65e5'.repeat(99), 'n'.repeat(300)]) {
      const start = path.join(root, name);
      await asThere(start, stand, () => {
        assert.equal(folderProblem(start), undefined);
        assert.equal(folderProblem(path.join(start, 'kits')), 'It does not exist yet; the first job makes it.');
        const out = (entry, input) => JSON.parse(buildCommand(tool(entry), input, { baseDir: start, installed }).stdin).out;
        assert.equal(out('take_screenshots', { url: 'https://acme.com' }), path.join(start, 'easyscreenshotkit-acme.com'));
        for (const out_dir of ['shots', 'new/shots', path.join(start, 'shots'), path.join(start, 'new')]) {
          assert.equal(out('take_screenshots', { url: 'https://acme.com', out_dir }), path.resolve(start, out_dir), out_dir);
        }
        for (const track of ['song.wav', path.join(start, 'song.wav')]) {
          assert.equal(out('analyze_music', { track }), path.join(start, 'musicfit-song.analysis'), track);
        }
        assert.throws(() => out('analyze_music', { track: 'gone.wav' }), { message: /^track: there is nothing at / });
        for (const [below, here] of NAMES.filter(([, words]) => words !== undefined)) {
          for (const given of [below, path.join(start, below)]) {
            assert.throws(() => out('take_screenshots', { url: 'https://acme.com', out_dir: given }), { message: `out_dir: the folder given ${here}. Give a folder with a shorter name.` });
            assert.throws(() => out('analyze_music', { track: given }), error => error.message.startsWith(`track: the path ${here}, so no file can be there.`));
          }
          assert.equal(folderProblem(path.join(start, below)), `It ${here}. Set --out or MAKERSMCP_OUT to a folder with a shorter name.`);
        }
      });
    }
    // Where that folder is not there yet, a name of it is for the backend to tell, as the folder the kits save in, and no call's.
    for (const name of ['\u00e9'.repeat(128), 'n'.repeat(256)]) {
      const baseDir = path.join(root, name);
      const build = (entry, input) => buildCommand(tool(entry), input, { baseDir, installed });
      assert.equal(JSON.parse(build('take_screenshots', { url: 'https://acme.com' }).stdin).out, path.join(baseDir, 'easyscreenshotkit-acme.com'));
      assert.equal(JSON.parse(build('take_screenshots', { url: 'https://acme.com', out_dir: 'shots' }).stdin).out, path.join(baseDir, 'shots'));
      assert.throws(() => build('analyze_music', { track: 'song.wav' }), { message: /^track: there is nothing at / });
    }
  } finally {
    removeAll(root);
  }
});

test('a call with a folder the kits save in past its bound, or one makersmcp cannot make, starts nothing, in makersmcp\'s own words', { skip: linux }, async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'makersmcp-paths-')));
  try {
    fs.writeFileSync(path.join(root, 'song.wav'), '');
    const call = (baseDir, kit = 'musicfit', name = 'analyze_music', input = { track: path.join(root, 'song.wav') }) => {
      const backend = new LocalBackend({ baseDir });
      const available = backend.available(kits).find(entry => entry.definition.kit === kit);
      return backend.start({ kit: available, tool: tool(name), input });
    };
    // A name the disk here does not take in the folder the kits save in is told as that folder's, with nothing made, and not as one
    // of the default folder in it, which an out_dir would move.
    for (const [name, here] of NAMES.filter(([, words]) => words !== undefined)) {
      for (const dir of [path.join(root, name), path.join(root, 'new', name)]) {
        await assert.rejects(call(dir), { message: `Files go to ${dir}. It ${here}. Set --out or MAKERSMCP_OUT to a folder with a shorter name.` });
      }
    }
    // It is told so before anything holds the call to that folder: makersmcp's own bound of the folder a kit saves in, which one of
    // 4,090 bytes with the default folder in it passes, and the kit's judgement of the call, as launch-film holds each name in the
    // folder it saves in, where both would have the user give another out_dir.
    const deep = pathOfBytes(root, 4090);
    await assert.rejects(call(deep), { message: `Files go to ${deep}. It is 4,090 bytes as a whole path, more than the 3,839 makersmcp takes for the folder the kits save in, which leaves room in it for a folder of 255 bytes within the 4,095 a path may have. Set --out or MAKERSMCP_OUT to a folder with a shorter path.` });
    const named = path.join(root, 'n'.repeat(256));
    await assert.rejects(call(named, 'launch-film', 'plan_launch_film', { url: 'https://acme.com' }), { message: `Files go to ${named}. It ${pastAny(256)}. Set --out or MAKERSMCP_OUT to a folder with a shorter name.` });
    // Where the disk said it takes the name and then does not, the folder is not made, in makersmcp's words too.
    const untaken = path.join(root, '\u00e9'.repeat(128));
    await onNtfs(() => assert.rejects(call(untaken), { message: `Cannot make ${untaken}, the folder the kits save in: its path, or a name in it, is longer than the system takes. Set --out or MAKERSMCP_OUT to a folder you can write to.` }));
    assert.deepEqual(fs.readdirSync(root), ['song.wav']);
    const long = pathOfBytes(root, SAVE_FOLDER_MOST + 1);
    await assert.rejects(call(long), { message: `Files go to ${long}. It is 3,840 bytes as a whole path, more than the 3,839 makersmcp takes for the folder the kits save in, which leaves room in it for a folder of 255 bytes within the 4,095 a path may have. Set --out or MAKERSMCP_OUT to a folder with a shorter path.` });
    const locked = path.join(root, 'locked');
    fs.mkdirSync(locked, { mode: 0o555 });
    // Whether a folder's mode binds this process, as one that lists a folder at mode 0 is not held by it.
    const zero = path.join(root, 'zero');
    fs.mkdirSync(zero, { mode: 0 });
    let binds = true;
    try {
      fs.readdirSync(zero);
      binds = false;
    } catch {
      // Held by it.
    }
    if (binds) {
      await assert.rejects(call(path.join(locked, 'out')), { message: `Cannot make ${path.join(locked, 'out')}, the folder the kits save in: makersmcp may not make a folder there. Set --out or MAKERSMCP_OUT to a folder you can write to.` });
    }
    fs.writeFileSync(path.join(root, 'file'), '');
    await assert.rejects(call(path.join(root, 'file', 'out')), { message: `Cannot make ${path.join(root, 'file', 'out')}, the folder the kits save in: a file stands where it or a folder above it would be. Set --out or MAKERSMCP_OUT to a folder you can write to.` });
  } finally {
    removeAll(root);
  }
});

// In /proc the system answers ENOENT for a folder in one that is there, for which Node's recursive mkdir asks again for good, in 22 and
// 24 alike, with the event loop held. So the call is made in a process of its own, whose end after 30 s only fails the test.
test('a folder the kits save in that the system makes nowhere, as one in /proc, is refused and holds nothing', { skip: linux }, () => {
  const server = new URL('../dist/server.js', import.meta.url).href;
  for (const dir of ['/proc/makersmcp-none', '/proc/makersmcp-none/out']) {
    const run = spawnSync(process.execPath, ['--input-type=module', '-e', `
      const { LocalBackend, loadKitDefinitions } = await import(${JSON.stringify(server)});
      const backend = new LocalBackend({ baseDir: ${JSON.stringify(dir)}, kitPaths: { easybrandkit: ${JSON.stringify(fakekit)} } });
      const kit = backend.available(loadKitDefinitions()).find(entry => entry.definition.kit === 'easybrandkit');
      const tool = kit.definition.tools.find(entry => entry.name === 'make_brand_kit');
      process.stdout.write(await backend.start({ kit, tool, input: { url: 'https://acme.com' } }).then(() => 'started', error => error.message));
    `], { encoding: 'utf8', timeout: 30_000 });
    assert.equal(run.stdout, `Cannot make ${dir}, the folder the kits save in: the system would not make it (ENOENT). Set --out or MAKERSMCP_OUT to a folder you can write to.`, `${run.signal ?? run.status} ${run.stderr}`);
  }
});

// The folder the kits save in reaches them by its real path (LocalBackend.folder), each link on its way followed, the names still to be
// made after it. Every other name stays as it was given: the system's own realpath gives, on Windows, the disk behind a drive's letter,
// the long form of a short name and the letters a name was made with, so it is not asked. Nor is the folder ever another than the one
// the system finds by the path given: a link that leads nowhere, or round, stays, and so does one that leads elsewhere than its text
// says, as in /proc the link to the folder of a process does once that folder is gone.
test('the folder the kits save in is its real path, with the links on its way followed and every other name as it was given, and never another folder', { skip: linux }, async () => {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'makersmcp-paths-')));
  const at = (...parts) => path.join(root, ...parts);
  const saves = baseDir => new LocalBackend({ baseDir }).baseDir;
  const sleeps = spawn('sleep', ['60'], { cwd: (fs.mkdirSync(at('left')), at('left')), stdio: 'ignore' });
  try {
    fs.mkdirSync(at('disk', 'results'), { recursive: true });
    fs.writeFileSync(at('file'), 'x');
    for (const [name, target] of [['one', 'disk/results'], ['two', at('one')], ['disk/up', '..'], ['nowhere', at('no-disk', 'results')], ['round', 'round'], ['to-file', 'file']]) fs.symlinkSync(target, at(name));
    const cases = [
      [at('disk', 'results'), at('disk', 'results')],
      [at('one'), at('disk', 'results')],
      [at('two', 'new', 'er'), at('disk', 'results', 'new', 'er')],
      [at('disk', 'up', 'disk', 'up', 'two'), at('disk', 'results')],
      [at('disk', 'up', 'new'), at('new')],
      [at('to-file'), at('file')],
      ...['nowhere', 'nowhere/new', 'round', 'round/new', 'new', 'new/er'].map(name => [at(name), at(name)]),
    ];
    const held = () => {
      for (const [given, real] of cases) assert.equal(saves(given), real, given);
    };
    held();
    // As realpathSync.native answers on Windows, where a name is given in other letters or by its short form.
    await withFs({ realpathSync: original => Object.assign((...args) => original(...args), { native: (...args) => String(original.native(...args)).toUpperCase() }) }, held);
    // The folder of a process, gone, while another has the name the link in /proc gives it.
    const link = `/proc/${sleeps.pid}/cwd`;
    assert.equal(saves(link), at('left'));
    fs.rmdirSync(at('left'));
    fs.mkdirSync(at('left (deleted)'));
    assert.equal(fs.readlinkSync(link), at('left (deleted)'));
    assert.equal(saves(link), link);
  } finally {
    sleeps.kill();
    removeAll(root);
  }
});

test('a path parameter too long for any file, or with a name its disk does not take, is told so, where it was told that nothing is at it', { skip: linux }, async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'makersmcp-paths-')));
  const build = track => () => buildCommand(tool('analyze_music'), { track }, { baseDir: root, installed });
  try {
    assert.throws(build(pathOfBytes(root, 4096)), error => error.message.startsWith('track: the path is 4,096 bytes as a whole path, longer than the 4,095 a path may have, so no file can be there.'));
    // At the bound, a file that is not there is told so.
    assert.throws(build(pathOfBytes(root, 4095)), error => /there is nothing at/.test(error.message));
    // A name the disk does not take, given from the folder makersmcp starts in or as a whole path, its folder there or not.
    const told = words => error => (words === undefined ? /^track: there is nothing at / : new RegExp(`^track: the path ${words}, so no file can be there\\. `)).test(error.message);
    for (const [name, here, ntfs] of NAMES) {
      for (const track of [name, path.join(root, name), path.join('new', name)]) {
        assert.throws(build(track), told(here), `here: ${track.replace(root, '')}`);
        await onNtfs(() => assert.throws(build(track), told(ntfs), `on NTFS: ${track.replace(root, '')}`));
      }
    }
  } finally {
    removeAll(root);
  }
});

/** The arguments of a call of `entry` without an out_dir: its required parameters, a file of the start folder for each that takes one. */
const callOf = entry => Object.fromEntries(Object.entries(entry.params).filter(([, param]) => param.required).map(([name, param]) => [name,
  param.type === 'enum' ? param.values[0] : param.type === 'string' ? '30' : param.type.includes('url') ? 'https://acme.com' : name === 'cues' ? '0,3' : 'take.mp4']));

// An address is no path: one given where a kit reads a file is told as an address, however long its parts are, as a signed one has a
// part longer than any name, and not as a file with a name too long nor as one that is not there. One that a parameter of an address
// or of a text does not take, with white space at its end or of another scheme, is told in that parameter's own words.
test('an address given where a kit reads a file is told as one, for every parameter that takes a file, and its parts are held to the bound of no name', { skip: linux }, () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'makersmcp-paths-')));
  const signed = `https://acme.com/v/film.mp4?sig=${'s'.repeat(300)}`;
  try {
    fs.writeFileSync(path.join(root, 'take.mp4'), '');
    const taking = type => kits.flatMap(kit => kit.tools).flatMap(entry => Object.entries(entry.params).filter(([, param]) => param.type === type).map(([name, param]) => [entry, name, param]));
    const said = (entry, name, value, confine) => {
      try {
        buildCommand(entry, { ...callOf(entry), [name]: value }, { baseDir: root, installed, confine });
        return 'taken';
      } catch (error) {
        return error.message;
      }
    };
    assert.equal(taking('path').length, 50);
    for (const confine of [false, true]) {
      for (const [entry, name, param] of taking('path')) {
        for (const value of [signed, 'HTTP://acme.com/film.mp4', ` ${signed}`, `s3://films/${'s'.repeat(300)}.mp4`, `file://${root}/take.mp4`, `https://acme.com/${'s'.repeat(5_000)}`]) {
          assert.equal(said(entry, name, value, confine), `${name}: the kit cannot read a link. Give a path on this machine. ${param.description}`, `${entry.name}, ${name}: ${value.slice(0, 40)}`);
        }
        // No scheme is one letter long, which a disk of Windows is named by.
        assert.equal(said(entry, name, 'C://film.mp4', confine), `${name}: there is nothing at ${path.join(root, 'C:', 'film.mp4')}`);
      }
      assert.equal(taking('paths').length, 2);
      for (const [entry, name] of taking('paths')) {
        assert.match(said(entry, name, ['take.mp4', signed], confine), new RegExp(`^${name}, item 2: the kit cannot read a link\\. Give a path on this machine\\.`), entry.name);
      }
      for (const [entry, name, param] of taking('url_or_path')) {
        assert.equal(said(entry, name, `${signed} `, confine), `${name}: there is nothing at ${path.join(root, `${signed} `)}. ${ADDRESS_PADDED} A website's address starts with https://, like https://linear.app.`, entry.name);
      }
      for (const [entry, name, param] of taking('text_or_path')) {
        assert.equal(said(entry, name, signed, confine), `${name}: the kit cannot read a link. Give the text itself, or a file. ${param.description}`, entry.name);
        const other = `s3://films/${'s'.repeat(300)}.json`;
        assert.match(said(entry, name, other, confine), new RegExp(`^${name}: there is nothing at .*, and "s3://films/`), entry.name);
      }
    }
    // A file at a path written as an address is, is read as any other.
    const file = path.join(root, 'https:', 'acme.com', 'film.mp4');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '');
    assert.equal(JSON.parse(buildCommand(tool('analyze_music'), { track: 'https://acme.com/film.mp4' }, { baseDir: root, installed }).stdin).track, file);
  } finally {
    removeAll(root);
  }
});

// Every kit saves in the folder makersmcp hands it, so makersmcp holds that folder's names itself for each of them: one its disk
// does not take starts no job, given or made from a host or a file's name, on this machine and under confine.
test('a folder to save in with a name its disk does not take starts nothing, for every tool that takes one, and is refused by its form alone only past 255 characters', { skip: linux }, async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'makersmcp-paths-')));
  const tools = kits.flatMap(kit => kit.tools).filter(entry => entry.out?.flag);
  try {
    fs.writeFileSync(path.join(root, 'take.mp4'), '');
    assert.equal(tools.length, 26);
    for (const entry of tools) {
      for (const confine of [false, true]) {
        const out = out_dir => JSON.parse(buildCommand(entry, { ...callOf(entry), ...(out_dir === undefined ? {} : { out_dir }) }, { baseDir: root, installed, confine }).stdin).out;
        const holds = (given, words, where) => {
          const label = `${entry.name}${confine ? ' under confine' : ''}, ${where}: ${given.replace(root, '')}`;
          if (words === undefined) assert.equal(out(given), path.resolve(root, given), label);
          else assert.throws(() => out(given), { message: `out_dir: the folder given ${words}. Give a folder with a shorter name.` }, label);
        };
        for (const [name, here, ntfs] of NAMES) {
          // The last is a folder all the same, however like a web address it is written: only a file a kit reads is told as one.
          for (const given of [name, path.join(root, name), path.join('new', name), path.join(name, 'film'), `https://acme.com/${name}`]) {
            holds(given, here, 'here');
            await onNtfs(() => holds(given, ntfs, 'on NTFS'));
          }
        }
      }
    }
    assert.deepEqual(fs.readdirSync(root), ['take.mp4'], 'the disk is asked with nothing made');
  } finally {
    removeAll(root);
  }
});

// Under confine, the flag of a service, whose hosted tools list no out_dir, the refusal names what the folder is named after instead.
test('a default folder with a name its disk does not take, made from a file\'s name or a host, starts nothing, and an out_dir moves it, or under confine a file with a shorter name or an address with a shorter host', { skip: linux }, async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'makersmcp-paths-')));
  const said = (entry, words) => ({ message: `out_dir: the folder ${entry} saves in here ${words}: give out_dir a folder with a shorter name.` });
  const saidConfined = (entry, words, param, give) => ({ message: `${param}: the folder ${entry} saves in here ${words}: give ${give}.` });
  const out = (entry, input, confine = false) => JSON.parse(buildCommand(tool(entry), input, { baseDir: root, installed, confine }).stdin).out;
  try {
    // A track of 253 bytes, which is there, gives musicfit-<name> 258, and one of 250 bytes 255.
    const [long, fits] = [83, 82].map(letters => '\u65e5'.repeat(letters));
    for (const name of [long, fits]) fs.writeFileSync(path.join(root, `${name}.wav`), '');
    const fit = (name, more = {}) => out('fit_music', { track: `${name}.wav`, length: 30, ...more });
    assert.equal(fit(fits), path.join(root, `musicfit-${fits}`));
    assert.throws(() => fit(long), said('fit_music', pastDisk(258)));
    assert.throws(() => out('fit_music', { track: `${long}.wav`, length: 30 }, true), saidConfined('fit_music', pastDisk(258), 'track', 'a file with a shorter name'));
    assert.equal(fit(long, { out_dir: 'fit' }), path.join(root, 'fit'));
    await onNtfs(() => assert.equal(fit(long), path.join(root, `musicfit-${long}`)));
    // A folder beside the file is asked of the disk that file is on.
    for (const [name, words] of [[fits, pastDisk(257)], ['\u65e5'.repeat(81), undefined]]) {
      fs.writeFileSync(path.join(root, `${name}.mp4`), '');
      const reframe = () => out('reframe_video', { video: `${name}.mp4`, for: ['square'] });
      if (words === undefined) assert.equal(reframe(), path.join(root, `reframekit-${name}`));
      else {
        assert.throws(reframe, said('reframe_video', words));
        assert.throws(() => out('reframe_video', { video: `${name}.mp4`, for: ['square'] }, true), saidConfined('reframe_video', words, 'video', 'a file with a shorter name'));
      }
    }
    // A host is letters, digits, dots and hyphens alone, one byte each, so the folder's name is held by its form: 255 of them start.
    const host = letters => `${'h'.repeat(63)}.${'h'.repeat(63)}.${'h'.repeat(63)}.${'h'.repeat(letters - 195)}.io`;
    for (const [entry, prefix, key] of [['make_brand_kit', 'easybrandkit-', 'url'], ['make_font_kit', 'easyfontkit-', 'url'], ['take_screenshots', 'easyscreenshotkit-', 'url'], ['record_demo_video', 'easyscreenshotkit-demo-', 'url'], ['plan_launch_film', 'launch-film-', 'url'], ['make_launch_stills', 'launch-film-', 'source']]) {
      const call = letters => ({ ...callOf(tool(entry)), [key]: `https://${host(letters)}/` });
      const most = 255 - prefix.length;
      assert.equal(out(entry, call(most)), path.join(root, `${prefix}${host(most)}`), entry);
      const past = async () => {
        assert.throws(() => out(entry, call(most + 1)), said(entry, pastAny(256)), entry);
        assert.throws(() => out(entry, call(most + 1), true), saidConfined(entry, pastAny(256), key, 'an address with a shorter host'), entry);
      };
      await past();
      await onNtfs(past);
      assert.equal(out(entry, { ...call(most + 1), out_dir: 'site' }), path.join(root, 'site'), entry);
    }
  } finally {
    removeAll(root);
  }
});

// The system says of a whole path longer than it takes, as macOS says of one of 1,024 bytes, what it says of a name longer than its
// disk takes, so the whole path is asked first, and a long path is never told as a name too long, whatever the names in it. What a
// run makes in the folder it saves in is the kit's to count, as it asks the system about its own names once its job has started,
// before any work: its bound of that folder (out.most) leaves room for the longest name a run can meet there, which few runs do.
test('a whole path longer than the system takes, as macOS takes none of 1,024 bytes, is told as its path, never as a name in it', { skip: linux }, async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'makersmcp-paths-')));
  // A kit that takes 4,096 bytes of the folder's path, past what the system takes, so the system's words are the first to come.
  const shots = { ...tool('take_screenshots'), out: { ...tool('take_screenshots').out, most: 4096 } };
  const out = (input, entry = shots) => JSON.parse(buildCommand(entry, { url: 'https://acme.com', ...input }, { baseDir: root, installed }).stdin).out;
  // lstat as a system answers that takes `most` bytes of a whole path and `names` bytes of a name in it.
  const takes = (most, names, callback) => withFs({
    lstatSync: lstat => function (file, ...rest) {
      const text = String(file);
      if (Buffer.byteLength(text) > most || text.split(path.sep).some(name => Buffer.byteLength(name) > names)) throw Object.assign(new Error('ENAMETOOLONG: name too long'), { code: 'ENAMETOOLONG' });
      return lstat.call(this, file, ...rest);
    },
  }, callback);
  const past = bytes => `is ${bytes.toLocaleString('en-US')} bytes as a whole path, longer than the system takes`;
  // The nearest folder that is there, with an even and an odd number of bytes in its path.
  const bases = ['two', 'four'].map(name => path.join(root, name));
  const track = given => buildCommand(tool('analyze_music'), { track: given }, { baseDir: root, installed });
  const taken = given => {
    assert.equal(out({ out_dir: given }), given);
    assert.throws(() => track(given), error => error.message.startsWith('track: there is nothing at '));
  };
  const refused = given => {
    const said = past(Buffer.byteLength(given));
    assert.throws(() => out({ out_dir: given }), { message: `out_dir: the folder given ${said}. Give a folder with a shorter path.` });
    assert.throws(() => track(given), error => error.message.startsWith(`track: the path ${said}, so no file can be there. `));
    assert.equal(folderProblem(given), `It ${said}. Set --out or MAKERSMCP_OUT to a folder with a shorter path.`);
  };
  try {
    for (const base of bases) {
      fs.mkdirSync(base);
      // To the byte, on the system here, which takes 4,095, and on one as macOS.
      taken(pathOfBytes(base, 4095));
      await takes(1023, 255, () => {
        taken(pathOfBytes(base, 1023));
        assert.equal(folderProblem(pathOfBytes(base, 1023)), 'It does not exist yet; the first job makes it.');
        refused(pathOfBytes(base, 1024));
      });
    }
    await takes(1023, 255, async () => {
      // A name this disk does not take in a path this system does not take, and in one it does.
      refused(path.join(root, '\u65e5'.repeat(99), pathOfBytes('/', 900)));
      assert.throws(() => out({ out_dir: '\u65e5'.repeat(99) }), { message: `out_dir: the folder given ${pastDisk(297)}. Give a folder with a shorter name.` });
      // The default folder, which an out_dir moves.
      const deep = pathOfBytes(root, 1000);
      assert.throws(() => buildCommand(shots, { url: 'https://acme.com' }, { baseDir: deep, installed }), { message: `out_dir: the folder take_screenshots saves in here ${past(1000 + '/easyscreenshotkit-acme.com'.length)}: give out_dir a folder with a shorter path.` });
      // A kit whose bound of that folder leaves 542 bytes, as reframekit's does.
      const most = pathOfBytes(root, 1023);
      assert.equal(out({ out_dir: most }, { ...shots, out: { ...shots.out, most: 4095 - 542 } }), most);
    });
    // eCryptfs takes 143 bytes in a name.
    await takes(4095, 143, () => {
      assert.equal(out({ out_dir: 'n'.repeat(143) }), path.join(root, 'n'.repeat(143)));
      assert.throws(() => out({ out_dir: 'n'.repeat(144) }), { message: `out_dir: the folder given ${pastDisk(144)}. Give a folder with a shorter name.` });
    });
  } finally {
    removeAll(root);
  }
});

// Under confine a folder is looked in only where the system says it leads inside the confined one. It gives no path for one whose own
// path is longer than it takes, which a link of a few letters leads to all the same, nor for one in a folder this process may not
// search. Such a folder is left out, and told as unread, so the list never reads as whole. Without confine the first is read as any other.
test('a folder a kit saved in under confine that the system gives no path of is told as unread, not left out without a word', { skip: linux }, () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'makersmcp-paths-')));
  const at = (...parts) => path.join(root, ...parts);
  const long = `shots-${'n'.repeat(60)}`;
  const told = (file, why) => `makersmcp could not read an entry of what the kit saved, so the files above may not be all of them: ${file}, as ${why}.`;
  const listed = (folder, within) => {
    const unread = { count: 0 };
    const files = listFiles(folder, undefined, within, undefined, unread).map(file => file.path);
    return { files, count: unread.count, words: unreadWords(unread) };
  };
  try {
    const folder = pathOfBytes(root, 4050);
    fs.mkdirSync(folder, { recursive: true });
    fs.symlinkSync(folder, at('near'));
    fs.mkdirSync(at('near', long));
    fs.writeFileSync(at('near', 'top.txt'), 'x');
    fs.writeFileSync(at('near', long, 'shot.png'), 'x');
    const why = 'its path, each link on it followed, is longer than the system takes';
    assert.deepEqual(listed(at('near'), root), { files: ['top.txt'], count: 1, words: told(at('near', long), why) });
    assert.deepEqual(listed(at('near', long), root), { files: [], count: 1, words: told(at('near', long), why) });
    assert.deepEqual(listed(at('near')), { files: ['top.txt', path.join(long, 'shot.png')], count: 0, words: undefined });
    // One that leads out of the confined folder, and one that is not there, are passed over as before.
    fs.mkdirSync(at('job'));
    fs.symlinkSync(folder, at('job', 'out'));
    for (const name of ['out', 'none']) assert.deepEqual(listed(at('job', name), at('job')), { files: [], count: 0, words: undefined });
    // A folder that may be listed and not searched, unless this process may search any.
    fs.mkdirSync(at('job', 'listed', 'sub'), { recursive: true });
    fs.chmodSync(at('job', 'listed'), 0o600);
    let searched = true;
    try {
      fs.lstatSync(at('job', 'listed', 'sub'));
    } catch {
      searched = false;
    }
    if (!searched) {
      const same = { files: [], count: 1, words: told(at('job', 'listed', 'sub'), 'makersmcp may not read it') };
      assert.deepEqual(listed(at('job', 'listed'), at('job')), same);
      assert.deepEqual(listed(at('job', 'listed')), same);
    }
  } finally {
    if (fs.existsSync(at('job', 'listed'))) fs.chmodSync(at('job', 'listed'), 0o755);
    if (fs.existsSync(at('near', long))) fs.rmSync(at('near', long), { recursive: true });
    removeAll(root);
  }
});

test('a folder a kit saved in whose files\' paths are too long to read is told so, not listed as holding no files', { skip: linux }, () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'makersmcp-paths-')));
  const here = process.cwd();
  try {
    const folder = pathOfBytes(root, 4090);
    // Made from inside it, as a kit that works in its folder makes its files, whose whole paths pass 4,095 bytes.
    fs.mkdirSync(folder, { recursive: true });
    process.chdir(folder);
    fs.writeFileSync('ok', 'x');
    fs.writeFileSync('REPORT.md', 'x');
    process.chdir(here);
    const unread = { count: 0 };
    assert.deepEqual(listFiles(folder, undefined, undefined, undefined, unread), [{ path: 'ok', bytes: 1 }]);
    assert.equal(unread.count, 1);
    assert.equal(unreadWords(unread), `makersmcp could not read an entry of what the kit saved, so the files above may not be all of them: ${path.join(folder, 'REPORT.md')}, as its path is 4,100 bytes, longer than the 4,095 a path may have.`);
    assert.equal(unreadWords({ count: 0 }), undefined);
    // An entry that is there has a name its disk took, however long, so its name is never why it was not read, and where a system
    // takes no path that long, as macOS takes none of 1,024 bytes, no bound it does not have is named.
    const said = (first, why) => assert.equal(unreadWords({ count: 1, first }), `makersmcp could not read an entry of what the kit saved, so the files above may not be all of them: ${first.path}, as ${why}.`);
    said({ path: `/${'n'.repeat(300)}/REPORT.md`, code: 'EACCES' }, 'makersmcp may not read it');
    said({ path: `/${'n'.repeat(1030)}`, code: 'ENAMETOOLONG' }, 'its path is 1,031 bytes, longer than the system takes');
  } finally {
    process.chdir(here);
    removeAll(root);
  }
});

// NTFS by ntfs-3g, as Linux mounts a Windows disk: the folder makersmcp starts in, the one --out names and an out_dir, each of 99
// Japanese letters and one of Latin, 298 bytes, worked in 0.2.8 and go on working, and so does a file of a name that long.
const ntfsTools = ['mkntfs', 'ntfs-3g', 'fusermount'].filter(name => spawnSync('which', [name]).status !== 0);
test('on an NTFS disk makersmcp starts in, saves in and reads from names of 99 Japanese letters, 297 bytes, and refuses one of 256 letters', {
  skip: linux || (ntfsTools.length > 0 && `${ntfsTools.join(' and ')} not on PATH`),
  timeout: 180_000,
}, async t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'makersmcp-paths-')));
  const image = path.join(root, 'ntfs.img');
  const disk = path.join(root, 'ntfs');
  const clean = () => fs.rmSync(root, { recursive: true, force: true });
  fs.mkdirSync(disk);
  fs.writeFileSync(image, '');
  fs.truncateSync(image, 32 * 1024 * 1024);
  const formatted = spawnSync('mkntfs', ['-F', '-f', '-Q', image], { encoding: 'utf8' });
  const mounted = formatted.status === 0 ? spawnSync('ntfs-3g', ['-o', 'no_def_opts,silent', image, disk], { encoding: 'utf8' }) : formatted;
  if (mounted.status !== 0) {
    clean();
    t.skip(`no NTFS disk can be mounted here: ${(mounted.stderr ?? '').trim()}`);
    return;
  }
  try {
    const wide = '\u65e5'.repeat(99);
    const start = path.join(disk, `${wide}a`);
    fs.mkdirSync(start);
    const { MAKERSMCP_OUT, MAKERSMCP_KITS, MAKERSMCP_KIT_PATHS, ...env } = process.env;
    const options = ['--kits', 'easybrandkit', '--kit-path', `easybrandkit=${fakekit}`];
    const checked = (cwd, more = []) => {
      const run = spawnSync(process.execPath, [bin, '--check', ...options, ...more], { cwd, env, encoding: 'utf8' });
      assert.equal(run.status, 0, run.stderr);
      return /^Node .*Files go to (.*)$/m.exec(run.stdout)[1];
    };
    assert.equal(checked(start), `${start} (set it with --out or MAKERSMCP_OUT).`);
    const save = path.join(disk, `${wide}b`);
    assert.equal(checked(disk, ['--out', save]), `${save} (set it with --out or MAKERSMCP_OUT). It does not exist yet; the first job makes it.`);
    assert.equal(checked(disk, ['--out', path.join(disk, '\u65e5'.repeat(256))]), `${path.join(disk, '\u65e5'.repeat(256))} (set it with --out or MAKERSMCP_OUT). It ${pastAny(256)}. Set --out or MAKERSMCP_OUT to a folder with a shorter name.`);
    for (const [cwd, more, input, folder] of [
      [start, [], {}, path.join(start, 'easybrandkit-acme.com')],
      [start, [], { out_dir: `${wide}c` }, path.join(start, `${wide}c`)],
      [disk, ['--out', save], {}, path.join(save, 'easybrandkit-acme.com')],
    ]) {
      const client = new Client({ name: 'test-client', version: '1.0.0' });
      try {
        await client.connect(new StdioClientTransport({ command: process.execPath, args: [bin, ...options, ...more], cwd, env, stderr: 'ignore' }));
        const result = await client.callTool({ name: 'make_brand_kit', arguments: { url: 'https://acme.com', wait_seconds: 60, ...input } });
        assert.notEqual(result.isError, true, result.content.map(item => item.text).join('\n'));
        assert.equal(resultFacts(result).status, 'done');
        assert.equal(resultFacts(result).folder, folder);
        assert.ok(fs.existsSync(path.join(folder, 'REPORT.md')));
      } finally {
        await client.close();
      }
    }
    const track = `${'\u65e5'.repeat(200)}.wav`;
    fs.writeFileSync(path.join(start, track), '');
    assert.equal(JSON.parse(buildCommand(tool('analyze_music'), { track }, { baseDir: start, installed }).stdin).track, path.join(start, track));
    assert.throws(() => buildCommand(tool('take_screenshots'), { url: 'https://acme.com', out_dir: '\u65e5'.repeat(256) }, { baseDir: start, installed }), { message: `out_dir: the folder given ${pastAny(256)}. Give a folder with a shorter name.` });
  } finally {
    const off = spawnSync('fusermount', ['-u', disk], { encoding: 'utf8' });
    // Unmounted, or the test fails saying so, as a disk left mounted would hold its folder.
    assert.equal(off.status, 0, `the NTFS disk is still mounted at ${disk}: ${off.stderr.trim()}`);
    clean();
  }
});

// Node's own realpathSync reads a .. in a link's target by the target's text, where the system goes up from the folder the name before
// it leads to, so it can give another place than the one a file is opened at; and at a link such as out, to y/../out, where y leads to
// a folder with another out beside it, it goes on without end, which no timer in the process stops. realpathSync.native asks the
// system, so makersmcp's code uses no other.
// path.relative is asked by relativePath alone, as Node.js 22.0.0's cuts a letter off on Windows (tests/server.test.mjs holds that).
test('makersmcp asks the system where a link leads, and never Node\'s own realpathSync, which reads a link by its text and may never end, and asks path.relative in relativePath alone', () => {
  const src = fileURLToPath(new URL('../src/', import.meta.url));
  const files = fs.readdirSync(src, { recursive: true }).map(String).filter(name => name.endsWith('.ts'));
  let asked = 0;
  let own = 0;
  for (const name of files) {
    // The code alone, without its comments and its imports.
    const code = fs.readFileSync(path.join(src, name), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$|^import\s[\s\S]*?;$/gm, '');
    for (const [use] of code.matchAll(/\brealpath(?:Sync)?\b(?:\.native\b)?/g)) {
      assert.equal(use, 'realpathSync.native', name);
      asked += 1;
    }
    const others = code.replace(/^export function relativePath\([\s\S]*?^}$/m, () => {
      own += 1;
      return '';
    });
    assert.doesNotMatch(others, /\.relative\(/, name);
  }
  assert.ok(asked >= 2, `${asked} uses found in ${files.length} files`);
  assert.equal(own, 1);
});

// A kit starts in the folder the kits save in, so a temp folder given from no folder in particular, as TMPDIR=./tmp, would name
// another one there than where makersmcp starts, or none: the environment a kit gets holds it whole.
test('a temp folder given from no folder in particular is made whole in the environment a kit gets, from the folder makersmcp runs in', () => {
  const places = { chrome: [], ffmpeg: [] };
  const elsewhere = path.resolve('/save');
  for (const name of ['TMPDIR', 'TMP', 'TEMP']) {
    const given = value => kitEnvironment({ PATH: process.env.PATH, [name]: value }, places, elsewhere)[name];
    for (const value of ['./tmp', 'tmp', '../tmp', '.', 'a folder/tmp/']) assert.equal(given(value), path.resolve(value), `${name}=${value}`);
    for (const value of [path.resolve('/var/tmp'), `${path.resolve('/var/tmp')}${path.sep}`, '', undefined]) assert.equal(given(value), value, `${name}=${value}`);
  }
  assert.equal(Object.hasOwn(kitEnvironment({ PATH: process.env.PATH }, places, elsewhere), 'TMPDIR'), false);
});

test('where the folder makersmcp runs in is gone, a temp folder given from it stays as it is, and the environment is made all the same', { skip: linux }, () => {
  const here = process.cwd();
  const gone = fs.mkdtempSync(path.join(os.tmpdir(), 'makersmcp-paths-'));
  try {
    process.chdir(gone);
    fs.rmdirSync(gone);
    assert.equal(kitEnvironment({ PATH: '/usr/bin:/bin', TMPDIR: './tmp' }, { chrome: [], ffmpeg: [] }, '/').TMPDIR, './tmp');
  } finally {
    process.chdir(here);
  }
});

// The system gives no path of a folder that is gone, nor of one whose path is longer than it takes, and process.cwd() then throws in
// Node's raw words, "ENOENT: no such file or directory, uv_cwd". makersmcp cannot write in such a folder, so its files go to
// ~/makersmcp, as from any other folder it cannot write in, and only a path given from that folder leads nowhere.
test('started in a folder the system gives no path of, makersmcp saves in ~/makersmcp, and refuses an --out, a MAKERSMCP_OUT or a --kit-path from that folder in its own words', { skip: linux }, () => {
  const here = process.cwd();
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'makersmcp-paths-')));
  const home = path.join(root, 'home');
  const run = (args, env = {}) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [bin, ...args], { encoding: 'utf8', input: '', timeout: 60_000, env: { ...process.env, HOME: home, MAKERSMCP_OUT: '', ...env } });
    return { status, stdout, stderr };
  };
  /**
   * Goes into a new folder whose whole path is exactly `bytes` bytes, made and entered one name at a time, as no path names it whole.
   * A name of 200 bytes with one byte left after it would leave room for a separator and no name, so that one is a byte shorter.
   */
  const enterDeep = bytes => {
    process.chdir(root);
    for (let at = Buffer.byteLength(root), n = 0; at < bytes; n++) {
      const left = bytes - at - 1;
      const name = `${bytes}-${n}`.padEnd(200, 'n').slice(0, left === 201 ? 199 : left);
      fs.mkdirSync(name);
      process.chdir(name);
      at += 1 + name.length;
    }
  };
  const enterGone = () => {
    const gone = path.join(root, 'gone');
    fs.mkdirSync(gone);
    process.chdir(gone);
    fs.rmdirSync(gone);
  };
  const tooLong = 'has a path longer than the system takes: run it from a folder nearer the root.';
  try {
    fs.mkdirSync(home);
    for (const [label, enter, why] of [
      ['a folder that is gone', enterGone, 'is not there any more: run it from one that is there.'],
      ['a folder of 4,096 bytes', () => enterDeep(4096), tooLong],
      ['a folder of 4,300 bytes', () => enterDeep(4300), tooLong],
    ]) {
      enter();
      const checked = run(['--check']);
      assert.deepEqual([checked.status, checked.stderr], [0, ''], label);
      assert.ok(checked.stdout.includes(`Files go to ${path.join(home, 'makersmcp')} (`), `${label}: ${checked.stdout.slice(0, 200)}`);
      const given = [[['--out', 'made']], [['--check', '--out', './made']], [['--check'], { MAKERSMCP_OUT: 'made' }], [['--check', '--kit-path', 'musicfit=../musicfit']]];
      for (const [args, env] of enter === enterGone ? given : given.slice(0, 1)) {
        assert.deepEqual(run(args, env), { status: 1, stdout: '', stderr: `The folder makersmcp was started in ${why}\n` }, `${label}: ${args.join(' ')} ${JSON.stringify(env ?? {})}`);
      }
    }
    // The server starts there too, and a whole --out is read from no folder.
    enterGone();
    const served = run([]);
    assert.deepEqual([served.status, served.stdout], [0, ''], served.stderr);
    assert.equal(run(['--check', '--out', path.join(root, 'made')]).status, 0);
  } finally {
    process.chdir(here);
    removeAll(root);
  }
  // As macOS answers in a folder the terminal has no permission for.
  const refused = Object.assign(new Error('EPERM: operation not permitted, uv_cwd'), { code: 'EPERM', syscall: 'uv_cwd' });
  assert.equal(startFolderProblem(refused), 'The system does not give the path of the folder makersmcp was started in (EPERM): run it from another folder.');
  for (const other of [new Error('no'), Object.assign(new Error('ENOENT: no such file or directory, open \'x\''), { code: 'ENOENT', syscall: 'open' }), undefined, 'text']) assert.equal(startFolderProblem(other), undefined);
});

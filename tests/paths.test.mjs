// The paths makersmcp takes are held to what a path may have on Linux, 4,095 bytes, and a name in one to 255, so the kits' own
// bounds and room hold, and what makersmcp says of a path the system cannot take is its own words, never Node's raw ones nor a
// wrong cause: the folder the kits save in, --out or MAKERSMCP_OUT, leaves room in it for a folder of 255 bytes, and check_setup
// says so where it would have said the first job makes it; a folder makersmcp cannot make is told why in its words; a path
// parameter too long for any file is told so, not that nothing is at it; and a folder a kit saved in whose files' paths are too
// long to read is told so, not listed as holding no files.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildCommand, LocalBackend, loadKitDefinitions } from '../dist/server.js';
import { folderProblem, SAVE_FOLDER_MOST } from '../dist/setup.js';
import { listFiles, unreadWords } from '../dist/local-backend.js';

const linux = process.platform !== 'linux' && 'its cases are held on Linux, where a path takes 4,095 bytes';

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
    assert.equal(folderProblem(path.join(root, 'e'.repeat(256))), 'It holds a name of 256 bytes, more than the 255 a disk takes in one name. Set --out or MAKERSMCP_OUT to a folder with a shorter path.');
    assert.equal(folderProblem(path.join(root, 'é'.repeat(128))), 'It holds a name of 256 bytes, more than the 255 a disk takes in one name. Set --out or MAKERSMCP_OUT to a folder with a shorter path.');
  } finally {
    removeAll(root);
  }
});

test('a call with a folder the kits save in past its bound, or one makersmcp cannot make, starts nothing, in makersmcp\'s own words', { skip: linux }, async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'makersmcp-paths-')));
  const definitions = loadKitDefinitions();
  const kit = definitions.find(entry => entry.kit === 'musicfit');
  const tool = kit.tools.find(entry => entry.name === 'analyze_music');
  try {
    fs.writeFileSync(path.join(root, 'song.wav'), '');
    const backend = baseDir => new LocalBackend({ baseDir });
    const call = baseDir => {
      const made = backend(baseDir);
      const available = made.available([kit]).find(entry => entry.definition.kit === 'musicfit');
      return made.start({ kit: available, tool, input: { track: path.join(root, 'song.wav') } });
    };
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

test('a path parameter too long for any file is told so, where it was told that nothing is at it', { skip: linux }, () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'makersmcp-paths-')));
  const tool = loadKitDefinitions().find(entry => entry.kit === 'musicfit').tools.find(entry => entry.name === 'analyze_music');
  try {
    const long = pathOfBytes(root, 4096);
    assert.throws(() => buildCommand(tool, { track: long }, { baseDir: root, installed: new Map() }), error => error.message.startsWith('track: the path is 4,096 bytes as a whole path, longer than the 4,095 a path may have, so no file can be there.'));
    const name = path.join(root, `${'é'.repeat(128)}.wav`);
    assert.throws(() => buildCommand(tool, { track: name }, { baseDir: root, installed: new Map() }), error => error.message.startsWith('track: the path holds a name of 260 bytes, longer than the 255 a disk takes in one name, so no file can be there.'));
    // At the bound, a file that is not there is told so.
    assert.throws(() => buildCommand(tool, { track: pathOfBytes(root, 4095) }, { baseDir: root, installed: new Map() }), error => /there is nothing at/.test(error.message));
  } finally {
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
  } finally {
    process.chdir(here);
    removeAll(root);
  }
});

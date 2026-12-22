// The programs makersmcp hands a kit or starts itself, each by its whole path, as the kits' canonical resolver finds it
// (src/program.ts): a bare name in PATH's absolute folders alone, never in an empty entry, . or another relative one, which stand
// for the folder a program starts in, nor in that folder; a setting that names a program by a whole path taken as path.resolve
// leaves it, or as it is written where a .. in it goes up from where a link leads, by a bare name looked up the same way, and by a
// path from no folder in particular refused in makersmcp's words. A program of that name put in the folder makersmcp or a kit starts
// in is never the one handed on or started.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { forgetPrograms } from '../dist/program.js';
import { kitEnvironment, settingProblems, setupReport } from '../dist/setup.js';
import { launcherProgram, taskkillFile, treeKillCommand } from '../dist/started.js';

const posix = process.platform === 'win32' && 'the programs here are shell scripts';
const NO_PLACES = { chrome: [], ffmpeg: [] };

/** A program `name` in `dir` that says it ran. */
function program(dir, name) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  return file;
}

test('a program makersmcp hands a kit, found on PATH or named by a bare name in a setting, is the whole path in an absolute folder of PATH, past ., an empty entry and a relative one, never one in the folder makersmcp runs in', { skip: posix }, () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'makersmcp-started-')));
  const here = process.cwd();
  try {
    const start = path.join(dir, 'start');
    const real = path.join(dir, 'real');
    fs.mkdirSync(start);
    fs.mkdirSync(real);
    for (const name of ['ffmpeg', 'ffprobe', 'chromium']) {
      program(start, name);
      program(real, name);
    }
    // makersmcp runs in the folder with the planted programs, which . and an empty entry stand for, and start from dir.
    process.chdir(start);
    for (const PATH of [`.:${real}`, `:${real}`, `${real}::`, `../start:${real}`]) {
      for (const set of [{}, { FFMPEG_PATH: 'ffmpeg', CHROME_PATH: 'chromium' }]) {
        forgetPrograms();
        const env = kitEnvironment({ PATH, ...set }, NO_PLACES, start);
        const label = `${PATH} ${JSON.stringify(set)}`;
        for (const name of ['FFMPEG_PATH', 'LAUNCH_FILM_FFMPEG']) assert.equal(env[name], path.join(real, 'ffmpeg'), `${label}: ${name}`);
        for (const name of ['FFPROBE_PATH', 'LAUNCH_FILM_FFPROBE']) assert.equal(env[name], path.join(real, 'ffprobe'), `${label}: ${name}`);
        if (set.CHROME_PATH) assert.equal(env.CHROME_PATH, path.join(real, 'chromium'), `${label}: CHROME_PATH`);
        assert.deepEqual(settingProblems(env, [['FFMPEG_PATH'], ['CHROME_PATH']], start), [], label);
      }
    }
  } finally {
    process.chdir(here);
    forgetPrograms();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// makersmcp's process lives as long as its client, through many jobs, while the resolver keeps what it found for its run
// (findProgram): an ffmpeg or a browser removed or replaced while an editor is open is looked for again with the next job.
for (const [what, names, given, line] of [
  ['ffmpeg and ffprobe', ['ffmpeg', 'ffprobe'], { FFMPEG_PATH: 'ffmpeg', LAUNCH_FILM_FFMPEG: 'ffmpeg', FFPROBE_PATH: 'ffprobe', LAUNCH_FILM_FFPROBE: 'ffprobe' }, 'ffmpeg: '],
  ['the browser', ['chromium'], { CHROME_PATH: 'chromium', LAUNCH_FILM_CHROME: 'chromium' }, 'Chrome: '],
]) {
  test(`makersmcp looks for ${what} on PATH anew for each job and each check_setup, so one removed or put in an earlier folder while makersmcp runs is found where it is now`, { skip: posix }, () => {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'makersmcp-started-')));
    const [early, late] = ['a', 'b'].map(name => path.join(dir, name));
    const place = folder => names.forEach(name => program(folder, name));
    const look = set => kitEnvironment({ PATH: `${early}:${late}`, ...set }, NO_PLACES, dir);
    const holds = (env, folder, label) => {
      for (const [setting, name] of Object.entries(given)) assert.equal(env[setting], path.join(folder, name), `${label}: ${setting}`);
      assert.deepEqual(settingProblems(env, Object.keys(given).map(setting => [setting]), dir), [], label);
      const report = setupReport({ version: '0', baseDir: dir, kits: [], enabled: new Set(), env: { PATH: `${early}:${late}` }, places: NO_PLACES });
      assert.ok(report.includes(`${line}${path.join(folder, names[0])}\n`) || report.endsWith(`${line}${path.join(folder, names[0])}`), `${label}: ${report}`);
      assert.ok(!report.includes('is no program file'), `${label}: ${report}`);
    };
    try {
      for (const folder of [early, late]) {
        fs.mkdirSync(folder);
        place(folder);
      }
      forgetPrograms();
      const first = look();
      holds(first, early, 'both there');
      // Named by a bare name in the settings too, as a client's configuration may.
      holds(look(given), early, 'both there, named in the settings');
      names.forEach(name => fs.rmSync(path.join(early, name)));
      holds(look(), late, 'removed from the first folder');
      holds(look(given), late, 'removed from the first folder, named in the settings');
      place(early);
      holds(look(), early, 'put back in the first folder');
      // What a job was given stays what it was, whatever a later one found.
      for (const [setting, name] of Object.entries(given)) assert.equal(first[setting], path.join(early, name), setting);
    } finally {
      forgetPrograms();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
}

test('makersmcp looks for a launcher named by a bare name anew for each job', { skip: posix }, () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'makersmcp-started-')));
  try {
    const [early, late] = ['a', 'b'].map(name => path.join(dir, name));
    for (const folder of [early, late]) {
      fs.mkdirSync(folder);
      program(folder, 'run');
    }
    const env = { PATH: `${early}:${late}` };
    forgetPrograms();
    assert.deepEqual(launcherProgram('run', env, dir), { file: path.join(early, 'run') });
    fs.rmSync(path.join(early, 'run'));
    assert.deepEqual(launcherProgram('run', env, dir), { file: path.join(late, 'run') });
  } finally {
    forgetPrograms();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a setting that names a program by a path from no folder in particular is left as it is and refused in makersmcp\'s words, so no tool that reads it starts', { skip: posix }, () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'makersmcp-started-')));
  const here = process.cwd();
  try {
    fs.mkdirSync(path.join(dir, 'bin'));
    program(path.join(dir, 'bin'), 'chromium');
    process.chdir(dir);
    for (const value of ['bin/chromium', './bin/chromium', '../' + path.basename(dir) + '/bin/chromium']) {
      forgetPrograms();
      const env = kitEnvironment({ PATH: '/usr/bin:/bin', CHROME_PATH: value }, NO_PLACES, dir);
      assert.equal(env.CHROME_PATH, value, value);
      assert.deepEqual(settingProblems(env, [['CHROME_PATH']], dir), [
        `CHROME_PATH: ${value} is a path from no folder in particular, which a kit would read from the folder it starts in, so the kits that read CHROME_PATH cannot run it. Give the program's whole path, or its name on PATH.`,
      ], value);
    }
    // Its whole path is taken.
    const whole = path.join(dir, 'bin', 'chromium');
    assert.equal(kitEnvironment({ PATH: '/usr/bin:/bin', CHROME_PATH: whole }, NO_PLACES, dir).CHROME_PATH, whole);
  } finally {
    process.chdir(here);
    forgetPrograms();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// The system finds no file by the first two of these, nor by the last, while every released kit read a setting as path.resolve
// leaves it, and so found the program, and the ffprobe beside an ffmpeg, by each.
test('a whole path in a setting, or of a launcher, is read as path.resolve leaves it, so one with a slash at its end, or through a folder that is not there, names its file', { skip: posix }, () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'makersmcp-started-')));
  try {
    const at = name => path.join(dir, name);
    for (const name of ['chromium', 'ffmpeg', 'ffprobe']) program(dir, name);
    for (const written of [file => `${file}/`, file => `${file}/.`, file => `/${file}`, file => `${path.dirname(file)}/./${path.basename(file)}`, file => `${path.dirname(file)}/none/../${path.basename(file)}`]) {
      forgetPrograms();
      const given = { PATH: '', CHROME_PATH: written(at('chromium')), FFMPEG_PATH: written(at('ffmpeg')) };
      const env = kitEnvironment(given, NO_PLACES, dir);
      const label = JSON.stringify(given);
      for (const name of ['CHROME_PATH', 'LAUNCH_FILM_CHROME']) assert.equal(env[name], at('chromium'), `${label}: ${name}`);
      for (const name of ['FFMPEG_PATH', 'LAUNCH_FILM_FFMPEG']) assert.equal(env[name], at('ffmpeg'), `${label}: ${name}`);
      for (const name of ['FFPROBE_PATH', 'LAUNCH_FILM_FFPROBE']) assert.equal(env[name], at('ffprobe'), `${label}: ${name}`);
      for (const read of [given, env]) assert.deepEqual(settingProblems(read, [['CHROME_PATH'], ['FFMPEG_PATH']], dir), [], label);
      assert.deepEqual(launcherProgram(written(at('chromium')), { PATH: '' }, dir), { file: at('chromium') }, label);
    }
  } finally {
    forgetPrograms();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Off Windows the system goes up with a .. from where a link on the way leads, and path.resolve by the letters alone, so opt/current/../tools,
// with current a link to srv/releases/7, is srv/releases/tools to the one and opt/tools to the other. makersmcp 0.2.8 handed a setting on
// as it is written and started a launcher by it, and musicfit and easyfontkit read a setting as the system does.
test('a whole path with a .. after a link, in a setting or of a launcher, is taken as it is written where the system finds a file by it, and by its letters only where it finds none', { skip: posix }, () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'makersmcp-started-')));
  try {
    const release = path.join(dir, 'srv', 'releases', '7');
    fs.mkdirSync(release, { recursive: true });
    fs.mkdirSync(path.join(dir, 'opt'));
    fs.symlinkSync(release, path.join(dir, 'opt', 'current'));
    const system = path.join(dir, 'srv', 'releases', 'tools');
    const letters = path.join(dir, 'opt', 'tools');
    const written = name => `${dir}/opt/current/../tools/${name}`;
    for (const [there, taken] of [[[system], written], [[system, letters], written], [[letters], name => path.join(letters, name)]]) {
      for (const folder of [system, letters]) {
        fs.rmSync(folder, { recursive: true, force: true });
        if (!there.includes(folder)) continue;
        fs.mkdirSync(folder);
        for (const name of ['chromium', 'ffmpeg']) program(folder, name);
      }
      forgetPrograms();
      const given = { PATH: '', CHROME_PATH: written('chromium'), FFMPEG_PATH: written('ffmpeg') };
      const env = kitEnvironment(given, NO_PLACES, dir);
      const label = `programs in ${there.map(folder => path.relative(dir, folder)).join(' and ')}`;
      for (const name of ['CHROME_PATH', 'LAUNCH_FILM_CHROME']) assert.equal(env[name], taken('chromium'), `${label}: ${name}`);
      for (const name of ['FFMPEG_PATH', 'LAUNCH_FILM_FFMPEG']) assert.equal(env[name], taken('ffmpeg'), `${label}: ${name}`);
      for (const read of [given, env]) assert.deepEqual(settingProblems(read, [['CHROME_PATH'], ['FFMPEG_PATH']], dir), [], label);
      assert.deepEqual(launcherProgram(written('chromium'), { PATH: '' }, dir), { file: taken('chromium') }, label);
    }
  } finally {
    forgetPrograms();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// A program started by its bare name with no PATH at all was found in the system's own folders, as sh is.
test('with no PATH set at all a program is found in the system\'s own folders, /usr/bin and /bin, and with a PATH set to nothing in none', { skip: posix }, () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'makersmcp-started-')));
  try {
    forgetPrograms();
    const sh = ['/usr/bin/sh', '/bin/sh'].find(file => fs.existsSync(file));
    assert.equal(kitEnvironment({ CHROME_PATH: 'sh' }, NO_PLACES, dir).CHROME_PATH, sh);
    assert.deepEqual(launcherProgram('sh', {}, dir), { file: sh });
    assert.equal(kitEnvironment({ PATH: '', CHROME_PATH: 'sh' }, NO_PLACES, dir).CHROME_PATH, 'sh');
    assert.deepEqual(launcherProgram('sh', { PATH: '' }, dir), { words: 'The launcher sh is in no absolute folder of PATH, the only folders makersmcp looks in for it: give its whole path' });
  } finally {
    forgetPrograms();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// The PATH a kit gets holds PATH's absolute folders alone (wholePath), so a kit and every program it starts by a bare name, as a
// browser's wrapper script starts readlink, find none in the folder they start in: no ., no empty entry, no relative one, and
// /usr/bin and /bin where none is left; and so does the environment a job of LocalBackend starts the kit with.
test('the PATH a kit gets holds no ., empty or relative entry, only PATH\'s absolute folders', { skip: posix }, async () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'makersmcp-started-')));
  try {
    for (const [PATH, whole] of [['.:/usr/bin::rel:/bin:../x:', '/usr/bin:/bin'], [`${dir}:.`, dir], ['.', '/usr/bin:/bin'], ['', '/usr/bin:/bin']]) {
      forgetPrograms();
      const env = kitEnvironment({ PATH, HOME: '/h' }, NO_PLACES, dir);
      assert.equal(env.PATH, whole, PATH);
      assert.ok(env.PATH.split(':').every(entry => entry !== '' && path.isAbsolute(entry)), env.PATH);
      assert.equal(env.HOME, '/h');
    }
    forgetPrograms();
    assert.equal(kitEnvironment({ HOME: '/h' }, NO_PLACES, dir).PATH, '/usr/bin:/bin');
  } finally {
    forgetPrograms();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// taskkill, which stops a job's processes on Windows, is started by its whole path in System32 of %SystemRoot%, whatever the
// folder a job starts in holds, and so are both of makersmcp's calls of it, the job's and the supervisor's.
test('taskkill is started by its whole path, from System32 of %SystemRoot%, by the job and by its supervisor', () => {
  assert.equal(taskkillFile({ SystemRoot: 'C:\\Windows' }), 'C:\\Windows\\System32\\taskkill.exe');
  assert.equal(taskkillFile({ SYSTEMROOT: 'D:\\WINNT', Path: '.;;C:\\Tools' }), 'D:\\WINNT\\System32\\taskkill.exe');
  assert.equal(taskkillFile({ windir: 'E:\\Windows' }), 'E:\\Windows\\System32\\taskkill.exe');
  // A SystemRoot that is not whole, or none, and no taskkill in an absolute folder of PATH: Windows's own place.
  for (const env of [{ SystemRoot: 'Windows', Path: '.;;tools' }, { Path: '.;' }, {}]) assert.equal(taskkillFile(env), 'C:\\Windows\\System32\\taskkill.exe', JSON.stringify(env));
  assert.deepEqual(treeKillCommand(123, { SystemRoot: 'C:\\Windows' }), ['C:\\Windows\\System32\\taskkill.exe', ['/pid', '123', '/T', '/F']]);
  for (const file of ['jobs.js', 'supervise.js']) {
    const code = readFileSync(new URL(`../dist/${file}`, import.meta.url), 'utf8');
    assert.doesNotMatch(code, /spawn(Sync)?\(\s*['"]taskkill/, file);
    assert.match(code, /treeKillCommand\(/, file);
  }
});

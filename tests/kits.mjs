// The kit definitions in kits/ against the kits themselves. Every kit is a dependency, and
// the bounds of every number are tried with each kit's own parser, so a schema never offers
// a value the kit refuses. MAKERSMCP_KIT_PATHS runs a kit's checkout instead of its package,
// the way the CLI takes it, like MAKERSMCP_KIT_PATHS=musicfit=../musicfit npm test.
// npm test runs these tests in parts side by side (SECONDS below), and node --test tests/kits.mjs all of them, one after another.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs, { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import nodeTest, { mock } from 'node:test';
import { fileURLToPath } from 'node:url';
import threads from 'node:worker_threads';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { buildCommand, createMcpServer, describeSetup, JUDGE_MS, JUDGES_AT_ONCE, judgesRunning, kitRefusal, LocalBackend, loadKitDefinitions, REFUSAL_MOST, resolveKit, resultFacts, unjudgedWords, validateKitDefinition } from '../dist/server.js';
import { impureWords, JUDGE_GONE_MS, JUDGE_MEMORY_MOST, unloadedWords, wordlessWords } from '../dist/judge.js';
import { findChrome, kitEnvironment, settingProblems, settingsRead, setupReport } from '../dist/setup.js';
import { shownRefusal } from '../dist/quoted.js';
import { flagWords, inParameterWords } from '../dist/texts.js';
import { shippedFolders } from './fixtures/shipped.mjs';

// One after another these tests took 883 of the 885 seconds of 0.2.10's publish run on GitHub, so npm test runs them in parts, each in a
// process of its own: tests/kits-1.test.mjs and the next load this file as ./kits.mjs?dealt, which runs none, and hand node:test the
// tests that `dealt` has for their number. The tests that took 10 seconds or more there, by how their names start, are dealt first, each
// to the part with the least so far, and then every other one as it comes, as a second, so each part's process deals them alike and each
// test runs in one part (tests/workflows.test.mjs holds that). Started by itself this file runs them all.
export const PARTS = 4;
export const SECONDS = {
  'a results folder that is a link takes the files of every tool\'s job': 262,
  'no value from outside a call stands on any command line': 252,
  'started with MAKERSMCP_OUT a link': 77,
  'a value a kit quotes in its refusal reaches no client': 36,
  'a results folder that is the user\'s own link': 33,
  'a seeded sample of values is judged by each kit': 24,
  'easyscreenshotkit: the installed kit judges each case': 22,
  'an out_dir that is a link in the results folder': 14,
  'the reframe and caption tools run through makersmcp': 12,
  'reframekit: the installed kit judges each case': 11,
};
export const dealt = [];
const alone = new URL(import.meta.url).search === '';
const load = Array(PARTS).fill(0);
function deal(seconds) {
  const least = load.indexOf(Math.min(...load));
  load[least] += seconds;
  return least + 1;
}
const long = Object.entries(SECONDS).map(([start, seconds]) => [start, deal(seconds)]);
function test(name, ...rest) {
  dealt.push({ name, part: long.find(([start]) => name.startsWith(start))?.[1] ?? deal(1), its: [name, ...rest] });
  if (alone) nodeTest(name, ...rest);
}

// The system's temporary folder by its real path: on a Mac it lies below /var, a link, and makersmcp names the folder files go to by its
// real path.
process.env.TMPDIR = realpathSync(os.tmpdir());

const kitPaths = Object.fromEntries((process.env.MAKERSMCP_KIT_PATHS ?? '').split(',').map(entry => entry.trim())
  .filter(entry => entry.includes('=')).map(entry => [entry.slice(0, entry.indexOf('=')), entry.slice(entry.indexOf('=') + 1)]));
const kits = loadKitDefinitions();
/**
 * The kits a tool runs that buildCommand is given as installed, as a backend has them: easybrandkit as installed here, which
 * launch-film's tools run from an address, and the fixture otherkit, which fakekit's fake_make runs. buildCommand refuses a call
 * that needs one not among them (usedKitWords).
 */
const USED_KITS = new Map([
  ['easybrandkit', resolveKit(kits.find(kit => kit.kit === 'easybrandkit'))],
  ['otherkit', { definition: JSON.parse(readFileSync(new URL('./fixtures/otherkit.json', import.meta.url), 'utf8')), dir: '/kits/otherkit', script: '/kits/otherkit/other.js', version: '1.2.3' }],
]);
const text = result => result.content.map(item => item.text).join('\n');
/** What a kit whose input is params reads in place of a command line: the object of the line buildCommand gives its stdin. */
const lineOf = built => JSON.parse(built.stdin);
/** Whether a params kit's line holds a member, like out for the folder it saves in or brand for the kit it is given. */
const member = (built, name) => Object.hasOwn(lineOf(built), name);
/** A RegExp source that matches the text as it is, like a path a test made, whatever it holds. */
const escapeRegExp = words => words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const hasFfmpeg = ['ffmpeg', 'ffprobe'].every(name => spawnSync(name, ['-version'], { stdio: 'ignore' }).status === 0);

// makersmcp gives a kit 2 s to judge a call (JUDGE_MS), past which the call goes on to its job here, once the judgement's worker is
// gone, and a service's Start refuses it.
// A judgement took about 0.2 s here, the longest of 300 0.7 s, at a load of 110 on 24 processors, and two in a whole run at that
// load ran past the 2 s (2026-12-22). So a test of what a kit says of a call before any job gives each judgement a minute, by
// kitRefusal's options or a backend's own, and no pass rests on how much else a machine has to do.
const NO_HURRY = { ms: 60_000 };
function judging(backend, judgement = NO_HURRY) {
  Object.assign(backend.judgement, judgement);
  return backend;
}

// A test waits for a real kit's job to its end, calling wait_for_job again while the job runs, so no pass rests on how fast this
// machine runs the kit: each call waits 40 s at most, well under the client's 60 s request timeout, which a wait as long as
// that timeout left no time to answer within, and a job still running after 15 more calls, 10 minutes, has hung. Here the
// longest such test, the reframe and caption tools', took about 14 s, and a call of it ran past 60 s while six other suites
// ran at a load average of 42 (2026-12-11).
async function ended(client, request) {
  let result = await client.callTool({ ...request, arguments: { ...request.arguments, wait_seconds: 40 } });
  for (let calls = 0; calls < 15 && resultFacts(result)?.status === 'running'; calls++) {
    result = await client.callTool({ name: 'wait_for_job', arguments: { job_id: resultFacts(result).job_id, wait_seconds: 40 } });
  }
  return result;
}

// A kit or a probe this file runs in a process of its own with spawnSync is ended after its timeout, 30 s to 120 s, only so that
// a hang fails the test instead of holding the run; no test here asserts a time, and each such test took at most about 4.1 s
// whole here (2026-12-11), so those bounds hold on a machine many times slower.

test('every kit in kits/ comes with makersmcp, and every other dependency is a library makersmcp uses', () => {
  const { dependencies } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  for (const kit of kits) assert.ok(dependencies[kit.package], `${kit.package} is not in the dependencies in package.json`);
  const others = Object.keys(dependencies).filter(name => !kits.some(kit => kit.package === name)).sort();
  assert.deepEqual(others, ['@modelcontextprotocol/sdk', 'zod'], 'a dependency that is no kit\'s: add its kit to kits/, or remove it');
});

test('every check tool says what its report is, so a kit error is not taken for a failed check', () => {
  for (const kit of kits) {
    for (const tool of kit.tools.filter(entry => entry.check)) assert.ok(tool.report, `${tool.name} has no report`);
  }
});

test('every number has its bounds, and every address an example with https://', () => {
  for (const kit of kits) {
    for (const tool of kit.tools) {
      for (const [name, param] of Object.entries(tool.params)) {
        if (param.type === 'integer' || param.type === 'number') {
          assert.ok(param.min !== undefined && param.max !== undefined, `${tool.name}.${name} needs min and max`);
        }
        if (param.type === 'url' || param.type === 'url_or_path') {
          assert.match(param.description, /https:\/\/\S+/, `${tool.name}.${name}`);
        }
      }
    }
  }
});

test('every tool that writes says it is destructive, as each deletes or replaces what an earlier run left in its folder, but one that saves only in a new or an empty folder', () => {
  // In MCP a tool that is not destructive only adds. An ownOnly tool replaces the earlier run once it has ended well, a tool with
  // replaces deletes those folders, and every other tool that writes saves its files over an earlier run's, but one with out.free
  // true, which saves only in a folder that is new or empty (tests/lists.test.mjs has a kit of such a tool). One with out.free "own"
  // replaces an earlier run of its own where out_dir names its folder.
  const listkit = JSON.parse(readFileSync(new URL('./fixtures/listkit.json', import.meta.url), 'utf8'));
  for (const kit of [...kits, listkit]) {
    for (const tool of kit.tools) {
      assert.equal(tool.destructive === true, tool.readOnly !== true && tool.out?.free !== true, `${tool.name} is ${tool.readOnly ? 'read only' : 'not read only'}`);
      if (tool.out?.replaces) assert.equal(tool.destructive, true, tool.name);
    }
  }
});

// One value each kit must refuse, as the call's arguments, to show the check tells a refusal at all.
const REFUSED = {
  easybrandkit: ['make_brand_kit', { timeout_seconds: 601 }],
  easyfontkit: ['make_font_kit', { timeout_seconds: 29 }],
  easyscreenshotkit: ['take_screenshots', { timeout_seconds: 901 }],
  musicfit: ['fit_music', { lufs: -4 }],
  'launch-film': ['check_video', { lufs: 0 }],
  reframekit: ['reframe_video', { lufs: -4 }],
  easycaptionkit: ['caption_video', { size: 21 }],
  voiceoverfit: ['clean_voice', { lufs: -4 }],
  easysfxkit: ['add_sound_effects', { level: 13 }],
  easycarouselkit: ['make_carousel', { sign: 'a'.repeat(41) }],
  easypresskit: ['make_press_kit', { as_of: '2027-02-30' }],
};

// What a value needs beside it before its kit takes it at all: reframekit's steady, how calmly the windows follow a focus, musicfit's
// video_sound a video, and easysfxkit's kinds, for none of them, a sound given by hand.
const GOES_WITH = { steady: { focus: ['2 280,180'] }, video_sound: { video: 'clip.mp4' }, kinds: { add: ['1 pop'] } };

// The kits with a dry run of their own, "dry-run": true, which checks every value before any work, and whether it needs ffmpeg:
// voiceoverfit looks for it before it reads its numbers. Every other kit's values are checked in this process by the kit's own
// build(readObject()), which it exports, as it checks them before any work (design D2 of the I2 train): no kit gets a dry run
// for the tests.
const DRY_RUNS = { reframekit: false, easycaptionkit: false, voiceoverfit: true };

/** What a tool needs beside its required parameters before its kit takes a call at all: one of two or more, which no schema says. */
function neededWith(tool, input = {}) {
  if (tool.name === 'fit_voice') return { cues: '0' };
  if (tool.name === 'make_carousel' && input.outline === undefined && input.carousel === undefined) return { outline: '# Find the leak' };
  return {};
}

/**
 * A call as makersmcp builds it for a check of its values: each required parameter the input leaves out is given a value of its
 * kind, an address, an enum's first value, a length of 30 for fit_music, or a file of its name that is gone again before the kit
 * reads the line, as the checks read no file; voiceoverfit's fit needs cues to plan by, and easycarouselkit words or an earlier
 * carousel (neededWith). The line buildCommand gives, as an
 * object, and the placeholders' paths. `installed` are the kits buildCommand is given, the used ones by default.
 */
function checkedCall(tool, input, folder, installed = USED_KITS) {
  const call = { ...neededWith(tool, input), ...input };
  const placeholders = [];
  for (const [name, param] of Object.entries(tool.params)) {
    if (!param.required || call[name] !== undefined) continue;
    if (param.type === 'url' || param.type === 'url_or_path') call[name] = 'https://example.com';
    else if (param.type === 'enum') call[name] = param.values[0];
    else if (param.type === 'string') call[name] = '30';
    else {
      call[name] = `no-${name}`;
      placeholders.push(path.join(folder, call[name]));
    }
  }
  for (const file of placeholders) writeFileSync(file, '');
  let command;
  try {
    command = buildCommand(tool, call, { baseDir: folder, installed });
  } finally {
    for (const file of placeholders) rmSync(file, { force: true });
  }
  assert.deepEqual(command.args, ['--params', '-'], tool.name);
  return JSON.parse(command.stdin);
}

/**
 * The kit's own check of the line makersmcp gives it, in this process: build(readObject(object)) of the script makersmcp runs, as
 * the kit makes every check of a value there before any work. `ran` tells whether the kit took the call; a refusal is what it
 * throws, the words a run would end with.
 */
function objectBuild(installed, tool, input, folder) {
  return builtObject(installed, checkedCall(tool, input, folder));
}

function builtObject(installed, object) {
  const { readObject, build } = createRequire(import.meta.url)(installed.script);
  try {
    build(readObject(object));
    return { ran: true, result: { status: 0, stderr: '', stdout: '' } };
  } catch (error) {
    return { ran: false, result: { status: error.exitCode ?? 2, stderr: String(error.message), stdout: '' } };
  }
}

const SUPERVISE = fileURLToPath(new URL('../dist/supervise.js', import.meta.url));

/**
 * A params kit's dry run as makersmcp starts the kit: the call built by buildCommand, with every check it makes (checkedCall), and
 * its line handed to the kit by the supervisor, with "dry-run" added, which makersmcp never sends. A dry run takes a file that is not
 * there yet: voiceoverfit checks its numbers before it reads the voice, reframekit and easycaptionkit read no file. `ran` tells from
 * the run whether the kit took the call: each ends a dry run with 0, and a refused value with 2. The supervisor's stdin stays open
 * until the kit has ended, as its end is the stop.
 */
async function paramsDryRun(installed, tool, input, folder) {
  return dryRunObject(installed, checkedCall(tool, input, folder), folder);
}

async function dryRunObject(installed, object, folder) {
  const line = JSON.stringify({ ...object, 'dry-run': true });
  const kit = spawn(process.execPath, [SUPERVISE, installed.script, '--params', '-'], { cwd: folder, stdio: ['pipe', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
  let said = '';
  kit.stdout.on('data', chunk => { said += chunk; });
  kit.stderr.on('data', chunk => { said += chunk; });
  kit.stdin.write(`${line}\n`);
  // A kit that hangs is stopped after 60 s, so it fails the test instead of holding the run.
  const timer = setTimeout(() => kit.stdin.end(), 60_000);
  const status = await new Promise(resolve => kit.on('close', resolve));
  clearTimeout(timer);
  kit.stdin.end();
  return { ran: status === 0, result: { status, stderr: said, stdout: '' } };
}

function tinyVideo(folder) {
  const file = path.join(folder, 'tiny.mp4');
  if (existsSync(file)) return;
  const made = spawnSync('ffmpeg', [
    '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=160x90:rate=10:duration=1',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', file,
  ]);
  assert.equal(made.status, 0, String(made.stderr));
}

for (const kit of kits) {
  const installed = resolveKit(kit, kitPaths);

  // Every kit takes its call as one JSON object. A kit with a dry run of its own is started through the supervisor with the line
  // and "dry-run": true; voiceoverfit's needs ffmpeg here, as it checks for it before it reads its numbers. Any other kit's values
  // are checked by its own build(readObject()) in this process, which needs no program.
  const dry = Object.hasOwn(DRY_RUNS, kit.kit);
  test(`${kit.kit}: the kit takes every number at the bounds its tools offer`, { skip: DRY_RUNS[kit.kit] === true && !hasFfmpeg && 'its dry run needs ffmpeg' }, async () => {
    assert.ok(installed.script, `${kit.kit} cannot run here: ${installed.reason}`);
    assert.equal(kit.input, 'params', `${kit.kit} takes its call as a command line: give it a dry run or build(readObject()) here`);
    const folder = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kits-'));
    try {
      const run = (tool, input) => (dry ? paramsDryRun(installed, tool, input, folder) : objectBuild(installed, tool, input, folder));

      let tried = 0;
      for (const tool of kit.tools) {
        for (const [name, param] of Object.entries(tool.params)) {
          if (param.type !== 'integer' && param.type !== 'number') continue;
          for (const bound of [param.min, param.max].filter(value => value !== undefined)) {
            const outcome = await run(tool, { ...GOES_WITH[name], [name]: bound });
            tried++;
            assert.ok(outcome.ran, `${tool.name}.${name} ${bound}: the kit refused it:\n${outcome.result.stderr}${outcome.result.stdout}`);
          }
        }
      }
      const [refusedTool, refusedArgs] = REFUSED[kit.kit] ?? [];
      assert.ok(refusedTool, `${kit.kit} has no refused value in tests/kits.mjs: add one`);
      const refused = await run(kit.tools.find(tool => tool.name === refusedTool), refusedArgs);
      assert.equal(refused.ran, false, `${refusedTool} ${JSON.stringify(refusedArgs)} should be refused, so the check can tell`);
      assert.ok(tried > 0 || !kit.tools.some(tool => Object.values(tool.params).some(param => param.min !== undefined)), 'nothing was tried');
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
  // A value a tool names and its kit does not know, a place or a shape of a later release, would be offered and then refused. The
  // kits with a dry run are left out, as that starts a program for each value.
  if (!dry) test(`${kit.kit}: the kit takes each value its tools name for a parameter, and refuses another`, async () => {
    const folder = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kits-'));
    try {
      writeFileSync(path.join(folder, 'clip.mp4'), '');
      const run = (tool, input) => objectBuild(installed, tool, input, folder);
      for (const tool of kit.tools) {
        for (const [name, param] of Object.entries(tool.params).filter(([, { values }]) => values)) {
          for (const value of param.values) {
            const outcome = await run(tool, { ...GOES_WITH[name], [name]: param.type === 'list' ? [value] : value });
            assert.ok(outcome.ran, `${tool.name}.${name} ${value}: the kit refused it:\n${outcome.result.stderr}${outcome.result.stdout}`);
          }
          const other = structuredClone(tool);
          other.params[name].values.push('nosuchvalue');
          const outcome = await run(other, { ...GOES_WITH[name], [name]: param.type === 'list' ? ['nosuchvalue'] : 'nosuchvalue' });
          assert.equal(outcome.ran, false, `${tool.name}.${name}: the kit took nosuchvalue`);
        }
      }
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
}

/**
 * Items of the two given texts joined with commas into exactly `bytes` bytes, the longer first and as many of it as can be, as a
 * kit counts a list: each item and the comma after it, but the last's.
 */
function listOfBytes(bytes, short, long) {
  for (let many = Math.floor((bytes + 1) / (long.length + 1)); many >= 0; many--) {
    const rest = bytes + 1 - many * (long.length + 1);
    if (rest % (short.length + 1) === 0) return [...Array(many).fill(long), ...Array(rest / (short.length + 1)).fill(short)];
  }
  throw new Error(`no list of ${short} and ${long} makes ${bytes} bytes`);
}

/** Seconds joined with commas, then spaces, which a pattern of seconds and the kit take at an end, to exactly `bytes` bytes. */
const secondsOfBytes = (bytes, one) => {
  const many = Math.floor((bytes - one.length) / (one.length + 1));
  const text = `${one}${`,${one}`.repeat(many)}`;
  return text + ' '.repeat(bytes - text.length);
};

// For each parameter a kit file bounds with most, a value of exactly the bytes given that the kit takes but for its length: an
// address, a page's path, a selector, a language code, sizes, seconds, stretches, a time, places, each from the kit's own words for
// it. A list's bytes are its items joined with commas.
const AT_BOUND = {
  url: bytes => `https://example.com/${'a'.repeat(bytes - 20)}`,
  manifest: bytes => `https://example.com/${'a'.repeat(bytes - 20)}`,
  source: bytes => `https://example.com/${'a'.repeat(bytes - 20)}`,
  // A page's path for easyscreenshotkit, and the address the page will have for easypresskit.
  page: (bytes, kit) => (kit === 'easypresskit' ? `https://example.com/${'a'.repeat(bytes - 20)}` : [`/${'a'.repeat(bytes - 1)}`]),
  hide: bytes => [`.${'a'.repeat(bytes - 1)}`],
  // A size easyscreenshotkit takes, its scale written with as many zeros as make up the bytes.
  sizes: bytes => [`desktop@1.${'0'.repeat(bytes - 10)}`],
  background: bytes => `rgb(${'1'.repeat(bytes - 5)})`,
  // easycarouselkit and easypresskit read a language with the white space at its ends taken off.
  lang: (bytes, kit) => {
    if (['easycarouselkit', 'easypresskit'].includes(kit)) return `en${' '.repeat(bytes - 2)}`;
    let code = 'en';
    while (code.length + 9 <= bytes) code += '-abcdefgh';
    return bytes - code.length >= 3 ? `${code}-${'a'.repeat(bytes - code.length - 1)}` : `${code.slice(0, code.length - 9 + bytes - code.length)}${'-abcdefgh'.slice(0, 9)}`.slice(0, bytes);
  },
  cuts: bytes => secondsOfBytes(bytes, '1'),
  allow: bytes => secondsOfBytes(bytes, '1-2'),
  length: bytes => `${'0'.repeat(bytes - 2)}30`,
  hit: bytes => `${'0'.repeat(bytes - 2)}10`,
  drop: bytes => `${'0'.repeat(bytes - 2)}10`,
  for: (bytes, kit) => ({ reframekit: listOfBytes(bytes, 'reels', 'square'), easycaptionkit: listOfBytes(bytes, 'x', 'tiktok'), 'launch-film': listOfBytes(bytes, 'x', 'chrome'), easycarouselkit: listOfBytes(bytes, 'x', 'tiktok') })[kit],
  cues: bytes => secondsOfBytes(bytes, '1'),
  // One point of reframekit's focus, its second and its place, with as many spaces between them as make up the bytes.
  focus: bytes => [`2${' '.repeat(bytes - 8)}280,180`],
  font: units => 'a'.repeat(units),
  // One sound of easysfxkit's add, its second and its name, with as many spaces between them as make up the bytes, and its other
  // texts, which it trims.
  add: bytes => [`1${' '.repeat(bytes - 6)}click`],
  skip: units => `7${' '.repeat(units - 1)}`,
  look: units => `1${' '.repeat(units - 1)}`,
  kinds: bytes => listOfBytes(bytes, 'cuts', 'popups'),
  // A card, with empty lines for the rest of an outline's bytes; the other texts of easycarouselkit are read with the white space at
  // their ends taken off.
  outline: bytes => `# Find the leak${'\n'.repeat(bytes - 15)}`,
  color: units => `#1a6b45${' '.repeat(units - 7)}`,
  ground: units => `#ffffff${' '.repeat(units - 7)}`,
  ink: units => `#111111${' '.repeat(units - 7)}`,
  sign: units => `@tidewell${' '.repeat(units - 9)}`,
  // A stretch of a take, with the white space after its last time that voiceoverfit takes off.
  cut: bytes => [`1:05-1:12${' '.repeat(bytes - 9)}`],
  keep: bytes => [`0:30-0:45${' '.repeat(bytes - 9)}`],
  // The least easypresskit makes a kit of and tells the language of, and a release, with empty lines for the rest of a text's bytes; one of the page's own words,
  // a day and an hour, each with the white space at its ends taken off.
  press: bytes => `# One\n\nA light that opens with one screw.\n\n## Facts\n\n- Price: 89 euros${'\n'.repeat(bytes - 70)}`,
  release: bytes => `# One goes on sale\n\nIt is a light.${'\n'.repeat(bytes - 34)}`,
  labels: bytes => [`kit: Press room${' '.repeat(bytes - 15)}`],
  as_of: units => `2027-02-01${' '.repeat(units - 10)}`,
  embargo: units => `2099-03-03 08:00 Europe/Istanbul${' '.repeat(units - 32)}`,
};

// For each parameter a kit counts in UTF-16 code units (mostUnits), a value of exactly the units given outside ASCII that the kit
// takes, which a bound in bytes would refuse: a font's name of é, a time with no-break spaces after it, which the kit takes off.
const AT_BOUND_WIDE = {
  font: units => '\u00e9'.repeat(units),
  length: units => `30${'\u00a0'.repeat(units - 2)}`,
  hit: units => `10${'\u00a0'.repeat(units - 2)}`,
  drop: units => `10${'\u00a0'.repeat(units - 2)}`,
  skip: units => `7${'\u00a0'.repeat(units - 1)}`,
  look: units => `1${'\u00a0'.repeat(units - 1)}`,
  color: units => `#1a6b45${'\u00a0'.repeat(units - 7)}`,
  ground: units => `#ffffff${'\u00a0'.repeat(units - 7)}`,
  ink: units => `#111111${'\u00a0'.repeat(units - 7)}`,
  sign: units => `\u00e9${'\u00a0'.repeat(units - 1)}`,
  lang: units => `en${'\u00a0'.repeat(units - 2)}`,
  as_of: units => `2027-02-01${'\u00a0'.repeat(units - 10)}`,
  embargo: units => `2099-03-03 08:00 Europe/Istanbul${'\u00a0'.repeat(units - 32)}`,
};

// The parameters each kit file bounds, as each kit's reader bounds them before any work: a kit file that leaves one out fails here.
const BOUNDED = {
  easybrandkit: ['make_brand_kit.url'],
  easyfontkit: ['make_font_kit.url'],
  easyscreenshotkit: ['take_screenshots.url', 'take_screenshots.page', 'take_screenshots.sizes', 'take_screenshots.lang', 'take_screenshots.hide', 'record_demo_video.url', 'record_demo_video.page', 'record_demo_video.background', 'record_demo_video.lang', 'record_demo_video.hide', 'check_pwa_screenshots.manifest'],
  'launch-film': ['make_launch_film.url', 'plan_launch_film.url', 'make_launch_stills.source', 'make_launch_stills.for', 'check_video.cuts', 'check_video.allow'],
  musicfit: ['fit_music.length', 'fit_music.hit', 'fit_music.drop'],
  reframekit: ['reframe_video.for', 'reframe_video.focus', 'reframe_video.cuts', 'plan_reframe.for', 'plan_reframe.focus', 'plan_reframe.cuts', 'check_place_limits.for'],
  easycaptionkit: ['caption_video.for', 'caption_video.font', 'make_subtitles.for', 'make_subtitles.font'],
  voiceoverfit: ['fit_voice.cues', 'clean_voice.cut', 'clean_voice.keep'],
  easysfxkit: ['add_sound_effects.add', 'add_sound_effects.skip', 'add_sound_effects.kinds', 'plan_sound_effects.look', 'plan_sound_effects.add', 'plan_sound_effects.skip', 'plan_sound_effects.kinds'],
  easycarouselkit: ['make_carousel.outline', 'make_carousel.pictures', 'make_carousel.for', 'make_carousel.color', 'make_carousel.ground', 'make_carousel.ink', 'make_carousel.font', 'make_carousel.sign', 'make_carousel.lang'],
  easypresskit: ['make_press_kit.press', 'make_press_kit.release', 'make_press_kit.embargo', 'make_press_kit.files', 'make_press_kit.page', 'make_press_kit.lang', 'make_press_kit.labels', 'make_press_kit.as_of', 'check_press_page.url'],
};

/** Whether a kit file bounds a parameter's value: in bytes (most), in UTF-16 code units (mostUnits) or in items (mostItems). */
const boundedParam = param => param.most !== undefined || param.mostUnits !== undefined || param.mostItems !== undefined;

test('each kit file bounds the parameters its kit\'s reader bounds before any work', () => {
  assert.deepEqual(Object.keys(BOUNDED).sort(), kits.map(kit => kit.kit).sort());
  for (const kit of kits) {
    const bounded = kit.tools.flatMap(tool => Object.entries(tool.params).filter(([, param]) => boundedParam(param)).map(([name]) => `${tool.name}.${name}`));
    assert.deepEqual(bounded, BOUNDED[kit.kit], kit.kit);
  }
});

for (const kit of kits) {
  const installed = resolveKit(kit, kitPaths);
  const dry = Object.hasOwn(DRY_RUNS, kit.kit);
  const bounded = kit.tools.flatMap(tool => Object.entries(tool.params).filter(([, param]) => boundedParam(param)).map(([name, param]) => [tool, name, param]));
  if (!bounded.length) continue;
  // makersmcp refuses before anything starts a value past the bound the kit's own reader holds it to, and the schema says that
  // bound (kit lessons 5.12 and 7.6): at the bound the kit takes the value, one past it makersmcp and the kit refuse it.
  test(`${kit.kit}: the kit takes every text and list at the bounds its tools offer, and refuses one past them as makersmcp does`, { skip: DRY_RUNS[kit.kit] === true && !hasFfmpeg && 'its dry run needs ffmpeg' }, async () => {
    assert.ok(installed.script, `${kit.kit} cannot run here: ${installed.reason}`);
    const folder = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kits-'));
    // The folders a list of pictures names, which makersmcp looks for before the kit is asked.
    const folders = { easycarouselkit: 40, easypresskit: 60 }[kit.kit];
    if (folders) for (let i = 0; i <= folders; i++) mkdirSync(path.join(folder, `photos-${i}`));
    // The page's own words easypresskit lets a call write, each once, with the places it fills in one.
    const { WORDS } = kit.kit === 'easypresskit' ? createRequire(import.meta.url)(path.join(path.dirname(installed.script), 'lib', 'words.js')) : {};
    const label = i => { const all = Object.entries(WORDS.en); const [key, words] = all[i % all.length]; return `${key}: ${words}`; };
    const kitRun = object => (dry ? dryRunObject(installed, object, folder) : builtObject(installed, object));
    try {
      for (const [tool, name, param] of bounded) {
        const member = param.flag ? param.flag.slice(2) : Object.keys(tool.stdin).find(key => tool.stdin[key] === `{${name}}`);
        const cases = [];
        if (param.most !== undefined) {
          const make = AT_BOUND[name];
          assert.ok(make, `${tool.name}.${name}: give a value at its bound in AT_BOUND`);
          const at = make(param.most, kit.kit);
          const past = make(param.most + 1, kit.kit);
          const size = value => (Array.isArray(value) && param.type === 'list' ? value.join(',') : Array.isArray(value) ? value[0] : value);
          assert.equal(Buffer.byteLength(size(at)), param.most, `${tool.name}.${name} at its bound`);
          assert.equal(Buffer.byteLength(size(past)), param.most + 1, `${tool.name}.${name} past its bound`);
          cases.push([`${param.most} bytes`, at, past, new RegExp(`^${name}: ${kit.kit} takes at most ${param.most.toLocaleString('en-US')} bytes`)]);
        }
        if (param.mostInFull) {
          // The address written in full, as the kit writes it before it holds it to its bound: 1,000 ü after the host, each
          // %C3%BC there, 6 bytes for its 2, so the address is 4,192 bytes as given at the bound and 8,192 so.
          const inFull = bytes => `https://example.com/${'\u00fc'.repeat(1000)}${'a'.repeat(bytes - 6020)}`;
          const at = inFull(param.most);
          const past = inFull(param.most + 1);
          assert.deepEqual([Buffer.byteLength(new URL(at).href), Buffer.byteLength(at)], [param.most, param.most - 4000], `${tool.name}.${name} at its bound written in full`);
          const many = count => count.toLocaleString('en-US');
          cases.push([`${param.most} bytes written in full`, at, past, new RegExp(`^${name}: ${kit.kit} takes at most ${many(param.most)} bytes here, and was given ${many(param.most - 3999)}, and ${many(param.most + 1)} written in full as a web address, with its scheme and percent-encoding\\.$`)]);
        }
        if (param.mostUnits !== undefined) {
          // Counted as the kit counts it, in UTF-16 code units, and as it reads a name where it does (mostUnitsUnquoted): white space
          // and a quote mark at each end are not counted there. A value outside ASCII at the bound is taken by both.
          const said = new RegExp(`^${name}: ${kit.kit} takes at most ${param.mostUnits.toLocaleString('en-US')} characters here, as UTF-16 counts them${param.mostUnitsUnquoted ? ', without the white space and a quote mark at each end' : ''}, and was given ${(param.mostUnits + 1).toLocaleString('en-US')}\\.$`);
          for (const [label, make] of [['', AT_BOUND[name]], [' outside ASCII', AT_BOUND_WIDE[name]]]) {
            assert.ok(make, `${tool.name}.${name}: give a value at its bound in AT_BOUND and AT_BOUND_WIDE`);
            const at = make(param.mostUnits, kit.kit);
            const past = make(param.mostUnits + 1, kit.kit);
            assert.equal(at.length, param.mostUnits, `${tool.name}.${name} at its bound${label}`);
            assert.equal(past.length, param.mostUnits + 1, `${tool.name}.${name} past its bound${label}`);
            cases.push([`${param.mostUnits} UTF-16 code units${label}`, at, past, said]);
          }
          if (param.mostUnitsUnquoted) {
            const make = AT_BOUND[name];
            cases.push([`${param.mostUnits} UTF-16 code units in quotes, white space at each end`, ` "${make(param.mostUnits)}"\t`, ` '${make(param.mostUnits + 1)}'\t`, said]);
          }
        }
        if (param.mostItems !== undefined) {
          // A page's path and a selector may be the same many times over; each point of a focus, each sound and each stretch of a take
          // has a second of its own.
          const one = i => ({ page: '/a', focus: `${i / 10} 280,180`, add: `${i / 10} click`, cut: `${2 * i}-${2 * i + 1}`, keep: `${2 * i}-${2 * i + 1}`, pictures: `photos-${i}`, files: `photos-${i}`, ...(name === 'labels' ? { labels: label(i) } : {}) })[name] ?? '.a';
          const items = count => Array.from({ length: count }, (_, i) => one(i));
          cases.push([`${param.mostItems} items`, items(param.mostItems), items(param.mostItems + 1), new RegExp(`^${name}: ${kit.kit} takes at most ${param.mostItems.toLocaleString('en-US')} items here, and was given ${(param.mostItems + 1).toLocaleString('en-US')}\\.$`)]);
        }
        for (const [label, at, past, said] of cases) {
          const object = checkedCall(tool, { [name]: at }, folder);
          const taken = await kitRun(object);
          assert.ok(taken.ran, `${tool.name}.${name} at ${label}: the kit refused it:\n${taken.result.stderr}`);
          const installedKits = new Map([[kit.kit, { definition: kit, dir: '', script: '', version: '' }]]);
          assert.throws(() => buildCommand(tool, { ...requiredOf(tool), [name]: past }, { baseDir: folder, installed: installedKits }), error => said.test(error.message), `${tool.name}.${name} past ${label}`);
          const refused = await kitRun({ ...object, [member]: param.type === 'list' ? past.join(',') : past });
          assert.equal(refused.ran, false, `${tool.name}.${name} past ${label}: the kit took it, so makersmcp's bound is below the kit's`);
        }
      }
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
}

// Values written by hand at and past each bound a kit counts its own way, apart from the kit files' fields, which the parity test
// above builds its cases from: what the kit takes, makersmcp takes, and what it refuses, both refuse. So a change of a field's kind,
// mostUnits for most, mostUnitsUnquoted or mostInFull left out, fails here alone. ❤ is one UTF-16 code unit, an emoji past U+FFFF
// two, and a flag four.
const BOUND_CASES = {
  easycaptionkit: [
    ['caption_video', 'font', '\u00e9'.repeat(100), true],
    ['caption_video', 'font', ` "${'\u00e9'.repeat(100)}"\t`, true],
    ['caption_video', 'font', `${'\u2764'.repeat(98)}\u{1F600}`, true],
    ['caption_video', 'font', `${'\u2764'.repeat(99)}\u{1F600}`, false],
    ['caption_video', 'font', `${'a'.repeat(96)}\u{1F1F9}\u{1F1F7}`, true],
    ['caption_video', 'font', `${'a'.repeat(97)}\u{1F1F9}\u{1F1F7}`, false],
    ['make_subtitles', 'font', '\u00e9'.repeat(101), false],
  ],
  musicfit: [
    ['fit_music', 'length', `30${'\u00a0'.repeat(98)}`, true],
    ['fit_music', 'length', `30${'\u00a0'.repeat(99)}`, false],
  ],
  'launch-film': [
    ['plan_launch_film', 'url', `https://example.com/${'\u00fc'.repeat(1000)}${'a'.repeat(2172)}`, true],
    ['plan_launch_film', 'url', `https://example.com/${'\u00fc'.repeat(1000)}${'a'.repeat(2173)}`, false],
    ['make_launch_stills', 'source', `https://example.com/${'\u00fc'.repeat(3000)}`, false],
  ],
  voiceoverfit: [
    ['fit_voice', 'cues', `${'1,'.repeat(524287)}1 `, true],
    ['fit_voice', 'cues', `${'1,'.repeat(524288)}1`, false],
  ],
  easycarouselkit: [
    ['make_carousel', 'font', '\u00e9'.repeat(100), true],
    ['make_carousel', 'font', ` "${'\u00e9'.repeat(100)}"\t`, true],
    ['make_carousel', 'font', '\u00e9'.repeat(101), false],
    // The outline is counted in bytes, an 'a' and a space as one each and a no-break space as two.
    ['make_carousel', 'outline', `# a\n${' '.repeat(65532)}`, true],
    ['make_carousel', 'outline', `# a\n${'\u00a0'.repeat(32767)}`, false],
    // The bytes of a list, its commas among them, however often a place is named: 512 of one byte are 1,023, and 513 are 1,025.
    ['make_carousel', 'for', Array(512).fill('x'), true],
    ['make_carousel', 'for', Array(513).fill('x'), false],
    ['make_carousel', 'sign', `${'\u{1F600}'.repeat(40)}${' '.repeat(944)}`, true],
    ['make_carousel', 'sign', `${'\u{1F600}'.repeat(40)}${' '.repeat(945)}`, false],
  ],
};

for (const [name, cases] of Object.entries(BOUND_CASES)) {
  const kit = kits.find(entry => entry.kit === name);
  const installed = resolveKit(kit, kitPaths);
  const dry = Object.hasOwn(DRY_RUNS, kit.kit);
  test(`${name}: values written by hand at and past the bounds it counts its own way are taken and refused by makersmcp as by the kit`, { skip: DRY_RUNS[kit.kit] === true && !hasFfmpeg && 'its dry run needs ffmpeg' }, async () => {
    assert.ok(installed.script, `${name} cannot run here: ${installed.reason}`);
    const folder = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kits-'));
    const withKit = new Map([...USED_KITS, [kit.kit, { definition: kit, dir: '', script: '', version: '' }]]);
    try {
      for (const [toolName, param, value, takes] of cases) {
        const tool = kit.tools.find(entry => entry.name === toolName);
        const label = `${toolName}.${param} ${JSON.stringify(value.slice(0, 12))}, ${Buffer.byteLength(String(value))} bytes, ${String(value).length} units`;
        let object;
        try {
          object = checkedCall(tool, { [param]: value }, folder, withKit);
        } catch (error) {
          assert.equal(takes, false, `${label}: makersmcp refused it: ${error.message}`);
          assert.match(error.message, new RegExp(`^${param}: ${name} takes at most`), label);
        }
        assert.equal(object !== undefined, takes, `${label}: makersmcp ${takes ? 'refused' : 'took'} it`);
        const member = tool.params[param].flag ? tool.params[param].flag.slice(2) : param;
        const run = await (dry ? dryRunObject(installed, object ?? { ...checkedCall(tool, {}, folder, withKit), [member]: value }, folder) : builtObject(installed, object ?? { ...checkedCall(tool, {}, folder, withKit), [member]: value }));
        assert.equal(run.ran, takes, `${label}: the kit ${takes ? 'refused' : 'took'} it:\n${run.result.stderr}`);
      }
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
}

// The installed kit judges each call before a job starts (src/judge.ts): its own build(readObject()) in a worker thread, with the
// parameters buildCommand writes. Each case is [tool, param, value, takes, the call's other values], written by hand, takes the
// kit's own answer before any work, from its build or from the checks its work makes before it starts, from the three rounds of
// rules this replaced. makersmcp's answer equals the kit's build's word for word, the kit's words with its flags written as the
// tool's arguments and each control, format character and default ignorable code point as its escape (shownRefusal), on the
// hosted path, kitRefusal as a service's
// Start calls it, and on this machine's, through LocalBackend.
const caseKey = (tool, param, value, others = {}) => `${tool}.${param} ${JSON.stringify(value)}${Object.keys(others).length ? ` with ${JSON.stringify(others)}` : ''}`;
/** A host of 64 letters outside ASCII, and a page of 8,150 dots in its host, which the kit's own loop finds the end of. */
const CJK_LABEL = '\u{6f22}'.repeat(64);
const DOTS_PAGE = `http://a${'.'.repeat(8150)}b:4000/`;
const LABELS_PAGE = `https://${Array(130).fill('\u{6f22}').join('.')}.com/x`;
const JUDGE_CASES = {
  easybrandkit: [
    ['make_brand_kit', 'url', 'https://acme.com/pricing', true],
    ['make_brand_kit', 'url', 'https://localhost:3000/', true],
    ['make_brand_kit', 'url', 'https://xn--bcher-kva.example/', true],
    ['make_brand_kit', 'url', 'https://:80', false],
    ['make_brand_kit', 'url', 'https://xn--zz.com/', false],
    ['make_brand_kit', 'url', 'https://xn--a-.com/', false],
    ['make_brand_kit', 'url', 'https://%00.com/', false],
  ],
  easyfontkit: [
    ['make_font_kit', 'url', 'https://acme.com', true],
    ['make_font_kit', 'url', 'http://127.0.0.1:8080/', true],
    ['make_font_kit', 'url', 'https://:80', false],
    ['make_font_kit', 'url', 'https://%00.com/', false],
  ],
  easyscreenshotkit: [
    ['take_screenshots', 'url', 'https://localhost:3000/#/app', true],
    ['take_screenshots', 'url', 'https://:80', false],
    ['record_demo_video', 'url', 'https://%00.com/', false],
    ['check_pwa_screenshots', 'manifest', 'https://acme.com/manifest.json', true],
    ['check_pwa_screenshots', 'manifest', 'https://:80/manifest.json', false],
    ['take_screenshots', 'lang', 'pt-BR', true],
    ['take_screenshots', 'lang', 'zh-Hant-TW', true],
    ['take_screenshots', 'lang', 'english', false],
    ['record_demo_video', 'lang', 'de_DE', false],
    ['take_screenshots', 'lang', ' de', false],
    ['take_screenshots', 'sizes', ['desktop', ' Mobile ', 'full'], true],
    ['take_screenshots', 'sizes', ['1280X720@2x', 'iphone@3'], true],
    ['take_screenshots', 'sizes', ['desktop', 'desktop@2'], false],
    ['take_screenshots', 'sizes', ['full', 'full@2'], false],
    ['take_screenshots', 'sizes', ['0800x0600', '800x600'], false],
    ['take_screenshots', 'sizes', ['200x720'], false],
    ['take_screenshots', 'sizes', ['desktop@4.5'], false],
    ['take_screenshots', 'sizes', ['tablet'], false],
    ['take_screenshots', 'sizes', [' '], false],
    ['take_screenshots', 'hide', ['.promo', '#cookie > .bar', 'a[href="/x"]'], true],
    ['record_demo_video', 'hide', ['.a {'], false],
    ['take_screenshots', 'hide', ['a;b'], false],
    ['take_screenshots', 'hide', ['@media'], false],
    ['take_screenshots', 'hide', ['/* x */ .a'], false],
    ['take_screenshots', 'hide', ['"a'], false],
    ['take_screenshots', 'hide', [':not(.a'], false],
    ['take_screenshots', 'hide', ['.a)'], false],
    ['take_screenshots', 'hide', ['a\\'], false],
    ['take_screenshots', 'hide', ['.a\u0001b'], false],
    ['record_demo_video', 'steps', 'steps.yaml', true],
    ['record_demo_video', 'steps', 'steps.yaml', false, { page: ['/pricing'] }],
    ['record_demo_video', 'steps', 'steps.yaml', false, { pages: 2 }],
    ['take_screenshots', 'page', ['/pricing', '#/plants', 'https://www.acme.com/a', 'about'], true, { url: 'https://acme.com/de/' }],
    ['take_screenshots', 'page', ['http://localhost:4000/about'], true, { url: 'http://127.0.0.1:4000/' }],
    ['take_screenshots', 'page', ['http://localhost:4001/about'], false, { url: 'http://127.0.0.1:4000/' }],
    ['take_screenshots', 'page', ['https://other.example.com/x'], false, { url: 'https://acme.com' }],
    ['record_demo_video', 'page', ['//other.example.com/x'], false, { url: 'https://acme.com' }],
    ['take_screenshots', 'page', ['mailto:team@acme.com'], false, { url: 'https://acme.com' }],
    ['take_screenshots', 'page', ['/\t/other.example.com/x'], false, { url: 'https://acme.com' }],
    // A page with the home page's own scheme and no slashes is read from the home page, as the URL parser reads it.
    ['take_screenshots', 'page', ['https:pricing'], true, { url: 'https://acme.com' }],
    ['take_screenshots', 'page', ['https:/pricing'], true, { url: 'https://acme.com' }],
    ['record_demo_video', 'page', ['HTTPS:/pricing'], true, { url: 'https://acme.com' }],
    ['take_screenshots', 'page', ['https:'], true, { url: 'https://acme.com' }],
    ['take_screenshots', 'page', ['https:?q'], true, { url: 'https://acme.com' }],
    ['take_screenshots', 'page', ['https:#/x'], true, { url: 'https://acme.com' }],
    ['take_screenshots', 'page', ['http:pricing'], true, { url: 'http://acme.com' }],
    // A page whose host no address of the site has, which makersmcp does not parse: a label of 64 letters outside ASCII or of 70
    // written xn--, or 130 labels outside ASCII.
    ['take_screenshots', 'page', [`https://${CJK_LABEL}.com/x`], false, { url: 'https://acme.com' }],
    ['take_screenshots', 'page', [`https://xn--${'a'.repeat(66)}.com/x`], false, { url: 'https://acme.com' }],
    ['take_screenshots', 'page', [LABELS_PAGE], false, { url: 'https://acme.com' }],
    ['record_demo_video', 'page', [`//${CJK_LABEL}.com/x`], false, { url: 'https://acme.com' }],
    // A C0 control before a page, which the URL parser leaves out, and a host of dots.
    ['take_screenshots', 'page', ['\u{1}//other.example.com/x'], false, { url: 'https://acme.com' }],
    ['take_screenshots', 'page', ['\u{1}/pricing'], true, { url: 'https://acme.com' }],
    ['take_screenshots', 'page', ['\u{1f}https://other.example.com/x'], false, { url: 'https://acme.com' }],
    ['take_screenshots', 'page', [DOTS_PAGE], false, { url: 'http://127.0.0.1:4000/' }],
    // The site's host as the kit's words write it, with characters a host keeps that Markdown reads.
    ['take_screenshots', 'page', ['https://other.example.com/x'], false, { url: 'https://a`b*c_d.com/' }],
    ['take_screenshots', 'url', 'https://acme.com/\0', false],
    ['record_demo_video', 'background', 'backdrop.png', true],
    ['record_demo_video', 'background', 'backdrop.bmp', false],
    ['record_demo_video', 'background', './pictures', false],
    ['record_demo_video', 'background', 'shot.png', false],
    ['record_demo_video', 'background', '#0f172a', true],
    ['record_demo_video', 'background', '#000, rgb(1, 2, 3), navy', true],
    ['record_demo_video', 'background', 'inherit', false],
    ['record_demo_video', 'background', 'red, unset', false],
    // A picture named with a slash or a dot after it, which the kit gets resolved; one with white space after its name, beside a
    // folder of the name with it, which the kit reads without it (lib/compose.js); and a file named so beside a folder named
    // without it, which the kit reads as that folder once its work has started.
    ['record_demo_video', 'background', 'backdrop.png/', true],
    ['record_demo_video', 'background', 'backdrop.png/.', true],
    ['record_demo_video', 'background', 'f.png ', true],
    ['record_demo_video', 'background', 'g.png ', false],
  ],
  'launch-film': [
    ['plan_launch_film', 'url', 'https://linear.app', true],
    ['make_launch_film', 'url', 'http://127.0.0.1:8080/', true],
    ['plan_launch_film', 'url', 'https://b\u00fccher.de/', true],
    ['plan_launch_film', 'url', 'https://localhost:3000/', false],
    ['make_launch_film', 'url', 'https://[::1]/', false],
    ['plan_launch_film', 'url', 'https://acme/', false],
    ['plan_launch_film', 'url', 'https://:80', false],
    ['make_launch_stills', 'source', 'https://linear.app', true],
    ['make_launch_stills', 'source', 'https://localhost/', false],
    ['make_launch_stills', 'source', 'https://localhost/film.json', false],
    ['plan_launch_film', 'url', 'https://localhost./', true],
    ['plan_launch_film', 'url', 'https://acme.com/\0', false],
    ['check_video', 'expect', '1920x1080@30', true],
    ['check_video', 'expect', '1920 \u00d7 1080', true],
    ['check_video', 'expect', '@29.97', true],
    ['check_video', 'expect', '0x1080@30', false],
    ['check_video', 'expect', '1920x1080@0', false],
    ['check_video', 'expect', '1920x', false],
    ['check_video', 'seconds', '30', true],
    ['check_video', 'seconds', ' 28 - 32 ', true],
    ['check_video', 'seconds', '30s', false],
    ['check_video', 'allow', '27-30, 0-0.5', true],
    ['check_video', 'allow', '27-30,,', true],
    ['check_video', 'allow', '27', false],
  ],
  musicfit: [
    ['fit_music', 'length', '29.333', true],
    ['fit_music', 'length', '1:05', true],
    ['fit_music', 'length', '960f', true],
    ['fit_music', 'length', '0.5', false],
    ['fit_music', 'length', '3601', false],
    ['fit_music', 'length', '1:00:00', false],
    ['fit_music', 'length', 'half a minute', false],
    ['fit_music', 'length', '960f', true, { video: 'clip.mp4' }],
    ['fit_music', 'length', '120000f', true, { video: 'clip.mp4' }],
    ['fit_music', 'length', '120000f', false, { fps: 30 }],
    ['fit_music', 'hit', '24', true, { length: '30' }],
    ['fit_music', 'hit', '29.6', false, { length: '30' }],
    ['fit_music', 'hit', '31', false, { length: '30' }],
    ['fit_music', 'drop', '41.3s', true],
    ['fit_music', 'drop', 'x', false],
    ['fit_music', 'video_sound', 'drop', true, { video: 'clip.mp4' }],
    ['fit_music', 'video_sound', 'drop', false],
    ['fit_music', 'video_sound', 'keep', false, { video: '' }],
    ['fit_music', 'length', '0.5', false, { hit: '' }],
    ['fit_music', 'length', '0f', false, { video: 'clip.mp4' }],
    ['fit_music', 'length', '0.5', false, { video: 'clip.mp4', hit: '10f' }],
    ['fit_music', 'length', '3601', false, { video: 'clip.mp4', drop: '10f' }],
    ['fit_music', 'hit', '31', false, { video: 'clip.mp4', length: '30', drop: '10f' }],
    ['fit_music', 'hit', '10', true, { video: 'clip.mp4', length: '1000f' }],
    ['fit_music', 'hit', '999f', true, { video: 'clip.mp4', length: '1000f' }],
    // Frames beside a video with no fps that no rate musicfit reads takes, a rate written to three places (fpsText), 0.001 fps
    // and up: a length of 72000f is an hour at 20 fps and more beyond, so a hit at 3600 s or 4 frames before its end leaves no
    // half second at any rate, and nor does a hit at the length's own frame.
    ['fit_music', 'hit', '3600', false, { video: 'clip.mp4', length: '72000f' }],
    ['fit_music', 'hit', '1000f', false, { video: 'clip.mp4', length: '1000f' }],
    ['fit_music', 'hit', '71996f', false, { video: 'clip.mp4', length: '72000f' }],
    ['fit_music', 'length', '900f', true, { fps: '30000/1001' }],
    ['fit_music', 'length', '108000f', false, { fps: '30000/1001' }],
    ['fit_music', 'length', '960f', true, { fps: '' }],
    // A length of 1f is a second or more only at 1 fps or less, too short for a hit at 1000 s, which needs 0.0009995 fps or
    // less, or one at 3599.5 s, which needs 1/3600 fps; and 0.0001f is a second only at 0.0001 fps: no rate musicfit reads.
    ['fit_music', 'hit', '1000', false, { video: 'clip.mp4', length: '1f' }],
    ['fit_music', 'length', '0.0001f', false, { video: 'clip.mp4' }],
    ['fit_music', 'hit', '3599.5', false, { video: 'clip.mp4', length: '1f' }],
    // Frames beside a video with no fps that some rate takes and a video of 30 fps refuses: 20f is 0.67 s there and a second or
    // more at 20 fps or less, and a hit at 895f is 29.83 s there, past half a second before the end of 30 s, and leaves that
    // half second at 30.339 fps or more.
    ['fit_music', 'length', '20f', false, { video: 'clip.mp4' }],
    ['fit_music', 'hit', '895f', false, { video: 'clip.mp4', length: '30' }],
  ],
  reframekit: [
    ['reframe_video', 'pad', 'blur', true],
    ['reframe_video', 'pad', ' #0F172A ', true],
    ['plan_reframe', 'pad', '0f172a', true],
    ['reframe_video', 'pad', '#abc', true],
    ['reframe_video', 'pad', 'abc', false],
    ['reframe_video', 'pad', 'purple', false],
    ['reframe_video', 'pad', 'brand', false],
    ['reframe_video', 'pad', 'brand', true, { brand: 'K' }],
    ['reframe_video', 'pad', 'brand', false, { brand: '' }],
    ['reframe_video', 'seconds', '1:00:00', true],
    ['plan_reframe', 'seconds', '0.5', false],
    ['reframe_video', 'seconds', '12:00:01', false],
    ['reframe_video', 'seconds', '1:75', false],
    // reframekit rounds a time to the millisecond before it holds it to its range.
    ['reframe_video', 'seconds', '0.9995', true],
    ['reframe_video', 'seconds', 0.9995, true],
    ['reframe_video', 'seconds', '0:00:00.9995', true],
    ['reframe_video', 'seconds', '0.9994', false],
    ['reframe_video', 'seconds', '43200.0004', true],
    ['plan_reframe', 'seconds', '12:00:00.0004', true],
    ['reframe_video', 'seconds', '43200.0005', false],
    // The part of a video, in seconds or as a player shows its times; `to` is where it ends, half a second after `from` at least.
    ['reframe_video', 'from', '12:30', true],
    ['reframe_video', 'from', 750, true],
    ['reframe_video', 'from', 'the goal', false],
    ['plan_reframe', 'to', '1:02:05.5', true, { from: '1:02:00' }],
    ['plan_reframe', 'to', '45', false, { from: '12:30' }],
    ['reframe_video', 'to', '25.5', true, { from: '25' }],
    ['reframe_video', 'to', '25.4', false, { from: '25' }],
    ['reframe_video', 'to', '0', false],
    ['reframe_video', 'cover', '720:00.0004', true],
    ['reframe_video', 'cover', '12.5', true],
    ['reframe_video', 'cover', '13:00:00', false],
    ['plan_reframe', 'cover', '1:30', true],
    ['plan_reframe', 'cover', '12:00:00.5', false],
    ['plan_reframe', 'for', ['reels', '720x1280'], true],
    ['plan_reframe', 'for', ['720x2880'], true],
    ['plan_reframe', 'for', ['720x2882'], false],
    ['plan_reframe', 'crop', 'crop.json', false, { mode: 'pad' }],
    ['plan_reframe', 'crop', 'crop.json', true, { mode: '' }],
    ['plan_reframe', 'crop', 'crop.json', false, { steps: 'steps.json' }],
    ['reframe_video', 'for', ['tiktok', 'ALL'], true],
    ['reframe_video', 'for', ['1080x1350', '1080x1350'], true],
    ['check_place_limits', 'for', ['feed'], true],
    ['reframe_video', 'for', ['1081x1350'], false],
    ['reframe_video', 'for', ['62x64'], false],
    ['reframe_video', 'for', ['1000x200'], false],
    ['check_place_limits', 'for', ['tablet'], false],
    ['reframe_video', 'for', ['all', '1080x1350', '1080x1352', '1080x1354', '1080x1356', '1080x1358'], false],
    ['reframe_video', 'for', [' '], false],
    ['reframe_video', 'for', [','], false],
    ['plan_reframe', 'for', [' , '], false],
    ['reframe_video', 'crop', 'crop.json', false, { mode: 'follow' }],
    ['reframe_video', 'crop', 'crop.json', false, { cuts: '3.2,7.5' }],
    // The part of the picture a GIF shows: its left and top edge, then its size, 32 pixels a side at least.
    ['make_gif', 'area', '700,60 2080x1580', true],
    ['plan_gif', 'area', ' 700 , 60  2080 X 1580 ', true],
    ['make_gif', 'area', '700,60', false],
    ['make_gif', 'area', '2080x1580 700,60', false],
    ['plan_gif', 'area', '0,0 31x400', false],
    ['make_gif', 'area', '-10,0 400x400', false],
    // Stretches a GIF leaves out, each from a second to a later one.
    ['make_gif', 'skip', '19-22.5', true],
    ['make_gif', 'skip', ' 1:05 - 1:20 , 1:31-1:34', true],
    ['make_gif', 'skip', '19', false],
    ['make_gif', 'skip', '22.5-19', false],
    ['make_gif', 'skip', '19-22.5,', false],
    ['make_gif', 'skip', '19-the end', false],
    ['make_gif', 'from', '0:55', true],
    ['make_gif', 'to', '1:20', true, { from: '0:55' }],
    ['plan_gif', 'to', '45', false, { from: '12:30' }],
    ['make_gif', 'seconds', '0.9994', false],
    ['make_gif', 'seconds', '15', true],
    ['plan_gif', 'look', '58,63.5', true],
    ['plan_gif', 'look', 'the search', false],
    // A size in MB, and the part and the moment that go with it.
    ['compress_video', 'mb', 10, true],
    ['compress_video', 'resolution', '720p', true],
    ['compress_video', 'resolution', '4k', false],
    ['reframe_video', 'mb', 25, true],
    ['compress_video', 'to', '1:20', true, { from: '0:55' }],
    ['compress_video', 'to', '45', false, { from: '12:30' }],
    ['compress_video', 'cover', '1:12', true],
    ['compress_video', 'sound_tracks', '1,2', true],
    ['compress_video', 'sound_tracks', 'the microphone', false],
  ],
  easycaptionkit: [
    ['caption_video', 'font', ' "Open Sans" ', true],
    ['make_subtitles', 'font', "'Noto Sans JP'", true],
    ['caption_video', 'font', 'S\u00f6hne Breit\u3000', true],
    ['caption_video', 'font', '\ufeffInter', true],
    ['caption_video', 'font', '"Inter', true],
    ['caption_video', 'font', '""', false],
    ['caption_video', 'font', '   ', false],
    ['caption_video', 'font', "'", false],
    ['caption_video', 'font', 'In\tter', false],
    ['caption_video', 'font', 'Inter\u0085', false],
    ['make_subtitles', 'font', 'a;b', false],
    ['caption_video', 'font', 'a{b', false],
    ['caption_video', 'font', 'a}b', false],
    ['caption_video', 'font', 'a<b', false],
    ['caption_video', 'font', 'a>b', false],
    ['caption_video', 'font', 'a\u200bb', false],
    ['caption_video', 'font', 'a\u00adb', false],
    ['caption_video', 'font', 'a\u2028b', false],
    ['caption_video', 'font', 'a\ufffab', false],
    ['caption_video', 'font', 'a\u{13430}b', false],
    ['caption_video', 'font', 'a\u{e0041}b', false],
    ['caption_video', 'highlight', ' #FFD23F ', true],
    ['make_subtitles', 'highlight', 'fff', true],
    ['caption_video', 'highlight', '#abcd', false],
    ['caption_video', 'highlight', 'red', false],
  ],
  voiceoverfit: [
    ['fit_voice', 'length', '1:05', true],
    ['fit_voice', 'length', '900f', true],
    ['fit_voice', 'length', '900f', true, { fps: 30 }],
    ['fit_voice', 'length', '54001f', false, { fps: 30 }],
    ['fit_voice', 'length', '0.5', false],
    ['fit_voice', 'length', '31:00', false],
    ['fit_voice', 'length', '1:75', false],
    ['clean_voice', 'length', '1:30:00', true],
    ['clean_voice', 'length', '30f', false],
    ['clean_voice', 'length', '4:00:01', false],
    // A stretch in each form of a time, to the end, from the start, several in one text, and with a text editor's dash; and what is
    // none: a time alone, frames, a later time first, a dash alone, and a stretch another one is to keep.
    ['clean_voice', 'cut', ['1:05-1:12', '65-72.5', '1:00:05-1:00:12'], true],
    ['clean_voice', 'cut', ['12:30-', '-0:12'], true],
    ['clean_voice', 'cut', ['1:05-1:12, 2:10-2:13.5'], true],
    ['clean_voice', 'cut', ['1:05\u20131:12'], true],
    ['clean_voice', 'cut', ['1:05'], false],
    ['clean_voice', 'cut', ['375f-400f'], false],
    ['clean_voice', 'cut', ['1:12-1:05'], false],
    ['clean_voice', 'cut', ['-'], false],
    ['clean_voice', 'cut', ['0:10-0:20'], true, { keep: ['0:20-0:30'] }],
    ['clean_voice', 'cut', ['0:10-0:20'], false, { keep: ['0:15-0:30'] }],
    ['clean_voice', 'keep', ['0:30-0:45'], true],
    ['clean_voice', 'keep', ['0:30 to 0:45'], false],
    ['fit_voice', 'hit', '10', true, { music: 'music.wav', length: '30' }],
    ['fit_voice', 'hit', '10', false],
    ['fit_voice', 'hit', '29.6', false, { music: 'music.wav', length: '30' }],
    ['fit_voice', 'hit', '10', false, { music: '' }],
    ['fit_voice', 'length', '30', false, { video: 'tiny.mp4' }],
    ['fit_voice', 'cues', '0,1', true, { video: 'tiny.mp4' }],
    ['fit_voice', 'length', '900f', true, { fps: '30000/1001' }],
    ['fit_voice', 'length', '54000f', false, { fps: '30000/1001' }],
    ['fit_voice', 'cues', '0, 4.5, 1:05', true],
    ['fit_voice', 'cues', '0,900f', true],
    ['fit_voice', 'cues', '9,4.5', false],
    ['fit_voice', 'cues', '0,1801', false],
    ['fit_voice', 'cues', '0,54001f', false, { fps: 30 }],
    ['fit_voice', 'cues', `1${'0'.repeat(400)}`, false],
    // A NUL in the script's text; a time in frames with no fps, no video and cues given as times, which voiceoverfit counts at 30
    // fps; and a time too large to be a number, as hit and as length.
    ['fit_voice', 'script', 'line one\nline\u{0}two', false, { cues: '0,1' }],
    ['fit_voice', 'length', '0f', false],
    ['fit_voice', 'length', '54001f', false],
    ['fit_voice', 'hit', '886f', false, { music: 'music.wav', length: '30' }],
    ['fit_voice', 'cues', '0,54001f', false],
    ['fit_voice', 'hit', `1${'0'.repeat(400)}`, false, { music: 'music.wav' }],
    ['fit_voice', 'length', `1${'0'.repeat(400)}`, false],
  ],
  easysfxkit: [
    // A time and a sound, in each form of a time, and the number of a moment.
    ['add_sound_effects', 'add', ['12.3 click', '1:05.5 whoosh-in', '375f pop', '2s TAP', '3 key', '3.2 space', '4 enter'], true],
    ['add_sound_effects', 'add', ['12.3-13.1 slide', '14 slide', '12.3-14.1 keys 18', '375f-400f keys 12'], true],
    ['plan_sound_effects', 'add', ['5'], true, { moments: 'steps.json' }],
    ['add_sound_effects', 'add', ['click 12.3'], false],
    ['add_sound_effects', 'add', ['12.3'], false],
    ['add_sound_effects', 'add', ['12.3 boom'], false],
    ['add_sound_effects', 'add', ['1:02:03 click'], false],
    ['add_sound_effects', 'add', ['12.3-13.1 click'], false],
    ['add_sound_effects', 'add', ['12.3 keys'], false],
    ['add_sound_effects', 'add', ['12.3-14.1 keys'], false],
    ['plan_sound_effects', 'add', ['12.3-14.1 keys 0'], false],
    ['add_sound_effects', 'add', ['13.1-12.3 slide'], false],
    ['add_sound_effects', 'add', ['12.3 click twice'], false],
    // 20 keys a second at most: 20 in one second, and not 21.
    ['add_sound_effects', 'add', ['1-2 keys 20'], true],
    ['add_sound_effects', 'add', ['1-2 keys 21'], false],
    ['add_sound_effects', 'add', ['0-60 keys 999'], true],
    ['add_sound_effects', 'add', ['0-60 keys 1000'], false],
    ['add_sound_effects', 'skip', '7, 21, 11.3', true, { moments: 'steps.json' }],
    ['plan_sound_effects', 'skip', '7', true],
    ['add_sound_effects', 'skip', '0', false],
    ['add_sound_effects', 'skip', '7;21', false],
    ['add_sound_effects', 'skip', '7,', false],
    ['add_sound_effects', 'skip', '7, 5', false, { add: ['5'] }],
    ['add_sound_effects', 'kinds', ['clicks', 'cuts'], true],
    ['add_sound_effects', 'kinds', ['none'], true, { add: ['1 click'] }],
    ['add_sound_effects', 'kinds', ['none'], false],
    ['plan_sound_effects', 'kinds', ['none'], true],
    ['add_sound_effects', 'kinds', ['none', 'clicks'], false, { add: ['1 click'] }],
    ['plan_sound_effects', 'look', '41.2-41.7, 48.6-49.1, 1:05', true],
    ['plan_sound_effects', 'look', '1,2,3,4,5,6,7,8,9,10,11,12', true],
    ['plan_sound_effects', 'look', '1,2,3,4,5,6,7,8,9,10,11,12,13', false],
    ['plan_sound_effects', 'look', '5-4', false],
    ['plan_sound_effects', 'look', 'all', false],
    ['plan_sound_effects', 'look', 'true', false],
    ['add_sound_effects', 'level', -12, true],
    ['add_sound_effects', 'keys_level', 12, true],
    ['add_sound_effects', 'anyway', true, true],
  ],
  easycarouselkit: [
    // A text by its sign or by a line break, and its faults of form, each judged before any job.
    ['make_carousel', 'outline', '# Find the leak', true],
    ['make_carousel', 'outline', '# Find the leak\r\n\r\n# 31 litres\r\nis what a tap loses in a day', true],
    ['make_carousel', 'outline', '> It rang on a Sunday.\nMara Lindqvist', true],
    ['make_carousel', 'outline', '![A sensor](sensor.jpg)', true],
    ['make_carousel', 'outline', '# One\n\n- a\n- b\n- c\n- d\n- e\n- f\n- g', true],
    ['make_carousel', 'outline', '# One\n\n- a\n- b\n- c\n- d\n- e\n- f\n- g\n- h', false],
    ['make_carousel', 'outline', '# text: One\na\n\nb\n\nc\n\nd', true],
    ['make_carousel', 'outline', '# text: One\na\n\nb\n\nc\n\nd\n\ne', false],
    ['make_carousel', 'outline', '# Slide 1: Find the leak\n\n# Slide 2: Look here', false],
    ['make_carousel', 'outline', '# Find the leak\n\n### Under the sink', false],
    ['make_carousel', 'outline', '# Find the leak\n\n# Look\n![A sensor](https://example.com/sensor.jpg)', false],
    ['make_carousel', 'outline', Array(35).fill('# One').join('\n\n'), true],
    ['make_carousel', 'outline', Array(36).fill('# One').join('\n\n'), false],
    ['make_carousel', 'sign', 'a'.repeat(40), true],
    ['make_carousel', 'sign', 'a'.repeat(41), false],
    ['make_carousel', 'sign', '\u{1F1F9}\u{1F1F7}'.repeat(40), true],
    ['make_carousel', 'sign', 'none', true],
    ['make_carousel', 'sign', '@tidewell\ntidewell.example', false],
    ['make_carousel', 'color', '#1a6b45', true],
    ['make_carousel', 'color', '#abc', true],
    ['make_carousel', 'color', 'teal-ish', false],
    ['make_carousel', 'ground', 'white-ish', false],
    ['make_carousel', 'ink', '#111111', true, { ground: '#ffffff' }],
    ['make_carousel', 'ink', '#eeeeee', false, { ground: '#ffffff' }],
    ['make_carousel', 'lang', 'zh-Hant', true],
    ['make_carousel', 'lang', 'pt_BR', true],
    ['make_carousel', 'lang', 'english', false],
    ['make_carousel', 'font', 'Bricolage Grotesque', true],
    ['make_carousel', 'font', 'a;b', false],
    ['make_carousel', 'logo', ' None ', true],
  ],
  easypresskit: [
    // A text by its first sign or by a line break of any kind, and its faults of form, all of them judged before any job, as is one too
    // short to tell its language by.
    ['make_press_kit', 'press', '# One\n\nA light.\n\n## Facts\n\n- Price: 89 euros', false],
    ['make_press_kit', 'press', '# One\n\nA light.\n\n## Facts\n\n- Price: 89 euros', true, { lang: 'en' }],
    ['make_press_kit', 'press', '\ufeff# One\r\n\r\nA light.\r\n\r\n## Facts\r\n\r\n- Price: 89 euros', true, { lang: 'en' }],
    ['make_press_kit', 'press', 'One\u2028A light.', false, { lang: 'en' }],
    ['make_press_kit', 'press', '# One', false, { lang: 'en' }],
    ['make_press_kit', 'press', '# One\n\nA light.', false, { lang: 'en' }],
    ['make_press_kit', 'press', '# One\n\nA light.', true, { release: '# One goes on sale\n\nIt is a light.', lang: 'en' }],
    ['make_press_kit', 'press', '# One\n\nA light.\n\n## Prices\n\n- Price: 89 euros', false, { lang: 'en' }],
    ['make_press_kit', 'press', '# One\n\nA light.\n\n## Tények: ár\n\n- Ár: 89 euró', false, { lang: 'en' }],
    ['make_press_kit', 'press', '# One\n\nA light.\n\n## facts: Tények\n\n- Ár: 89 euró', true, { lang: 'en' }],
    ['make_press_kit', 'press', '# One\n\nA light.\n\n## Facts\n\n- Price: TBA', false, { lang: 'en' }],
    ['make_press_kit', 'press', '# One\n\nA light.\n\n## Press contact\n\nMara Lind, designer\n\n## Facts\n\n- Price: 89 euros', false, { lang: 'en' }],
    ['make_press_kit', 'press', '# One\n\nA light.\n\n## Pictures\n\n![](dusk.jpg)', false, { lang: 'en' }],
    ['make_press_kit', 'press', '# One\n\nA light.\n\n## Quotes\n\n> It opens with one screw.\n\n## Facts\n\n- Price: 89 euros', false, { lang: 'en' }],
    ['make_press_kit', 'press', `# One\n\nA light.\n\n## Facts\n\n${Array.from({ length: 40 }, (_, i) => `- Part ${i}: ${i} mm`).join('\n')}`, true, { lang: 'en' }],
    ['make_press_kit', 'press', `# One\n\nA light.\n\n## Facts\n\n${Array.from({ length: 41 }, (_, i) => `- Part ${i}: ${i} mm`).join('\n')}`, false, { lang: 'en' }],
    ['make_press_kit', 'release', '# One goes on sale\n\n**It opens with one screw.**\n\nIt is a light.', true],
    ['make_press_kit', 'release', '\u2029One goes on sale', false],
    ['make_press_kit', 'release', `# One goes on sale\n\n${'word '.repeat(1496)}`, true],
    ['make_press_kit', 'release', `# One goes on sale\n\n${'word '.repeat(1497)}`, false],
    // An hour still to come, in a place by name, or the word that it was lifted: no hour long past, none a clock leaves out, and no
    // release beside it that says it may go out.
    ['make_press_kit', 'embargo', '2099-03-03 08:00 Europe/Istanbul', true],
    ['make_press_kit', 'embargo', '2099-03-03 08:00 UTC', true],
    ['make_press_kit', 'embargo', 'lifted', true],
    ['make_press_kit', 'embargo', '2099-03-03 08:00', false],
    ['make_press_kit', 'embargo', '2099-03-03 08:00 CET', false],
    ['make_press_kit', 'embargo', '2099-03-03 08:00 Europe/Lanternfish', false],
    ['make_press_kit', 'embargo', '2099-03-29 02:30 Europe/Berlin', false],
    ['make_press_kit', 'embargo', '3 March 2099, 08:00', false],
    ['make_press_kit', 'embargo', '2020-03-03 08:00 UTC', false],
    ['make_press_kit', 'embargo', '2099-03-03 08:00 UTC', false, { release: '# One goes on sale\n\nFor immediate release\n\nIt is a light.', lang: 'en' }],
    ['make_press_kit', 'as_of', '2027-02-01', true],
    ['make_press_kit', 'as_of', '1 February 2027', false],
    ['make_press_kit', 'page', 'https://lanternfish.example/press', true],
    ['make_press_kit', 'page', 'http://localhost:8080/press', false],
    ['make_press_kit', 'lang', 'pt_BR', true],
    ['make_press_kit', 'lang', 'english', false],
    ['make_press_kit', 'labels', ['kit: Press room', 'sheet: At a glance'], true],
    ['make_press_kit', 'labels', ['press: Press room'], false],
    ['make_press_kit', 'labels', ['asOf: As of today'], false],
    ['check_press_page', 'url', 'https://lanternfish.example/press', true],
    ['check_press_page', 'url', 'http://192.168.1.4/press', false],
  ],
};

// The cases the kit refuses only once it has read a file, judged after the call is taken by design, each kit's with why: what
// only a file tells, which no call does, and a build does no I/O.
const AFTER_TAKE = {
  musicfit: { why: 'a frame value that some rate musicfit reads takes, judged against the video\'s own rate, which no call tells before the video is read', cases: [
    'fit_music.length "20f" with {"video":"clip.mp4"}', 'fit_music.hit "895f" with {"video":"clip.mp4","length":"30"}',
  ] },
  easyscreenshotkit: { why: 'a background that is a folder named like a picture, or a name the kit trims to a folder\'s, which only the disk tells; hosted, neither case can arise, because inputs reach the kit as files the API names (I3, <job_id>_<param>_<n><ending>), never as folders and never with a trailing space', cases: [
    'record_demo_video.background "shot.png"', 'record_demo_video.background "g.png "',
  ] },
};
// The cases makersmcp refuses by its own checks before the worker, as an address launch-film takes for a film.json by its ending,
// which launch-film 0.4.0 refuses in its build too, as a web address where it reads a file.
const MAKERSMCP_OWN = { 'launch-film': ['make_launch_stills.source "https://localhost/film.json"'] };

test('each case listed apart is a case of the corpus, under its own kit', () => {
  const keys = Object.fromEntries(Object.entries(JUDGE_CASES).map(([kit, cases]) => [kit, new Set(cases.map(([tool, param, value, , others = {}]) => caseKey(tool, param, value, others)))]));
  for (const [kit, list] of [...Object.entries(AFTER_TAKE).map(([kit, { cases }]) => [kit, cases]), ...Object.entries(MAKERSMCP_OWN)]) {
    for (const key of list) assert.ok(keys[kit]?.has(key), `${kit}: ${key} is no case of JUDGE_CASES`);
  }
});

/**
 * The values a call through LocalBackend gives a tool's required parameters, beside the one a case gives: an address, an enum's first
 * value, a time, and for a file an empty one that is there, with fit_voice's cues at 0 and words for make_carousel.
 */
function requiredArguments(tool, folder) {
  const required = neededWith(tool);
  for (const [each, definition] of Object.entries(tool.params)) {
    if (!definition.required || required[each] !== undefined) continue;
    if (definition.type === 'url' || definition.type === 'url_or_path') required[each] = 'https://example.com';
    else if (definition.type === 'enum') required[each] = definition.values[0];
    else if (definition.type === 'string') required[each] = '30';
    else {
      required[each] = `no-${each}`;
      writeFileSync(path.join(folder, required[each]), '');
    }
  }
  return required;
}

/** The kit's own answer to a line, by its build(readObject()) in this process: its refusal's words, or undefined. */
function kitsOwn(installed, line) {
  const { readObject, build } = createRequire(import.meta.url)(installed.script);
  try {
    build(readObject(JSON.parse(JSON.stringify(line))));
    return undefined;
  } catch (error) {
    return String(error?.message ?? error);
  }
}

for (const [name, cases] of Object.entries(JUDGE_CASES)) {
  const kit = kits.find(entry => entry.kit === name);
  const installed = resolveKit(kit, kitPaths);
  test(`${name}: the installed kit judges each case before any job, in its own words, on the hosted path and on this machine's`, { skip: DRY_RUNS[kit.kit] === true && !hasFfmpeg && 'its cases need ffmpeg' }, async () => {
    assert.ok(installed.script, `${name} cannot run here: ${installed.reason}`);
    const folder = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kits-')));
    const withKit = new Map([...USED_KITS, [kit.kit, { definition: kit, dir: installed.dir, script: installed.script, version: installed.version }]]);
    const backend = judging(new LocalBackend({ baseDir: folder, kitPaths }));
    const server = createMcpServer({ kits: [name], outDir: folder, backend });
    const client = new Client({ name: 'test-client', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    try {
      for (const file of ['clip.mp4', 'crop.json', 'steps.json', 'backdrop.bmp']) writeFileSync(path.join(folder, file), '');
      writeFileSync(path.join(folder, 'film.json'), '{}');
      writeFileSync(path.join(folder, 'steps.yaml'), 'steps:\n  - wait: 1\n');
      writeFileSync(path.join(folder, 'backdrop.png'), 'png');
      writeFileSync(path.join(folder, 'f.png'), 'png');
      mkdirSync(path.join(folder, 'f.png '));
      writeFileSync(path.join(folder, 'g.png '), 'png');
      mkdirSync(path.join(folder, 'g.png'));
      mkdirSync(path.join(folder, 'pictures'));
      mkdirSync(path.join(folder, 'shot.png'));
      mkdirSync(path.join(folder, 'K'));
      writeFileSync(path.join(folder, 'K', 'brand.json'), JSON.stringify({ version: 1, name: 'Acme' }));
      const tone = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-y', path.join(folder, 'music.wav')]);
      if (tone.status !== 0) writeFileSync(path.join(folder, 'music.wav'), '');
      if (name === 'voiceoverfit') tinyVideo(folder);
      for (const [toolName, param, value, takes, others = {}] of cases) {
        const tool = kit.tools.find(entry => entry.name === toolName);
        const key = caseKey(toolName, param, value, others);
        const after = AFTER_TAKE[name]?.cases.includes(key);
        let line;
        let own;
        try {
          line = checkedCall(tool, { ...others, [param]: value }, folder, withKit);
        } catch (error) {
          own = error.message;
        }
        if (MAKERSMCP_OWN[name]?.includes(key)) {
          assert.ok(own !== undefined, `${key}: makersmcp's own check took it`);
          // The kit refuses it too, as a film.json, a file it cannot download: in the line it would get, as for a film.json given as a
          // file, so with no out, which its stills of a film.json do not take.
          const member = tool.params[param].flag ? tool.params[param].flag.slice(2) : param;
          const asFile = { ...checkedCall(tool, { ...others, [param]: 'film.json' }, folder, withKit), [member]: value };
          assert.equal(Object.hasOwn(asFile, 'out'), false, key);
          assert.equal(kitsOwn(installed, asFile), `The film.json ${value} is a web address, and launch-film reads a file there: save it to a file and give the file's path`, key);
          continue;
        }
        assert.equal(own, undefined, `${key}: makersmcp refused it before the kit: ${own}`);
        // The hosted path: kitRefusal, as a service's Start calls it, word for word the kit's own.
        const said = await kitRefusal(installed.script, kit, tool, line, NO_HURRY);
        const kitSaid = kitsOwn(installed, line);
        assert.equal(said, kitSaid === undefined ? undefined : shownRefusal(inParameterWords(kitSaid, flagWords(kit, tool))), `${key}: word for word`);
        if (after) {
          assert.equal(takes, false, key);
          assert.equal(said, undefined, `${key}: judged after take by design, ${AFTER_TAKE[name].why}, and ${name}'s build refused it`);
          continue;
        }
        assert.equal(said === undefined, takes, `${key}: makersmcp ${takes ? 'refused' : 'took'} it: ${said}`);
        // A value given as empty text, which a service's call may hold and buildCommand leaves out, or a rate given as a ratio's
        // text, the schema refuses on this machine in its own words.
        if (said === undefined || Object.entries(others).some(([each, given]) => given === '' || (['number', 'integer'].includes(tool.params[each]?.type) && typeof given === 'string'))) continue;
        // This machine's path: the call through LocalBackend, with the values checkedCall gives its required parameters, as files
        // that are there, starts nothing and says the same words.
        const result = await client.callTool({ name: toolName, arguments: { ...requiredArguments(tool, folder), ...others, [param]: value, wait_seconds: 0 } });
        assert.equal(text(result), `## ${tool.title}: not started\n\n${said}`, `${key}: on this machine`);
      }
    } finally {
      await client.close();
      await server.close();
      rmSync(folder, { recursive: true, force: true });
    }
  });
}

// A seeded sample of values of every text a kit reads, written as the fuzz of the three rounds wrote them: whatever makersmcp's own
// checks take, the installed kit judges in its worker word for word as its build in this process does.
test('a seeded sample of values is judged by each kit in its worker word for word as by its build', async () => {
  let seed = 20261217;
  const next = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  const pieces = ['0', '9', '1.5', 'f', 's', ':', ',', ' ', '\t', '#', 'a', 'Z', 'x', '-', '/', '.', ';', '{', '<', '"', "'", '\u00e9', '\u200b', '\u{1F600}', '\0', '@', 'http://', 'https://a.b/', 'desktop', 'tiktok', '1080x1350'];
  const sample = () => Array.from({ length: 1 + Math.floor(next() * 8) }, () => pieces[Math.floor(next() * pieces.length)]).join('');
  const folder = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kits-')));
  let judged = 0;
  try {
    for (const name of ['clip.mp4', 'words.srt', 'take.wav']) writeFileSync(path.join(folder, name), '');
    for (const kit of kits) {
      const installed = resolveKit(kit, kitPaths);
      if (!installed.script) continue;
      const withKit = new Map([...USED_KITS, [kit.kit, { definition: kit, dir: installed.dir, script: installed.script, version: installed.version }]]);
      for (const tool of kit.tools) {
        const texts = Object.entries(tool.params ?? {}).filter(([, param]) => ['string', 'url', 'list', 'repeat'].includes(param.type) && !param.values);
        for (const [param, definition] of texts) {
          for (let i = 0; i < 4; i += 1) {
            const value = definition.type === 'url' ? `https://acme.com/${sample()}` : definition.type === 'list' || definition.type === 'repeat' ? [sample(), sample()] : sample();
            let line;
            try {
              line = checkedCall(tool, { [param]: value }, folder, withKit);
            } catch {
              continue;
            }
            const said = await kitRefusal(installed.script, kit, tool, line, NO_HURRY);
            const kitSaid = kitsOwn(installed, line);
            assert.equal(said, kitSaid === undefined ? undefined : shownRefusal(inParameterWords(kitSaid, flagWords(kit, tool))), `${tool.name}.${param} ${JSON.stringify(value)}`);
            judged += 1;
          }
        }
      }
    }
    assert.ok(judged >= 60, `${judged} values judged`);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

// A kit's build throws the value it quotes in a refusal cut but not escaped, as the kits escape only when they print. What the
// adapter returns, to a service's Start and on this machine, holds none of the characters that act on a terminal, turn a line or
// do not show as it is: a CSI, an OSC 52 that sets the clipboard and an OSC 0 that sets a title, their 8-bit C1 forms, a DEL, a
// NEL and a U+202E, a zero width space, a soft hyphen, a Hangul filler, an interlinear annotation anchor and two variation
// selectors, each in a value each kit quotes, come back as their escapes, and the words are the kit's own once escaped so.
const SEQUENCES = {
  CSI: '\u{1b}[31m', 'OSC 52': '\u{1b}]52;c;aGk=\u{7}', 'OSC 0': '\u{1b}]0;t\u{1b}\\', 'CSI in C1': '\u{9b}31m',
  'OSC in C1': '\u{9d}0;t\u{9c}', DEL: '\u{7f}', NEL: '\u{85}', 'U+202E': '\u{202e}', 'U+200B': '\u{200b}', 'U+00AD': '\u{ad}',
  'U+115F': '\u{115f}', 'U+FFF9': '\u{fff9}', 'U+FE0F': '\u{fe0f}', 'U+E0100': '\u{e0100}',
};
const RAW = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}\p{Default_Ignorable_Code_Point}]/u;
const QUOTED = {
  easybrandkit: ['make_brand_kit', 'url', 'https://:80/'],
  easyfontkit: ['make_font_kit', 'url', 'https://:80/'],
  easyscreenshotkit: ['take_screenshots', 'lang', 'english'],
  'launch-film': ['check_video', 'expect', '0x1080@30'],
  musicfit: ['fit_music', 'drop', 'x'],
  reframekit: ['reframe_video', 'pad', 'purple'],
  easycaptionkit: ['caption_video', 'highlight', 'red'],
  voiceoverfit: ['fit_voice', 'length', 'x'],
  easysfxkit: ['add_sound_effects', 'skip', 'x'],
  easycarouselkit: ['make_carousel', 'color', 'x'],
  easypresskit: ['make_press_kit', 'embargo', 'x'],
};
test('a value a kit quotes in its refusal reaches no client with a control, a format character or one that does not show as it is, on the hosted path and on this machine\'s', async () => {
  assert.deepEqual(Object.keys(QUOTED).sort(), kits.map(kit => kit.kit).sort());
  const folder = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kits-')));
  const backend = judging(new LocalBackend({ baseDir: folder, kitPaths }));
  const server = createMcpServer({ kits: Object.keys(QUOTED), outDir: folder, backend });
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  const raw = new Set();
  try {
    for (const [name, [toolName, param, before]] of Object.entries(QUOTED)) {
      const kit = kits.find(entry => entry.kit === name);
      const installed = resolveKit(kit, kitPaths);
      assert.ok(installed.script, `${name} cannot run here: ${installed.reason}`);
      const tool = kit.tools.find(entry => entry.name === toolName);
      const withKit = new Map([...USED_KITS, [kit.kit, { definition: kit, dir: installed.dir, script: installed.script, version: installed.version }]]);
      for (const [sequence, written] of Object.entries(SEQUENCES)) {
        const value = `${before}${written}Z`;
        const label = `${name}: ${toolName}.${param} with ${sequence}`;
        const line = checkedCall(tool, { [param]: value }, folder, withKit);
        const kitSaid = kitsOwn(installed, line);
        assert.ok(kitSaid !== undefined, `${label}: its build took it`);
        if (RAW.test(kitSaid)) raw.add(name);
        // The hosted path: kitRefusal, as a service's Start calls it.
        const said = await kitRefusal(installed.script, kit, tool, line, NO_HURRY);
        assert.doesNotMatch(said, RAW, `${label}: ${JSON.stringify(said)}`);
        assert.equal(said, shownRefusal(inParameterWords(kitSaid, flagWords(kit, tool))), `${label}: word for word once escaped`);
        // This machine's path, through LocalBackend: the same words after the heading.
        const result = await client.callTool({ name: toolName, arguments: { ...requiredArguments(tool, folder), [param]: value, wait_seconds: 0 } });
        assert.equal(text(result), `## ${tool.title}: not started\n\n${said}`, `${label}: on this machine`);
      }
    }
    // Every kit but three that write their own quote safe, voiceoverfit each such character as ? and easycarouselkit and easypresskit
    // as its escape, threw them as they are.
    assert.deepEqual(Object.keys(QUOTED).filter(name => !raw.has(name)).sort(), ['easycarouselkit', 'easypresskit', 'voiceoverfit']);
  } finally {
    await client.close();
    await server.close();
    rmSync(folder, { recursive: true, force: true });
  }
});

/**
 * A kit of the test's own for kitRefusal, in a package of its own name under `folder`, whose kit file says judged: its module runs
 * `top` as it loads, and its build `build`, given the call as `record`.
 */
function judgedStandIn(folder, name, { top = '', build = 'return record;' } = {}) {
  const dir = path.join(folder, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: `judged-${name}`, private: true }));
  const script = path.join(dir, 'kit.cjs');
  writeFileSync(script, `'use strict';\n${top}\nmodule.exports = { readObject: object => object, build: record => { ${build} } };\n`);
  return { script, kit: { kit: name, package: `judged-${name}`, judged: true, tools: [] } };
}
const NO_TOOL = { name: 'fake_make', params: {} };
/** Waits for every judgement's worker to be gone, its thread ended; the 30 s only fail the test instead of holding the run. */
async function judgesGone() {
  for (let i = 0; i < 1500 && judgesRunning() > 0; i++) await new Promise(resolve => setTimeout(resolve, 20));
  return judgesRunning() === 0;
}

// A kit's judgement that ends with its worker gone, fills the worker's heap or grows the process past the memory bound refuses the
// call in makersmcp's own words, by that bound and not another, on this machine as with hosted, and one that does not end in its time
// alone only with hosted: here the call goes on, with no word, once its worker is gone. Each worker is ended: a build that never
// returns holds no event loop of makersmcp's and leaves no thread, one that ends its thread is told before its time, one that fills
// its heap is ended by the heap's limit well inside a memory bound of 1 GiB, and one that holds 1.5 GiB of Buffers, which no limit of
// a worker holds, by the memory bound before its time. Each but the first has at least 10 s, where the slowest took 1.9 s on four
// cores with other work on them (2026-12-22), and the first ends before the time a judgement has with none given.
test('a judgement past its heap or its memory, or whose worker ends, refuses the call in makersmcp\'s words by that bound, one past its time alone only with hosted, and none leaves a worker', { timeout: 180_000 }, async () => {
  const folder = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kits-')));
  try {
    for (const where of ['local', 'hosted']) {
      for (const [name, build, options, bound] of [
        ['forever', 'for (;;) {}', { ms: 300 }, 'time'],
        ['exits', 'process.exit(3);', { ms: 10_000 }, 'exit'],
        ['unsettled', 'return new Promise(() => {});', { ms: 10_000 }, 'unsettled'],
        ['heap', 'const kept = []; for (;;) kept.push(new Array(1_000_000).fill(kept.length));', { ms: 60_000, memory: 2 ** 30 }, 'heap'],
        ['buffers', 'const kept = []; for (let i = 0; i < 24; i++) kept.push(Buffer.alloc(64 * 2 ** 20, 1)); for (;;) {}', { ms: 10_000 }, 'memory'],
      ]) {
        const label = `${name}, ${where}`;
        const { script, kit } = judgedStandIn(folder, name, { build });
        let ticks = 0;
        const tick = setInterval(() => { ticks += 1; }, 20);
        let why;
        const started = Date.now();
        const said = await kitRefusal(script, kit, NO_TOOL, {}, { ...options, where, ended: each => { why = each; } });
        const took = Date.now() - started;
        const left = judgesRunning();
        clearInterval(tick);
        assert.equal(why, bound, `${label} ended by ${why} after ${took} ms`);
        if (bound === 'time' && where === 'local') {
          assert.equal(said, undefined, label);
          assert.equal(left, 0, `${label}: the call went on beside its worker`);
        } else {
          assert.equal(said, unjudgedWords(name), label);
        }
        if (bound === 'time') assert.ok(took < JUDGE_MS, `${label} took ${took} ms`);
        assert.ok(ticks > 0, `${label}: the event loop was held`);
        assert.ok(await judgesGone(), `${label}: its worker is still there`);
      }
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

// A thread the system holds, as in a read of a disk that does not answer, ends only once the system lets it go. A call whose
// judgement ran out of its time waits for that for JUDGE_GONE_MS and no longer, and is then refused, so no job starts beside the
// thread and no call waits for good. The thread waits here for a process of its own, which makes a file once it runs, when the thread
// is held for sure, and ends as the test says, and the two times are those of node:test's mock timers, so nothing here rests on how
// fast this machine is.
test('a judgement past its time whose worker the system holds refuses the call here too, once it has waited for it', { timeout: 60_000 }, async () => {
  const folder = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kits-')));
  const [held, gone] = ['held', 'gone'].map(name => path.join(folder, name));
  const waits = `const fs = require('fs'); fs.writeFileSync(${JSON.stringify(held)}, ''); setInterval(() => { if (fs.existsSync(${JSON.stringify(gone)})) process.exit(); }, 20); setTimeout(() => process.exit(), 50_000);`;
  const { script, kit } = judgedStandIn(folder, 'stuck', {
    build: `require('node:child_process').spawnSync(process.execPath, ['-e', ${JSON.stringify(waits)}]);`,
  });
  /** Lets this process's events run for 100 ms of the clock, which the mock timers leave alone. */
  const beat = () => new Promise(resolve => {
    const each = setInterval(() => { clearInterval(each); resolve(); }, 100);
  });
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    let answer = 'none yet';
    let why;
    const judged = kitRefusal(script, kit, NO_TOOL, {}, { ended: each => { why = each; } }).then(said => { answer = said; });
    while (!existsSync(held)) await beat();
    mock.timers.tick(JUDGE_MS);
    await beat();
    mock.timers.tick(JUDGE_GONE_MS - 1);
    await beat();
    assert.deepEqual([answer, why, judgesRunning()], ['none yet', undefined, 1]);
    mock.timers.tick(1);
    await judged;
    assert.deepEqual([answer, why, judgesRunning()], [unjudgedWords('stuck'), 'time', 1]);
  } finally {
    mock.timers.reset();
    writeFileSync(gone, '');
  }
  assert.ok(await judgesGone());
  rmSync(folder, { recursive: true, force: true });
});

// The answer comes on the judgement's own port, which no code of the kit's can reach: a module that posts on parentPort as it
// loads, null, ready or taken, or reaches for workerData's port, changes no answer, and the call is judged by its build. A refusal
// without words of the kit's own, a throw of anything but an Error or of one with no message, is refused in makersmcp's words, never
// as empty text, and a refusal past REFUSAL_MOST is cut there, never inside a surrogate pair.
test('only the judgement\'s own port carries the answer, a refusal with no words is refused in makersmcp\'s, and a long one is cut', { timeout: 60_000 }, async () => {
  const folder = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kits-')));
  try {
    const post = "const { parentPort, workerData } = require('node:worker_threads');";
    for (const [name, top, build, answer] of [
      ['null', `${post} parentPort?.postMessage(null);`, 'return record;', undefined],
      ['ready', `${post} parentPort?.postMessage('ready');`, "throw new Error('the kit refuses this');", 'the kit refuses this'],
      ['taken', `${post} parentPort?.postMessage({ taken: true });`, "throw new Error('the kit refuses this');", 'the kit refuses this'],
      ['port', `${post} workerData?.port?.postMessage({ taken: true });`, "throw new Error('the kit refuses this');", 'the kit refuses this'],
    ]) {
      const { script, kit } = judgedStandIn(folder, name, { top, build });
      assert.equal(await kitRefusal(script, kit, NO_TOOL, {}, NO_HURRY), answer, name);
    }
    for (const [name, thrown] of [['undefined', 'undefined'], ['null', 'null'], ['number', '42'], ['object', "{ message: 'not an Error' }"], ['symbol', "Symbol('s')"], ['empty', "new Error()"], ['blank', "new Error('   ')"], ['text', "''"]]) {
      const { script, kit } = judgedStandIn(folder, `wordless-${name}`, { build: `throw ${thrown};` });
      assert.equal(await kitRefusal(script, kit, NO_TOOL, {}, NO_HURRY), wordlessWords(`wordless-${name}`), name);
    }
    const long = judgedStandIn(folder, 'long', { build: "throw new Error('x'.repeat(10 * 2 ** 20));" });
    assert.equal(await kitRefusal(long.script, long.kit, NO_TOOL, {}, NO_HURRY), `${'x'.repeat(REFUSAL_MOST)}...`);
    const pair = judgedStandIn(folder, 'pair', { build: `throw new Error('a'.repeat(${REFUSAL_MOST - 1}) + '\\u{1F600}' + 'b'.repeat(10));` });
    assert.equal(await kitRefusal(pair.script, pair.kit, NO_TOOL, {}, NO_HURRY), `${'a'.repeat(REFUSAL_MOST - 1)}...`);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

// The worker's answer has one key, and a message of any other form is no answer: the call is refused as one that could not be judged,
// never taken for one the kit takes. No code of a kit's reaches the judgement's port, so here the message is put on it as it is made.
test('an answer to a judgement with more than one key, none, or a value of another type refuses the call as unjudged', { timeout: 60_000 }, async () => {
  const folder = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kits-')));
  const { MessageChannel } = threads;
  try {
    const { script, kit } = judgedStandIn(folder, 'answers', { build: 'for (;;) {}' });
    for (const [answer, ended] of [
      [{ taken: true }, 'taken'],
      ...[{ taken: true, more: 1 }, { taken: true, refused: 'no' }, {}, { taken: 1 }, { refused: 7 }, { refused: ' ' }, { other: true }, [true], 'taken', null].map(each => [each, 'message']),
    ]) {
      threads.MessageChannel = function () {
        const ports = new MessageChannel();
        ports.port2.postMessage(answer);
        return ports;
      };
      syncBuiltinESMExports();
      let why;
      const said = await kitRefusal(script, kit, NO_TOOL, {}, { ...NO_HURRY, ended: each => { why = each; } });
      assert.deepEqual([said, why], [ended === 'taken' ? undefined : unjudgedWords('answers'), ended], JSON.stringify(answer));
    }
  } finally {
    threads.MessageChannel = MessageChannel;
    syncBuiltinESMExports();
    assert.ok(await judgesGone());
    rmSync(folder, { recursive: true, force: true });
  }
});

// A kit's module that acts or changes the process as it loads, as one through a kit path or a range of versions the tests never
// saw may, is not asked to judge: the call is refused in makersmcp's words, which name what the module did. A module that throws as
// it loads is refused as one that could not be loaded, and a module that does nothing judges as before.
test('a kit\'s module that acts or changes the process as it loads, or cannot be loaded, is refused at run time in makersmcp\'s words', { timeout: 60_000 }, async () => {
  const folder = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kits-')));
  try {
    for (const [name, top, did] of [
      ['writes', "require('node:fs').writeFileSync(require('node:path').join(__dirname, 'written'), 'x');", 'fs.writeFileSync()'],
      ['timer', 'setTimeout(() => {}, 1);', 'setTimeout()'],
      ['timers', "require('timers').setInterval(() => {}, 1000).unref();", 'setInterval()'],
      ['listener', "process.on('exit', () => {});", 'process.on()'],
      ['setting', 'void process.env.HOME;', 'a read of the setting HOME'],
      ['server', "require('node:net').createServer().listen(0).unref();", 'net.createServer()'],
      ['stream', "new (require('node:fs').ReadStream)(__filename).destroy();", 'new fs.ReadStream()'],
      ['array', 'Array.prototype.kitLast = function () { return this[this.length - 1]; };', 'a change of Array.prototype.kitLast'],
      ['object', 'Object.prototype.polluted = 1;', 'a change of Object.prototype.polluted'],
      ['symbol', "globalThis[Symbol('kit')] = 1;", 'a change of globalThis.Symbol(kit)'],
      ['stack', 'Error.stackTraceLimit = 50;', 'a change of Error.stackTraceLimit'],
      ['json', 'JSON.parse = text => text;', 'a change of JSON.parse'],
    ]) {
      const { script, kit } = judgedStandIn(folder, name, { top, build: "throw new Error('judged');" });
      const said = await kitRefusal(script, kit, NO_TOOL, {}, NO_HURRY);
      assert.ok(said?.startsWith(`${name}'s module did `) && said.includes(did), `${name}: ${said}`);
      assert.ok(said.endsWith(impureWords(name, 'x').slice(impureWords(name, 'x').indexOf(' as makersmcp loaded it'))), `${name}: ${said}`);
    }
    const broken = judgedStandIn(folder, 'broken', { top: "throw new Error('broken');" });
    assert.equal(await kitRefusal(broken.script, broken.kit, NO_TOOL, {}, NO_HURRY), unloadedWords('broken'));
    const pure = judgedStandIn(folder, 'pure', { top: 'const ok = new Map([[1, 2]]);', build: "throw new Error('judged ' + record.n);" });
    assert.equal(await kitRefusal(pure.script, pure.kit, NO_TOOL, { n: 7 }, NO_HURRY), 'judged 7');
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

// What a kit's code writes on stdout or stderr as it judges, a console.log among it, goes to the worker's own streams, never to
// the process's, which are the MCP channel of a stdio server; and a build whose promise never settles leaves no warning there.
test('a judgement writes nothing on the process\'s stdout or stderr, whatever the kit\'s code prints, and no warning of a promise left unsettled', { timeout: 60_000 }, () => {
  const folder = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kits-')));
  try {
    const loud = judgedStandIn(folder, 'loud', { build: "console.log('LEAK OUT'); console.error('LEAK ERR'); process.stdout.write('LEAK RAW\\n'); throw new Error('the loud kit refuses this');" });
    const hung = judgedStandIn(folder, 'hung', { build: 'return new Promise(() => {});' });
    const judge = new URL('../dist/judge.js', import.meta.url).href;
    const run = spawnSync(process.execPath, ['--input-type=module', '-e', `
      const { kitRefusal } = await import(${JSON.stringify(judge)});
      const tool = { name: 'fake_make', params: {} };
      const said = [await kitRefusal(${JSON.stringify(loud.script)}, ${JSON.stringify(loud.kit)}, tool, {}, ${JSON.stringify(NO_HURRY)}), await kitRefusal(${JSON.stringify(hung.script)}, ${JSON.stringify(hung.kit)}, tool, {}, ${JSON.stringify(NO_HURRY)})];
      process.stdout.write('DONE ' + JSON.stringify(said) + '\\n');
    `], { encoding: 'utf8', timeout: 30_000 });
    assert.equal(run.stdout, `DONE ${JSON.stringify(['the loud kit refuses this', unjudgedWords('hung')])}\n`);
    assert.equal(run.stderr, '');
    assert.equal(run.status, 0);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

/**
 * A kit under `folder` that takes a call with `take` and else says as its refusal what it finds of the settings as it judges, and the
 * settings of a process that has makersmcp judge it: a key, and NODE_OPTIONS and NODE_PATH, by which alone its two modules are found.
 * Its hook of Node's loader notes which settings a thread was started with.
 */
function settingsStandIn(folder) {
  const { script, kit } = judgedStandIn(folder, 'settings', {
    top: "const found = [require('by-a-hook'), require('by-node-path')].join(' and ');",
    build: "if (record.take) return record; throw new Error(`${Object.keys(process.env).length} settings, ${process.env.MAKERSMCP_TEST_KEY} read, a module ${found}, the thread given ${globalThis.given}`);",
  });
  const [store, packages, hook] = ['store.cjs', 'packages', 'hook.cjs'].map(name => path.join(folder, name));
  mkdirSync(path.join(packages, 'by-node-path'), { recursive: true });
  writeFileSync(store, "module.exports = 'by a hook';\n");
  // A package.json of its own, or a temporary folder inside a package of ES modules has Node read the file below as one.
  writeFileSync(path.join(packages, 'by-node-path', 'package.json'), JSON.stringify({ name: 'by-node-path', private: true }));
  writeFileSync(path.join(packages, 'by-node-path', 'index.js'), "module.exports = 'by NODE_PATH';\n");
  writeFileSync(hook, `globalThis.given = Object.keys(process.env).sort().join(' and ');\nconst Module = require('node:module');\nconst find = Module._resolveFilename;\nModule._resolveFilename = function (request, ...rest) { return request === 'by-a-hook' ? ${JSON.stringify(store)} : find.call(this, request, ...rest); };\n`);
  return { script, kit, env: { ...process.env, MAKERSMCP_TEST_KEY: 'a key', NODE_PATH: packages, NODE_OPTIONS: `--require ${JSON.stringify(hook)}` } };
}

// A kit's code finds none of the process's settings as it judges, which in a service's hold its keys. Its thread is given two of them,
// NODE_OPTIONS and NODE_PATH, which Node's own loader reads as the thread starts, so a kit whose modules only a hook of the loader
// finds, as Yarn's PnP hooks it, is judged as any other; the kit's code finds those two no more than the rest.
test('a kit\'s code finds none of the process\'s settings as it judges, while its modules are found by a hook of Node\'s loader or by NODE_PATH as in its own run', { timeout: 60_000 }, () => {
  const folder = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kits-')));
  try {
    const { script, kit, env } = settingsStandIn(folder);
    const run = spawnSync(process.execPath, ['--input-type=module', '-e', `
      const { kitRefusal } = await import(${JSON.stringify(new URL('../dist/judge.js', import.meta.url).href)});
      process.stdout.write(await kitRefusal(${JSON.stringify(script)}, ${JSON.stringify(kit)}, { name: 'fake_make', params: {} }, {}, ${JSON.stringify(NO_HURRY)}));
    `], { encoding: 'utf8', timeout: 30_000, env });
    assert.equal(run.stdout, '0 settings, undefined read, a module by a hook and by NODE_PATH, the thread given NODE_OPTIONS and NODE_PATH', run.stderr);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

// Node 22.0 to 22.4 refuse a thread a given NODE_OPTIONS that holds an option for the whole process, though makersmcp itself runs with
// it (tests/fixtures/node-22-4-worker.cjs), so the thread is started once more there with no settings given, and Node hands it a copy of
// all of them. A call is judged then as on any other Node, the kit's modules are found the same way and its code finds no setting
// either. Those Nodes read that NODE_OPTIONS up to such an option alone, so the hook is given in front of it here, and the test holds
// on them as well. The answer comes over the port the refused start was given, which that start had not handed over. A second refusal,
// or one for another reason, refuses the call as before, and nothing more is started.
test('a call is judged where Node refuses the judge\'s thread the NODE_OPTIONS makersmcp runs with, as 22.0 to 22.4 do, and the kit\'s code finds no setting then either', { timeout: 60_000 }, () => {
  const folder = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kits-')));
  try {
    const { script, kit, env } = settingsStandIn(folder);
    const run = spawnSync(process.execPath, ['--require', path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'node-22-4-worker.cjs'), '--input-type=module', '-e', `
      const { kitRefusal } = await import(${JSON.stringify(new URL('../dist/judge.js', import.meta.url).href)});
      const judged = [];
      for (const [line, refuse] of [[{}, []], [{ take: true }, []], [{}, [undefined, 'ERR_WORKER_INVALID_EXEC_ARGV']], [{}, ['ERR_WORKER_INIT_FAILED']]]) {
        globalThis.threadStarts.length = 0;
        globalThis.refuseStarts = refuse;
        const said = await kitRefusal(${JSON.stringify(script)}, ${JSON.stringify(kit)}, { name: 'fake_make', params: {} }, line, ${JSON.stringify(NO_HURRY)});
        judged.push([said, [...globalThis.threadStarts]]);
      }
      process.stdout.write(JSON.stringify([judged, Object.keys(process.env).sort().join(' and ')]));
    `], { encoding: 'utf8', timeout: 30_000, env: { ...env, NODE_OPTIONS: `${env.NODE_OPTIONS} --openssl-legacy-provider` } });
    assert.equal(run.status, 0, run.stderr);
    const [judged, settings] = JSON.parse(run.stdout);
    const refused = { given: ['NODE_OPTIONS', 'NODE_PATH'], refused: 'ERR_WORKER_INVALID_EXEC_ARGV' };
    assert.ok(settings.includes('MAKERSMCP_TEST_KEY'));
    assert.deepEqual(judged, [
      [`0 settings, undefined read, a module by a hook and by NODE_PATH, the thread given ${settings}`, [refused, { given: 'none' }]],
      [null, [refused, { given: 'none' }]],
      [unjudgedWords('settings'), [refused, { given: 'none', refused: 'ERR_WORKER_INVALID_EXEC_ARGV' }]],
      [unjudgedWords('settings'), [{ given: ['NODE_OPTIONS', 'NODE_PATH'], refused: 'ERR_WORKER_INIT_FAILED' }]],
    ]);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

// kitRefusal judges a kit whose kit file says judged, run from a package of the kit file's own name, and no other: a kit file
// without judged, or a script of another package, as a stand-in a kit path gives in a kit's place, is not judged, and no worker
// starts for it.
test('kitRefusal judges only a kit whose kit file says judged, run from its own package', async () => {
  const folder = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kits-')));
  try {
    const { script, kit } = judgedStandIn(folder, 'own', { build: "throw new Error('judged');" });
    assert.equal(await kitRefusal(script, kit, NO_TOOL, {}, NO_HURRY), 'judged');
    assert.equal(await kitRefusal(script, { ...kit, judged: undefined }, NO_TOOL, {}), undefined);
    assert.equal(await kitRefusal(script, { ...kit, package: 'another-package' }, NO_TOOL, {}), undefined);
    assert.ok(await judgesGone());
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

// The README says what a judgement may take and what each end of it does, with the bounds the code has, and docs/kits.md when a call
// goes on without one: a judgement out of its time refuses nothing here only once its worker has ended.
test('the README and docs/kits.md give the bounds of a judgement as the code has them, and say when one out of its time refuses the call', () => {
  const [readme, doc] = ['README.md', 'docs/kits.md'].map(name => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8'));
  const [time, gone] = [JUDGE_MS, JUDGE_GONE_MS].map(ms => `${ms / 1000} seconds`);
  for (const words of [
    `in a worker thread of its own, which finds none of your settings, at most ${JUDGES_AT_ONCE} at once and the rest waiting`,
    `${time} to answer, counted from its own start, and ended once the process's resident memory has grown by ${JUDGE_MEMORY_MOST / 2 ** 20} MiB since it began`,
    `cut at ${REFUSAL_MOST.toLocaleString('en-US')} characters`,
    `One that only runs out of its ${time}, as on a slow machine or a cold disk, refuses nothing on your own machine once its worker has ended: the call starts its job`,
    `A worker that has not ended within ${gone} more, as one the system holds in a read of a disk that does not answer, refuses the call there too, in makersmcp's words, so no job starts beside it.`,
    `On the hosted MakersMCP, where such a job would count as one of yours, a judgement that runs out of its ${time} refuses the call in those words as well.`,
  ]) assert.ok(readme.includes(words), `README: ${words}`);
  assert.ok(doc.includes(`a judgement that runs out of its ${time} lets the call go on to its job on your own machine, once its worker has ended`), 'docs/kits.md');
});

// Judgements past JUDGES_AT_ONCE wait for one to end, and each one's time counts from its own start. Eight times as many calls come
// at once, each of a build that sleeps for 900 ms and says when more than JUDGES_AT_ONCE have a file in the folder they share, its
// own among them. The last start 6.3 s after the first or later, past the 6 s each has, so a time counted from the call would leave
// them unjudged. A sleep takes no processor, so the test asks no more of a machine than a worker's start within the 5.1 s left, which took
// about 0.9 s here on four cores with other work on them (2026-12-22). A build that kept a processor busy for 600 ms, with 1.2 s
// each, failed on four cores, as GitHub's runners have.
test('judgements past those at once wait for one to end, each with its own time', { timeout: 120_000 }, async () => {
  const folder = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kits-')));
  try {
    const running = path.join(folder, 'running');
    mkdirSync(running);
    const { script, kit } = judgedStandIn(folder, 'slow', {
      top: "const fs = require('node:fs'); const path = require('node:path');",
      build: `const own = path.join(${JSON.stringify(running)}, String(record.n));
        fs.writeFileSync(own, '');
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 900);
        const beside = fs.readdirSync(${JSON.stringify(running)}).length;
        fs.rmSync(own);
        throw new Error('judged ' + record.n + (beside > ${JUDGES_AT_ONCE} ? ' with ' + beside + ' at once' : ''));`,
    });
    assert.ok(JUDGES_AT_ONCE >= 2 && JUDGES_AT_ONCE <= 16, `${JUDGES_AT_ONCE} at once`);
    const calls = Array.from({ length: 8 * JUDGES_AT_ONCE }, (_, n) => n);
    const said = await Promise.all(calls.map(n => kitRefusal(script, kit, NO_TOOL, { n }, { ms: 6000 })));
    assert.deepEqual(said, calls.map(n => `judged ${n}`));
    assert.ok(await judgesGone());
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

// A service's Start asks with where: 'hosted', where its tools take no out_dir, so a kit's --out stays as the kit wrote it, as in a
// failed job's words there, while on this machine it reads out_dir: launch-film's refusal of a folder one byte past its bound, which
// makersmcp's own check of that bound would refuse first, so the line is written as for a kit that takes 4,096 bytes there.
test('kitRefusal with where hosted writes a kit\'s --out as the kit wrote it, and on this machine as out_dir', async () => {
  const kit = kits.find(entry => entry.kit === 'launch-film');
  const installed = resolveKit(kit, kitPaths);
  assert.ok(installed.script, `launch-film cannot run here: ${installed.reason}`);
  const tool = kit.tools.find(entry => entry.name === 'plan_launch_film');
  const folder = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kits-')));
  try {
    const withKit = new Map([...USED_KITS, [kit.kit, { definition: kit, dir: installed.dir, script: installed.script, version: installed.version }]]);
    const { most } = tool.out;
    const line = checkedCall({ ...tool, out: { ...tool.out, most: 4096 } }, { url: 'https://acme.com', out_dir: folderOfBytes(folder, most + 1) }, folder, withKit);
    const local = await kitRefusal(installed.script, kit, tool, line, NO_HURRY);
    const hosted = await kitRefusal(installed.script, kit, tool, line, { ...NO_HURRY, where: 'hosted' });
    for (const [said, flag] of [[local, 'out_dir'], [hosted, '--out']]) {
      assert.ok(said.startsWith(`${flag} ${folder}`) && said.endsWith(`: give a folder whose whole path takes at most ${most} bytes`), said);
    }
    assert.equal(hosted, shownRefusal(inParameterWords(kitsOwn(installed, line), flagWords(kit, tool, 'hosted'))));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

// A kit file says judged only as true or false, and only for a kit whose input is params, which alone exports a build to judge.
test('a kit file\'s judged is true or false, for a kit whose input is params', () => {
  const musicfit = structuredClone(kits.find(entry => entry.kit === 'musicfit'));
  for (const judged of [true, false]) assert.doesNotThrow(() => validateKitDefinition({ ...musicfit, judged }), String(judged));
  assert.throws(() => validateKitDefinition({ ...musicfit, judged: 'yes' }), /judged is true or false, for a kit whose input is params/);
  const otherkit = JSON.parse(readFileSync(new URL('./fixtures/otherkit.json', import.meta.url), 'utf8'));
  assert.doesNotThrow(() => validateKitDefinition(otherkit));
  assert.throws(() => validateKitDefinition({ ...otherkit, judged: true }), /judged is true or false, for a kit whose input is params/);
});

// Each kit's main script, required in a fresh process and never as main, does no act and changes nothing there, and its build
// judges each call of a corpus with no act and no change either, each way out of the process stubbed to throw, settles in a turn
// of the event loop, and ends each call as it does here, in this process, where nothing is stubbed: the purity fixture of the
// kits (tests/fixtures/kit-purity.cjs, musicfit's test/fixtures/pure.js of cac0f02), which watches every module that reaches
// outside the process or reads the machine, fetch, process.env, the process's listeners, folder, clock, ids and streams, the
// clock, the machine's time zone and language, randomness and a module loaded in the build, and every own property of the global
// object, of its built-ins and of process, with the handles the process holds by kind. What it only notes is no act: the clock
// read and an object of Intl made as the kit loads, an address list made in memory and a Segmenter of graphemes, which the worker's
// own watch of the load (src/judge-worker.ts) lets by too. A kit whose build is not pure yet is held to the acts it does, apart, until
// its release: makersmcp's copy of the fixture notes those and lets them go on, so what the build does after one is watched too and
// each call ends as here. Its judgement runs in the worker meanwhile, held to the worker's time and memory.
const IMPURE = {};
// The calls whose verdict rests on the hour, apart from a kit's others: easypresskit holds the hour of an embargo against the clock and
// the time zones, and does nothing else for it.
const CLOCK = 'the clock';
const BY_THE_CLOCK = { easypresskit: ({ embargo }) => typeof embargo === 'string' && embargo !== 'lifted' };
const HARNESS = fileURLToPath(new URL('./fixtures/kit-purity.cjs', import.meta.url));
/**
 * The purity fixture's report on `script` over `corpus`, a list of { object } and { argv }, run in a process of its own, with its
 * stderr, the acts of `goesOn` noted in the build and let go on; a fixture that did not end at all fails here in words that say so.
 */
function purity(script, corpus, folder, goesOn = []) {
  const file = path.join(folder, `${path.basename(path.dirname(script))}-${path.basename(script)}.corpus.json`);
  writeFileSync(file, JSON.stringify(corpus));
  const run = spawnSync(process.execPath, [HARNESS, script, file, ...goesOn], { encoding: 'utf8', timeout: 120_000 });
  assert.equal(run.error?.code, undefined, `${script}: the purity fixture did not end in 120 s, as with a build that never returns`);
  assert.equal(run.status, 0, `${script}: ${run.stderr}`);
  return { ...JSON.parse(run.stdout), stderr: run.stderr };
}
test('the purity fixture lets a build named so read the clock and the time zones, and finds whatever else it does', () => {
  const folder = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kits-')));
  try {
    const script = path.join(folder, 'kit.cjs');
    writeFileSync(script, "const fs = require('node:fs');\nexports.readObject = object => object;\nexports.build = ({ asks }) => (asks === 'hour' ? new Date(Date.now()).getHours() < 24 && new Intl.DateTimeFormat('en', { timeZone: 'Europe/Istanbul' }).format(new Date(0)) : asks === 'number' ? new Intl.NumberFormat('en').format(1000) : fs.readFileSync(__filename, 'utf8'));\n");
    const corpus = ['hour', 'number', 'file'].map(asks => ({ object: { asks } }));
    const { build } = purity(script, corpus, folder, [CLOCK]);
    assert.deepEqual(build.outcomes, [{ taken: '"1/1/1970"' }, { refused: 'PURE STUB new Intl.NumberFormat(en)' }, { refused: `PURE STUB fs.readFileSync(${script.slice(0, 60)})` }]);
    assert.deepEqual(build.acts, ['build: the clock', 'build: new Intl.NumberFormat(en)', `build: fs.readFileSync(${script.slice(0, 60)})`]);
    // Without that name the clock is an act as any other.
    assert.deepEqual(purity(script, corpus.slice(0, 1), folder).build.outcomes, [{ refused: 'PURE STUB Date.now()' }]);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
/** A value as the purity fixture's report gives what a build returned: as JSON writes it, a bigint as text. */
const builtText = value => JSON.stringify(value, (key, inner) => (typeof inner === 'bigint' ? `${inner}n` : inner));
test('each kit\'s main script loads with no act and no change, and its build judges each call with no act but those held apart and ends it as here', { timeout: 180_000 }, async () => {
  const folder = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kits-')));
  try {
    for (const name of ['clip.mp4', 'words.srt', 'take.wav', 'film.json', 'K/brand.json']) {
      mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
      writeFileSync(path.join(folder, name), '{}');
    }
    for (const kit of kits) {
      const installed = resolveKit(kit, kitPaths);
      assert.ok(installed.script, `${kit.kit} cannot run here: ${installed.reason}`);
      const withKit = new Map([...USED_KITS, [kit.kit, { definition: kit, dir: installed.dir, script: installed.script, version: installed.version }]]);
      const lines = [];
      for (const tool of kit.tools.filter(entry => entry.stdin)) {
        try {
          lines.push(checkedCall(tool, {}, folder, withKit));
        } catch {
          // A tool whose required values need more than a placeholder.
        }
        for (const [toolName, param, value, , others = {}] of JUDGE_CASES[kit.kit] ?? []) {
          if (toolName !== tool.name) continue;
          try {
            lines.push(checkedCall(tool, { ...others, [param]: value }, folder, withKit));
          } catch {
            // makersmcp's own checks refused it.
          }
        }
      }
      assert.ok(lines.length >= 3, `${kit.kit}: ${lines.length} calls`);
      const byTheClock = BY_THE_CLOCK[kit.kit] ?? (() => false);
      const [timed, others] = [lines.filter(byTheClock), lines.filter(line => !byTheClock(line))];
      if (BY_THE_CLOCK[kit.kit]) assert.ok(timed.length > 0, `${kit.kit}: no call with an hour`);
      for (const [calls, impure] of [[others, IMPURE[kit.kit] ?? []], [timed, [CLOCK]]].filter(([some]) => some.length)) {
        const report = purity(installed.script, calls.map(object => ({ object })), folder, impure);
        const did = [...new Set(report.build.acts)];
        assert.equal(report.loadError, undefined, kit.kit);
        assert.equal(report.stderr, '', kit.kit);
        assert.deepEqual([report.load.acts, report.load.changed], [[], []], `${kit.kit}: its load did ${[...report.load.acts, ...report.load.changed].slice(0, 5).join(', ')}`);
        if (impure.length) assert.ok(did.length > 0, `${kit.kit}'s build does no act now: take it off IMPURE`);
        assert.deepEqual([did, report.build.changed], [impure.map(act => `build: ${act}`), []], `${kit.kit}: its build did ${[...did, ...report.build.changed].slice(0, 5).join(', ')}`);
        // Each call ends there as here, where nothing is stubbed.
        const { readObject, build } = createRequire(import.meta.url)(installed.script);
        const here = [];
        for (const line of calls) {
          try {
            let built = build(readObject(JSON.parse(JSON.stringify(line))));
            if (built && typeof built.then === 'function') built = await built;
            here.push({ taken: builtText(built) });
          } catch (error) {
            here.push({ refused: String(error?.message ?? error) });
          }
        }
        assert.deepEqual(report.build.outcomes, here, kit.kit);
      }
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

// The purity fixture finds each act a build makes, each change and act of a load, a build that waits on something outside the
// call, a load that leaves a handle open or ends the process, and nothing in a kit with no act, with small kits of its own made
// here, as its own test in musicfit holds it (test/pure.test.js of cac0f02), the acts the verify of b4e1bdc found the earlier
// fixture of makersmcp's missed among them: fetch, new fs.ReadStream, new net.Socket().connect, new dns.Resolver() and new Worker in
// a build, and at a load a timer from require('timers'), Object.prototype polluted, JSON.parse replaced, and process.umask and
// process.title set. What a load may read once or make in memory is noted, no act, and the clock and the machine's language stay
// acts in a build, whose verdict holds whatever the time or the machine.
/** A kit of the test's own in `folder`, beside a JSON file and a module to load: `top` runs as it loads, and its build the act its call names. */
function standIn(folder, top, acts = []) {
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, 'data.json'), '{}');
  writeFileSync(path.join(folder, 'data.mjs'), 'export default 1;\n');
  const script = path.join(folder, 'kit.cjs');
  writeFileSync(script, `'use strict';
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const dns = require('node:dns');
const tty = require('node:tty');
const v8 = require('node:v8');
const path = require('node:path');
const crypto = require('node:crypto');
const child_process = require('node:child_process');
const worker_threads = require('node:worker_threads');
${top}
const ACTS = [${acts.map(code => `() => ${code}`).join(',\n')}];
module.exports = {
  readObject: object => object,
  readArgv: argv => ({ act: Number(argv[0]) }),
  build: record => (record.act === undefined ? { pure: true } : ACTS[record.act]()),
};
`);
  return script;
}
// Each act of a build, as the fixture names it, beside the code that makes it; one that goes on is taken back by Node's console,
// or runs once the build has returned.
const BUILD_ACTS = [
  ['os.tmpdir()', /^build: os\.tmpdir\(\)$/],
  ['os.homedir()', /^build: os\.homedir\(\)$/],
  ['os.userInfo()', /^build: os\.userInfo\(\)$/],
  ['fetch("http://127.0.0.1:9/")', /^build: globalThis\.fetch\(http:\/\/127\.0\.0\.1:9\/\)$/],
  ['globalThis[Symbol.for("undici.globalDispatcher.1")].dispatch({ origin: "http://127.0.0.1:9", path: "/", method: "GET" }, {})', /^build: undici\.dispatch\(\)$/],
  ['require("./data.json")', /^build: module\._load\(\.\/data\.json\)$/],
  ['require("node:path")', /^build: module\._load\(node:path\)$/],
  // By the loader's own function in Node 22, by its hooks in Node 24.
  ['require.resolve("./data.json")', /^build: module(\._resolveFilename| resolved)\(\.\/data\.json\)$/],
  // Node.js 22.0.0 has no such function yet, so no build can call it there.
  ...(process.getBuiltinModule ? [['process.getBuiltinModule("node:fs")', /^build: process\.getBuiltinModule\(node:fs\)$/]] : []),
  ['import("./data.mjs")', /^build: module resolved\(\.\/data\.mjs\)$/],
  ['process.env.HOME', /^build: process\.env\.HOME read$/],
  ['"HOME" in process.env', /^build: process\.env\.HOME asked$/],
  ['Object.keys(process.env)', /^build: process\.env listed$/],
  ['(process.env.MAKERSMCP_PURE = "1")', /^build: process\.env\.MAKERSMCP_PURE set$/],
  ['child_process.execFileSync("true")', /^build: child_process\.execFileSync\(true\)$/],
  ['new worker_threads.Worker("0", { eval: true })', /^build: new worker_threads\.Worker\(0\)$/],
  ['net.connect(9, "127.0.0.1")', /^build: net\.connect\(9\)$/],
  ['fs.readFileSync(__filename)', /^build: fs\.readFileSync\(\//],
  ['fs.promises.readFile(__filename)', /^build: fs\/promises\.readFile\(\//],
  // Straight to makersmcp's own stdout, which is the MCP channel of a stdio server.
  ['fs.writeSync(1, "x")', /^build: fs\.writeSync\(1\)$/],
  ['dns.lookup("localhost", () => {})', /^build: dns\.lookup\(localhost\)$/],
  ['tty.isatty(1)', /^build: tty\.isatty\(1\)$/],
  ['v8.getHeapStatistics()', /^build: v8\.getHeapStatistics\(\)$/],
  ['process.stdout.write("x")', /^build: process\.stdout\.write$/],
  ['console.error("x")', /^build: process\.stderr\.write$/, 'goes on'],
  ['setTimeout(() => {}, 1)', /^build: \w+\.setTimeout\(\)$/],
  ['queueMicrotask(() => {})', /^build: globalThis\.queueMicrotask\(\)$/],
  ['process.nextTick(() => {})', /^build: process\.nextTick\(\)$/],
  ['process.on("exit", () => {})', /^build: process\.on\(exit\)$/],
  ['process.emit("exit")', /^build: process\.emit\(exit\)$/],
  ['process.cwd()', /^build: process\.cwd\(\)$/],
  ['path.resolve("x")', /^build: process\.cwd\(\)$/],
  ['process.chdir("/")', /^build: process\.chdir\(\/\)$/],
  ['process.umask()', /^build: process\.umask\(\)$/],
  ['process.binding("util")', /^build: process\.binding\(util\)$/],
  ['process.emitWarning("x")', /^build: process\.emitWarning\(x\)$/],
  ['process.report.getReport()', /^build: process\.report\.getReport\(\)$/],
  ['process.memoryUsage()', /^build: process\.memoryUsage\(\)$/],
  ['process.exit(0)', /^build: process\.exit\(0\)$/],
  ['process.kill(1, 0)', /^build: process\.kill\(1\)$/],
  ['process.pid', /^build: process\.pid read$/],
  ['process.argv', /^build: process\.argv read$/],
  ['process.hrtime.bigint()', /^build: process\.hrtime\.bigint\(\)$/],
  ['Date.now()', /^build: Date\.now\(\)$/],
  ['new Date()', /^build: new Date\(\)$/],
  ['Date()', /^build: Date\(\)$/],
  ['new Date(2026, 0, 1)', /^build: new Date\(2026\)$/],
  ['new Date(0).getHours()', /^build: Date\.prototype\.getHours\(\)$/],
  ['performance.now()', /^build: performance\.now\(\)$/],
  ['Math.random()', /^build: Math\.random\(\)$/],
  ['crypto.randomBytes(4)', /^build: crypto\.randomBytes\(4\)$/],
  ['crypto.randomUUID()', /^build: crypto\.randomUUID\(\)$/],
  ['globalThis.crypto.getRandomValues(new Uint8Array(4))', /^build: crypto(\.webcrypto)?\.getRandomValues\(\)$/],
  ['globalThis.crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt"])', /^build: crypto\.subtle\.generateKey\(/],
  ['"a".localeCompare("b")', /^build: String\.prototype\.localeCompare\(b\)$/],
  ['(1234.5).toLocaleString()', /^build: Number\.prototype\.toLocaleString\(\)$/],
  ['new Intl.DateTimeFormat()', /^build: new Intl\.DateTimeFormat\(\)$/],
  ['navigator.hardwareConcurrency', /^build: navigator\.hardwareConcurrency read$/],
  ['navigator.language', /^build: navigator\.language read$/],
  ['new fs.ReadStream(__filename)', /^build: new fs\.ReadStream\(\//],
  ['new fs.WriteStream("/dev/null")', /^build: new fs\.WriteStream\(\/dev\/null\)$/],
  ['new net.Socket().connect(9, "127.0.0.1")', /^build: new net\.Socket\(\)$/],
  ['new dns.Resolver()', /^build: new dns\.Resolver\(\)$/],
  ['crypto.pseudoRandomBytes(4)', /^build: crypto\.(pseudoRandomBytes|randomBytes)\(4\)$/],
  ['crypto.prng(4)', /^build: crypto\.(prng|randomBytes)\(4\)$/],
  ['module.constructor._stat(__filename)', /^build: module\._stat\(\//],
  ['void Promise.resolve().then(() => os.hostname())', /^build: os\.hostname\(\)$/, 'goes on'],
];
test('the purity fixture finds each act a build makes and stubs it to throw, what a load changes or does, a build that waits outside the call, a load that ends the process or leaves a handle open, and nothing in a kit with no act', { timeout: 120_000 }, () => {
  const folder = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kits-')));
  try {
    const built = purity(standIn(path.join(folder, 'build'), '', BUILD_ACTS.map(([code]) => code)), BUILD_ACTS.map((each, at) => ({ argv: [String(at)] })), folder);
    assert.equal(built.loadError, undefined);
    assert.deepEqual([built.load.acts, built.load.changed], [[], []]);
    for (const [at, [code, found, goesOn]] of BUILD_ACTS.entries()) {
      assert.ok(built.build.acts.some(each => found.test(each)), `${code}: ${found} in ${JSON.stringify(built.build.acts)}`);
      if (!goesOn) assert.match(built.build.outcomes[at].refused || '', /^PURE STUB /, code);
    }
    const top = `globalThis[Symbol('leak')] = 1;
globalThis.leak = 1;
Array.prototype.leak = function () {};
Object.defineProperty(Object.prototype, 'leak', { value: 1, configurable: true });
Error.stackTraceLimit = 50;
process.title = 'makersmcp-pure';
process.exitCode = 3;
process.umask(0o077);
process.chdir(__dirname);
process.env.MAKERSMCP_PURE = '1';
process.on('exit', () => {});
void process.stdin;
net.createServer().listen(0, '127.0.0.1');
require('node:timers').setTimeout(() => {}, 1000000);
Object.prototype.polluted = 1;
JSON.parse = text => text;
void Promise.resolve().then(() => os.hostname());
fs.readFileSync = function readFileSync() {};
require.extensions['.leak'] = function () {};
os.tmpdir();
void process.env.HOME;
Error.prepareStackTrace = (error, frames) => String(frames.length);`;
    const loaded = purity(standIn(path.join(folder, 'load'), top), [{ object: {} }], folder);
    assert.equal(loaded.loadError, undefined);
    for (const changed of ['globalThis.Symbol(leak)', 'globalThis.leak', 'Array.prototype.leak', 'Object.prototype.leak', 'Object.prototype.polluted', 'JSON.parse', 'Error.stackTraceLimit', 'Error.prepareStackTrace', 'process.title', 'process.exitCode', 'process.cwd()', 'process.umask()', 'process.env', 'listeners', 'module fs.readFileSync', 'Module._extensions..leak']) {
      assert.ok(loaded.load.changed.includes(changed), `${changed} in ${JSON.stringify(loaded.load.changed)}`);
    }
    for (const act of [/^load: process\.umask\(63\)$/, /^load: process\.chdir\(\//, /^load: process\.env\.MAKERSMCP_PURE set$/, /^load: process\.on\(exit\)$/, /^load: os\.tmpdir\(\)$/, /^load: process\.env\.HOME read$/, /^load: timers\.setTimeout\(\)$/, /^load: os\.hostname\(\)$/, /^load: new net\.Socket\(\)$/, /^load: net\.createServer\(\)$/]) {
      assert.ok(loaded.load.acts.some(each => act.test(each)), `${act} in ${JSON.stringify(loaded.load.acts)}`);
    }
    // The server and the timer stay open; stdin's pipe may show as well.
    assert.match(loaded.load.changed.find(each => each.startsWith('handles opened: ')) || '', /^handles opened: (PipeWrap, )?TCPServerWrap, Timeout$/);
    assert.match(loaded.stderr, /^pure\.js: the kit left [23] handles open \((PipeWrap, )?TCPServerWrap, Timeout\), so the fixture ends the process itself\n$/);
    // A build that waits on something outside the call, beside a handle the load left open: the fixture ends on its own and says so.
    const waits = purity(standIn(path.join(folder, 'waits'), 'setInterval(() => {}, 1000);', ['new Promise(() => {})', 'Promise.resolve(1)']), [{ argv: ['0'] }, { argv: ['1'] }], folder);
    assert.deepEqual(waits.build.outcomes, [{ unsettled: true }, { taken: '1' }]);
    assert.deepEqual(waits.build.acts, ["build: a promise not settled once the build's own work was done"]);
    assert.deepEqual([waits.load.acts, waits.load.changed], [['load: timers.setInterval()'], ['handles opened: Timeout']]);
    assert.equal(waits.stderr, 'pure.js: the kit left a handle open (Timeout), so the fixture ends the process itself\n');
    const noted = purity(standIn(path.join(folder, 'noted'), "const list = new net.BlockList(); list.addAddress('10.0.0.1'); const began = Date.now(); const words = new Intl.Segmenter(undefined, { granularity: 'word' }); const english = new Intl.Segmenter('en', { granularity: 'word' });",
      ['Date.now()', 'new net.BlockList()', 'words.segment("a b")']), [{ argv: ['0'] }, { argv: ['1'] }, { argv: ['2'] }], folder);
    assert.deepEqual([noted.loadError, noted.load.acts, noted.load.changed], [undefined, [], []]);
    for (const each of ['load: new net.BlockList()', 'load: Date.now()', 'load: new Intl.Segmenter()', 'load: new Intl.Segmenter(en)']) assert.ok(noted.load.noted.includes(each), `${each} in ${JSON.stringify(noted.load.noted)}`);
    assert.deepEqual([noted.build.acts, noted.build.noted], [['build: Date.now()', 'build: Intl.Segmenter.prototype.segment(a b)'], ['build: new net.BlockList()']]);
    assert.deepEqual(noted.build.outcomes.map(each => each.refused), ['PURE STUB Date.now()', undefined, 'PURE STUB Intl.Segmenter.prototype.segment(a b)']);
    const ends = purity(standIn(path.join(folder, 'ends'), 'process.exit(0);'), [{ object: {} }], folder);
    assert.match(ends.loadError, /^PURE STUB process\.exit\(0\)$/);
    assert.deepEqual(ends.load.acts, ['load: process.exit(0)']);
    const clean = purity(standIn(path.join(folder, 'clean'), 'const leak = new Date(0).getTime() + Date.UTC(2026, 0, 1) + Number("1.5");'), [{ object: {} }, { object: { a: 1 } }], folder);
    assert.deepEqual([clean.loadError, clean.load, clean.build.acts, clean.build.noted, clean.build.changed, clean.stderr], [undefined, { acts: [], noted: [], changed: [] }, [], [], [], '']);
    assert.deepEqual(clean.build.outcomes, [{ taken: '{"pure":true}' }, { taken: '{"pure":true}' }]);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

// A build that asks for the folder its process runs in and takes any throw for an answer, as easycaptionkit 0.2.0's does (startRefusal
// in its lib/paths.js), would end each call at the stub's throw, and what it does after that would never be seen: with that one act
// noted and let go on, a setting it reads or a file it writes after it is found, and its call ends as it does here.
test('the purity fixture notes an act held apart and lets it go on, so it finds what a build does after it, which a throw the build takes for an answer hides', () => {
  const folder = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kits-')));
  try {
    const written = path.join(folder, 'written');
    const start = `const judged = then => {
  try {
    process.cwd();
  } catch {
    throw new Error('the folder it was started in is not there');
  }
  return then();
};`;
    const script = standIn(path.join(folder, 'after'), start, ['judged(() => process.env.HOME)', `judged(() => fs.writeFileSync(${JSON.stringify(written)}, 'x'))`, "judged(() => 'judged')"]);
    const calls = [0, 1, 2].map(at => ({ argv: [String(at)] }));
    const hidden = purity(script, calls, folder).build;
    assert.deepEqual([[...new Set(hidden.acts)], hidden.outcomes], [['build: process.cwd()'], calls.map(() => ({ refused: 'the folder it was started in is not there' }))]);
    const { acts, outcomes } = purity(script, calls, folder, ['process.cwd()']).build;
    const write = `fs.writeFileSync(${written.slice(0, 60)})`;
    assert.deepEqual(acts, ['build: process.cwd()', 'build: process.env.HOME read', 'build: process.cwd()', `build: ${write}`, 'build: process.cwd()']);
    assert.deepEqual(outcomes, [{ refused: 'PURE STUB process.env.HOME read' }, { refused: `PURE STUB ${write}` }, { taken: '"judged"' }]);
    assert.equal(existsSync(written), false);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

/**
 * A folder's path of exactly `bytes` bytes below `base`, in names of at most 251 bytes, which need not be there.
 */
function folderOfBytes(base, bytes) {
  let folder = base;
  for (let n = 0; Buffer.byteLength(folder) < bytes; n++) {
    const room = bytes - Buffer.byteLength(folder) - 1;
    assert.ok(room >= 1, `no folder of ${bytes} bytes below ${base}`);
    const take = room > 251 ? Math.min(250, room - 2) : room;
    folder = path.join(folder, `${n % 10}${'o'.repeat(take - 1)}`);
  }
  assert.equal(Buffer.byteLength(folder), bytes);
  return folder;
}

// Every kit holds the path of the folder it is handed to save in to a bound of its own before any work, so that what a run makes
// there fits in the 4095 bytes a path may have on Linux. Each tool that hands one (out.flag) gives that bound (out.most), and
// makersmcp refuses a longer one before anything starts: at the bound the kit takes the folder, past it the kit and makersmcp refuse
// it, with a brand given as with none, as launch-film counts the brand/ in the run's part folder there for both.
for (const kit of kits) {
  const installed = resolveKit(kit, kitPaths);
  const dry = Object.hasOwn(DRY_RUNS, kit.kit);
  const tools = kit.tools.filter(tool => tool.out?.flag);
  test(`${kit.kit}: the kit takes the folder to save in at the bound its tools give, and refuses one past it as makersmcp does`, { skip: DRY_RUNS[kit.kit] === true && !hasFfmpeg && 'its dry run needs ffmpeg' }, async () => {
    assert.ok(installed.script, `${kit.kit} cannot run here: ${installed.reason}`);
    assert.ok(tools.length, kit.kit);
    const folder = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kits-'));
    const kitRun = object => (dry ? dryRunObject(installed, object, folder) : builtObject(installed, object));
    const withKit = new Map([...USED_KITS, [kit.kit, { definition: kit, dir: '', script: '', version: '' }]]);
    try {
      mkdirSync(path.join(folder, 'K'));
      writeFileSync(path.join(folder, 'K', 'brand.json'), JSON.stringify({ version: 1, name: 'Acme' }));
      for (const tool of tools) {
        const { most } = tool.out;
        const at = folderOfBytes(folder, most);
        const past = folderOfBytes(folder, most + 1);
        for (const input of Object.hasOwn(tool.params, 'brand') ? [{}, { brand: 'K' }] : [{}]) {
          const label = `${tool.name}${input.brand ? ' with a brand' : ''}`;
          const object = checkedCall(tool, { ...input, out_dir: at }, folder);
          assert.equal(object.out, at, label);
          const taken = await kitRun(object);
          assert.ok(taken.ran, `${label}, a folder of ${most} bytes: the kit refused it:\n${taken.result.stderr}`);
          assert.throws(() => checkedCall(tool, { ...input, out_dir: past }, folder, withKit), {
            message: `out_dir: ${kit.kit} takes at most ${most.toLocaleString('en-US')} bytes in the path of the folder it saves in, and was given one of ${(most + 1).toLocaleString('en-US')} as a whole path.`,
          }, label);
          const refused = await kitRun({ ...object, out: past });
          assert.equal(refused.ran, false, `${label}, a folder of ${most + 1} bytes: the kit took it, so makersmcp's bound is below the kit's`);
        }
      }
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
}

test('the README and docs/kits.md give the bounds of a folder to save in as the kit files do', () => {
  const most = (kit, tool) => kits.find(entry => entry.kit === kit).tools.find(entry => entry.name === tool).out.most;
  const reframe = most('reframekit', 'reframe_video');
  const text = name => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
  const film = most('launch-film', 'make_launch_film');
  assert.deepEqual([most('launch-film', 'plan_launch_film'), most('launch-film', 'make_launch_stills')], [film, film]);
  const examples = `like ${reframe.toLocaleString('en-US')} bytes for reframekit, ${film.toLocaleString('en-US')} for launch-film's film, plan and stills of a website and ${most('easyfontkit', 'make_font_kit').toLocaleString('en-US')} for easyfontkit, so a longer one starts nothing too`;
  assert.ok(text('README.md').includes(examples), examples);
  assert.ok(text('docs/kits.md').includes(`like ${reframe} for reframekit's reframe_video`));
});

// launch-film holds the address it reads to 8192 bytes written in full too, as it hands it to easybrandkit (its normaliseUrl):
// https:// before one with no http:// or https://, and each character a web address does not hold as it is percent-encoded.
// makersmcp counts it so for its url and for make_launch_stills' source given as an address (mostInFull). Of the three addresses
// launch-film's own fix was tried on, makersmcp takes one only with its scheme, so it refuses the two without it as no address
// before it counts them, where launch-film refuses them written in full, and the one of 8192 bytes so starts with both.
test('launch-film: makersmcp counts the address written in full as the kit does, and refuses what it refuses', () => {
  const launchFilm = resolveKit(kits.find(kit => kit.kit === 'launch-film'), kitPaths);
  assert.ok(launchFilm.script, `launch-film cannot run here: ${launchFilm.reason}`);
  const folder = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kits-'));
  const many = count => count.toLocaleString('en-US');
  try {
    const wide = `example.com/${'\u00fc'.repeat(3000)}`;
    const plain = `example.com/${'a'.repeat(8173)}`;
    const exact = `https://example.com/${'\u00fc'.repeat(1000)}${'a'.repeat(2172)}`;
    assert.deepEqual([wide, plain, exact].map(address => Buffer.byteLength(address)), [6012, 8185, 4192]);
    for (const [name, member] of [['make_launch_film', 'url'], ['plan_launch_film', 'url'], ['make_launch_stills', 'source']]) {
      const entry = kits.find(kit => kit.kit === 'launch-film').tools.find(each => each.name === name);
      const command = { make_launch_film: 'make', plan_launch_film: 'plan', make_launch_stills: 'stills' }[name];
      const kitSaid = address => builtObject(launchFilm, { command, [member]: address, out: path.join(folder, 'film') }).result.stderr;
      assert.match(kitSaid(wide), /^The address given is 6012 bytes, and 18020 written in full as a web address, with its scheme and percent-encoding, longer than the 8192 launch-film reads/, name);
      assert.match(kitSaid(plain), /^The address given is 8185 bytes, and 8193 written in full as a web address/, name);
      assert.equal(builtObject(launchFilm, { command, [member]: exact, out: path.join(folder, 'film') }).ran, true, name);
      // makersmcp takes no address without its scheme, and refuses each with it in the kit's count.
      for (const address of [wide, plain]) assert.throws(() => checkedCall(entry, { [member]: address }, folder), Error, `${name} ${address.slice(0, 20)}`);
      assert.throws(() => checkedCall(entry, { [member]: `https://${wide}` }, folder), { message: `${member}: the kit takes at most 8,192 bytes here, and was given 6,020, and ${many(18020)} written in full as a web address, with its scheme and percent-encoding.` }, name);
      assert.throws(() => checkedCall(entry, { [member]: `https://${plain}` }, folder), { message: `${member}: the kit takes at most 8,192 bytes here, and was given 8,193.` }, name);
      assert.equal(checkedCall(entry, { [member]: exact }, folder)[member], exact, name);
      assert.match(kitSaid(`https://${wide}`), /^The address given is 6020 bytes, and 18020 written in full/, name);
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

// most bounds a text, a list or a repeat, a whole number of bytes from 1 to 64 MiB, and mostItems a list or a repeat, a whole number
// of items from 1 to 10,000, mostUnits a string, mostInFull an address with most, and out.most a folder handed with out.flag, as a
// kit file loads.
test('a kit file\'s most, mostItems, mostUnits, mostInFull and out.most are held to their kinds as it loads', () => {
  const fakekit = JSON.parse(readFileSync(new URL('./fixtures/fakekit.json', import.meta.url), 'utf8'));
  const loads = (definition, param, fields) => () => {
    const copy = structuredClone(definition);
    Object.assign(copy.tools[0].params[param], fields);
    validateKitDefinition(copy);
  };
  for (const [param, fields] of [['url', { most: 8192 }], ['sizes', { most: 1 }], ['page', { most: 64 * 1024 * 1024, mostItems: 10_000 }], ['sizes', { mostItems: 1 }]]) {
    assert.doesNotThrow(loads(fakekit, param, fields), `${param} ${JSON.stringify(fields)}`);
  }
  for (const most of [0, -1, 1.5, '8192', 64 * 1024 * 1024 + 1, null]) {
    assert.throws(loads(fakekit, 'url', { most }), /fake_make\.url: most is the most bytes of UTF-8 the kit takes of the value, a whole number from 1 to 67108864, like 8192/, String(most));
  }
  for (const param of ['deep', 'count']) assert.throws(loads(fakekit, param, { most: 10 }), new RegExp(`fake_make\\.${param}: only a text, a list or a repeat takes most`));
  for (const mostItems of [0, 10_001, 2.5, '10']) {
    assert.throws(loads(fakekit, 'page', { mostItems }), /fake_make\.page: mostItems is the most items the kit takes, a whole number from 1 to 10000/, String(mostItems));
  }
  assert.throws(loads(fakekit, 'url', { mostItems: 10 }), /fake_make\.url: only a list, a repeat or a paths takes mostItems/);
  // mostUnits bounds a string alone, in place of most, a whole number of UTF-16 code units from 1 to 64 Mi, with mostUnitsUnquoted
  // true or false beside it.
  const named = structuredClone(fakekit);
  named.tools[0].params.name = { type: 'string', flag: '--name', description: 'A name.' };
  for (const fields of [{ mostUnits: 100 }, { mostUnits: 1, mostUnitsUnquoted: true }, { mostUnits: 64 * 1024 * 1024, mostUnitsUnquoted: false }]) {
    assert.doesNotThrow(loads(named, 'name', fields), JSON.stringify(fields));
  }
  for (const mostUnits of [0, -1, 1.5, '100', 64 * 1024 * 1024 + 1, null]) {
    assert.throws(loads(named, 'name', { mostUnits }), /fake_make\.name: mostUnits is the most UTF-16 code units the kit takes of the value, a whole number from 1 to 67108864, like 100/, String(mostUnits));
  }
  for (const param of ['url', 'sizes', 'page', 'count']) assert.throws(loads(named, param, { mostUnits: 10 }), new RegExp(`fake_make\\.${param}: only a string takes mostUnits`));
  assert.throws(loads(named, 'name', { mostUnits: 10, most: 10 }), /fake_make\.name: mostUnits goes in place of most, for a kit that counts the value in UTF-16 code units/);
  for (const fields of [{ mostUnitsUnquoted: true }, { mostUnits: 10, mostUnitsUnquoted: 'yes' }, { mostUnits: 10, mostUnitsUnquoted: null }]) {
    assert.throws(loads(named, 'name', fields), /fake_make\.name: mostUnitsUnquoted is true or false, with mostUnits/, JSON.stringify(fields));
  }
  // mostInFull holds a url or a url_or_path with most to that bound written in full too.
  for (const [param, fields] of [['url', { most: 8192, mostInFull: true }], ['url', { most: 8192, mostInFull: false }]]) assert.doesNotThrow(loads(fakekit, param, fields), JSON.stringify(fields));
  for (const [param, fields] of [['url', { mostInFull: true }], ['url', { most: 8192, mostInFull: 'yes' }], ['sizes', { most: 10, mostInFull: true }], ['page', { most: 10, mostInFull: true }]]) {
    assert.throws(loads(fakekit, param, fields), new RegExp(`fake_make\\.${param}: mostInFull is true or false, with most, for a url or a url_or_path`), JSON.stringify(fields));
  }
  // out.most bounds the folder a tool hands its kit with out.flag, a whole number of bytes from 1 to 64 MiB.
  const outLoads = fields => () => {
    const copy = structuredClone(fakekit);
    Object.assign(copy.tools[0].out, fields);
    validateKitDefinition(copy);
  };
  assert.doesNotThrow(outLoads({ most: 3553 }));
  assert.doesNotThrow(outLoads({ most: 64 * 1024 * 1024 }));
  for (const fields of [{ most: 0 }, { most: 1.5 }, { most: '4096' }, { most: 64 * 1024 * 1024 + 1 }, { most: null }, { most: 4096, flag: undefined }]) {
    assert.throws(outLoads(fields), /fake_make: out\.most is the most bytes of UTF-8 the kit takes in the path of the folder it is handed, a whole number from 1 to 67108864, like 3553, for a tool whose folder the agent gives with out\.flag/, JSON.stringify(fields));
  }
});

/** The required arguments of a tool, each a value of its kind that buildCommand takes without a file: an address or an enum's first value. */
function requiredOf(tool) {
  return Object.fromEntries(Object.entries(tool.params).filter(([, param]) => param.required)
    .map(([name, param]) => [name, param.type === 'enum' ? param.values[0] : param.type === 'string' ? '30' : 'https://example.com']));
}

async function withLaunchFilm(callback, { backendEnv, ...options } = {}) {
  const outDir = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kits-'));
  const backend = backendEnv ? new LocalBackend({ baseDir: outDir, kitPaths, env: backendEnv }) : undefined;
  const server = createMcpServer({ kits: ['launch-film'], outDir, ...(backend ? { backend } : {}), ...options });
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  try {
    await callback(client, outDir);
  } finally {
    await client.close();
    await server.close();
    rmSync(outDir, { recursive: true, force: true });
  }
}

const launchFilm = resolveKit(kits.find(kit => kit.kit === 'launch-film'));

/**
 * Why launch-film cannot start Chrome from this temp folder, in its own words, or false. On Linux it puts stand-ins for
 * xdg-open first on its Chrome's PATH from the temp folder, and refuses before it starts one, as a plan from an address does
 * first, where that folder's path holds PATH's delimiter or takes more bytes than the socket Chrome makes in a folder there
 * leaves room for (its src/chrome.js openerFolder, with SOCKET_ROOM from src/out.js). A test that needs launch-film past that
 * check skips there, as a user's TMPDIR can be anything.
 */
const LAUNCH_FILM_TEMP = (() => {
  const installed = resolveKit(kits.find(kit => kit.kit === 'launch-film'), kitPaths);
  if (process.platform !== 'linux' || !installed.dir) return false;
  const temp = os.tmpdir();
  if (temp.includes(path.delimiter)) {
    return `launch-film cannot put its stand-ins for xdg-open first on Chrome's PATH from the temp folder ${temp}, as PATH reads the "${path.delimiter}" in its path as the end of a folder`;
  }
  const { SOCKET_ROOM } = createRequire(path.join(installed.dir, 'package.json'))('./src/out.js');
  return Buffer.byteLength(temp) > SOCKET_ROOM
    && `launch-film cannot start Chrome from the temp folder ${temp}, as the socket Chrome makes in a folder there would have a path longer than the 107 bytes a socket's path may have: its path takes ${Buffer.byteLength(temp)} bytes, and at most ${SOCKET_ROOM} leaves room`;
})();

test('plan_launch_film never deletes a brand folder of the user\'s, and the tools say they may replace one', async () => {
  await withLaunchFilm(async (client, outDir) => {
    const write = (file, body) => {
      mkdirSync(path.dirname(path.join(outDir, file)), { recursive: true });
      writeFileSync(path.join(outDir, file), body);
    };
    // A brand kit made elsewhere, the page's words so nothing is fetched, and the team's own brand/ folder.
    write('easybrandkit-acme.com/brand.json', JSON.stringify({
      version: 1, name: 'Acme', url: 'https://acme.com',
      colors: [{ hex: '#112233', role: 'primary' }, { hex: '#ffcc00', role: 'button' }],
    }));
    write('words.json', JSON.stringify({
      title: 'Acme widgets', description: 'Acme makes widgets for teams.',
      headings: [{ level: 1, text: 'Widgets for every team' }, { level: 2, text: 'Fast setup' }, { level: 2, text: 'Clear pricing' }],
      ctas: [], paragraphs: [], jsonld: [],
    }));
    write('project/brand/team-logo.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>');
    write('project/brand/guidelines.md', '# Team guidelines\n');
    // A brand/ whose brand.json is the team's own design tokens, next to their logo.
    write('tokens/brand/brand.json', JSON.stringify({ color: { primary: { value: '#0055ff' } } }));
    write('tokens/brand/team-logo.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>');
    const plan = (out_dir, more = {}) => ended(client, {
      name: 'plan_launch_film',
      arguments: { url: 'https://acme.com', brand: 'easybrandkit-acme.com', words: 'words.json', out_dir, ...more },
    });
    const files = folder => readdirSync(path.join(outDir, folder)).sort();

    const refused = await plan('project');
    assert.equal(refused.isError, true);
    assert.match(text(refused), /not started[\s\S]*already holds other files[\s\S]*Give another out_dir/);
    assert.deepEqual(files('project/brand'), ['guidelines.md', 'team-logo.svg']);

    for (const more of [{}, { url: 'https://apps.apple.com/us/app/acme/id1234567890', brand: undefined }]) {
      const tokens = await plan('tokens', more);
      assert.equal(tokens.isError, true, JSON.stringify(more));
      assert.match(text(tokens), /not started[\s\S]*brand\.json is not one a kit made \(no "version": 1 in it\)/);
      assert.deepEqual(files('tokens/brand'), ['brand.json', 'team-logo.svg']);
      assert.match(readFileSync(path.join(outDir, 'tokens', 'brand', 'brand.json'), 'utf8'), /#0055ff/);
    }

    const fresh = await plan('fresh');
    assert.equal(resultFacts(fresh).status, 'done', text(fresh));
    assert.ok(existsSync(path.join(outDir, 'fresh', 'film.json')));
    assert.deepEqual(resultFacts(fresh).files.map(file => file.path).sort(), [path.join('brand', 'brand.json'), 'film.json', 'words.json']);

    // A brand/ an earlier run made is the kit's to replace, until a file is added to it by hand.
    const again = await plan('fresh');
    assert.equal(resultFacts(again).status, 'done', text(again));
    write('fresh/brand/our-notes.md', '# Our notes\n');
    const noted = await plan('fresh');
    assert.equal(noted.isError, true);
    assert.match(text(noted), /not started[\s\S]*brand holds our-notes\.md, which its brand\.json does not list/);
    assert.deepEqual(files('fresh/brand'), ['brand.json', 'our-notes.md']);

    const { tools } = await client.listTools();
    for (const name of ['make_launch_film', 'plan_launch_film', 'make_launch_stills']) {
      const entry = tools.find(item => item.name === name);
      assert.equal(entry.annotations.destructiveHint, true, name);
      const when = name === 'make_launch_stills' ? 'for an App Store page' : 'when given brand, or for an App Store page';
      assert.ok(entry.inputSchema.properties.out_dir.description.includes(
        ` The kit deletes the brand/ folder in it and makes it again ${when}, so it does not start then while that folder holds a file other than a kit's own that would be lost.`
        + ' Otherwise it makes the kit in brand/ again where it is, so it does not start while brand/ holds a file named like a kit\'s own, in any letter case, that its brand.json does not list.',
      ), name);
    }
    assert.match(tools.find(item => item.name === 'plan_launch_film').inputSchema.properties.out_dir.description, / To use that brand\/ folder where it is, give brand as out_dir with \/brand added, written the same way\.$/);
    // A check writes its report over an earlier one's in the same folder.
    assert.equal(tools.find(item => item.name === 'check_video').annotations.destructiveHint, true);
  });
});

// A brand kit and the page's words, so a plan reads nothing from the network.
const ACME_KIT = { version: 1, name: 'Acme', url: 'https://acme.com', colors: [{ hex: '#112233', role: 'primary' }, { hex: '#ffcc00', role: 'button' }] };
const ACME_WORDS = {
  title: 'Acme widgets', description: 'Acme makes widgets for teams.',
  headings: [{ level: 1, text: 'Widgets for every team' }, { level: 2, text: 'Fast setup' }, { level: 2, text: 'Clear pricing' }],
  ctas: [], paragraphs: [], jsonld: [],
};
const fakeEasybrandkit = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'fake-easybrandkit');

test('plan_launch_film plans again from the kit folder it copied, with the files that folder holds', { skip: process.platform === 'win32' && 'Windows makes links only with rights' }, async () => {
  await withLaunchFilm(async (client, outDir) => {
    const write = (file, body) => {
      mkdirSync(path.dirname(path.join(outDir, file)), { recursive: true });
      writeFileSync(path.join(outDir, file), body);
    };
    // A kit kept with a note, a .gitkeep and its fonts: launch-film copies all of it into brand/.
    write('kit-with-note/brand.json', JSON.stringify(ACME_KIT));
    write('kit-with-note/notes.md', '# Kept with the kit\n');
    write('kit-with-note/.gitkeep', '');
    write('kit-with-note/fonts/brand.woff2', 'font');
    write('other-kit/brand.json', JSON.stringify({ ...ACME_KIT, name: 'Other' }));
    write('words.json', JSON.stringify(ACME_WORDS));
    const plan = brand => ended(client, {
      name: 'plan_launch_film',
      arguments: { url: 'https://acme.com', brand, words: 'words.json', out_dir: 'film' },
    });
    const files = folder => readdirSync(path.join(outDir, folder), { recursive: true }).map(String).sort();
    const kept = ['.gitkeep', 'brand.json', 'fonts', path.join('fonts', 'brand.woff2'), 'notes.md'];

    for (const round of [1, 2]) {
      const result = await plan('kit-with-note');
      assert.equal(resultFacts(result)?.status, 'done', `round ${round}: ${text(result)}`);
      assert.deepEqual(files('film/brand'), kept);
    }
    // Another kit would not bring the note back.
    const other = await plan('other-kit');
    assert.equal(other.isError, true);
    assert.match(text(other), /not started[\s\S]*film\/brand holds \.gitkeep, fonts\/ and notes\.md, which its brand\.json does not list and the copy would not bring back/);
    assert.deepEqual(files('film/brand'), kept);
    assert.deepEqual(files('kit-with-note'), kept);
    // A kit whose note and fonts are links to the same bytes elsewhere in it brings them back: the copy follows such a link and makes
    // plain files.
    write('linked-kit/brand.json', JSON.stringify(ACME_KIT));
    write('linked-kit/.gitkeep', '');
    write('linked-kit/kept/notes.md', '# Kept with the kit\n');
    write('linked-kit/kept/fonts/brand.woff2', 'font');
    symlinkSync(path.join('kept', 'notes.md'), path.join(outDir, 'linked-kit', 'notes.md'));
    symlinkSync(path.join('kept', 'fonts'), path.join(outDir, 'linked-kit', 'fonts'));
    const linked = await plan('linked-kit');
    assert.equal(resultFacts(linked)?.status, 'done', text(linked));
    assert.deepEqual(files('film/brand'), files('linked-kit'));
    assert.ok(['notes.md', 'fonts'].every(name => !lstatSync(path.join(outDir, 'film', 'brand', name)).isSymbolicLink()));
    assert.equal(readFileSync(path.join(outDir, 'film', 'brand', 'notes.md'), 'utf8'), '# Kept with the kit\n');
    // One with a link that leads out of it, as a kit from someone else can hold one to a file of the user's, is refused by the kit
    // before it copies anything, a link to a file and one to a folder alike.
    write('private/plan.md', '# Not for the film\n');
    for (const [kit, name, target, what] of [['file-out', 'notes.md', path.join('private', 'plan.md'), 'file'], ['folder-out', 'notes', 'private', 'folder']]) {
      write(`${kit}/brand.json`, JSON.stringify(ACME_KIT));
      symlinkSync(path.join(outDir, target), path.join(outDir, kit, name));
      const out = await ended(client, { name: 'plan_launch_film', arguments: { url: 'https://acme.com', brand: kit, words: 'words.json', out_dir: `${kit}-film` } });
      assert.equal(resultFacts(out)?.status, 'failed', text(out));
      assert.ok(text(out).includes(`${path.join(kit, name)} leads out of the kit's folder through a link: put the ${what} itself there`), text(out));
      assert.ok(!existsSync(path.join(outDir, `${kit}-film`)), kit);
    }
    // So does what a link in brand/ to a folder leads to, when the kit given holds the same files there: the link goes with
    // brand/, the copy puts a plain folder in its place, and the folder the link led to stays as it was.
    write('team/sheets/plan.md', '# Plan\n');
    write('sheets-kit/brand.json', JSON.stringify(ACME_KIT));
    write('sheets-kit/sheets/plan.md', '# Plan\n');
    write('sheets-film/brand/brand.json', JSON.stringify(ACME_KIT));
    symlinkSync(path.join(outDir, 'team', 'sheets'), path.join(outDir, 'sheets-film', 'brand', 'sheets'));
    const sheets = await ended(client, {
      name: 'plan_launch_film',
      arguments: { url: 'https://acme.com', brand: 'sheets-kit', words: 'words.json', out_dir: 'sheets-film' },
    });
    assert.equal(resultFacts(sheets)?.status, 'done', text(sheets));
    assert.ok(!lstatSync(path.join(outDir, 'sheets-film', 'brand', 'sheets')).isSymbolicLink());
    assert.equal(readFileSync(path.join(outDir, 'sheets-film', 'brand', 'sheets', 'plan.md'), 'utf8'), '# Plan\n');
    assert.deepEqual(files('team'), ['sheets', path.join('sheets', 'plan.md')]);
    // Nor does a brand/ that is itself a link out of the film's folder stop a plan from a kit given, as it does one given none: the link
    // makes way for the copy, and the folder it led to stays as it was.
    write('shared/brand.json', JSON.stringify({ ...ACME_KIT, name: 'Shared' }));
    mkdirSync(path.join(outDir, 'shared-film'));
    symlinkSync(path.join(outDir, 'shared'), path.join(outDir, 'shared-film', 'brand'));
    const shared = await ended(client, {
      name: 'plan_launch_film',
      arguments: { url: 'https://acme.com', brand: 'other-kit', words: 'words.json', out_dir: 'shared-film' },
    });
    assert.equal(resultFacts(shared)?.status, 'done', text(shared));
    assert.ok(!lstatSync(path.join(outDir, 'shared-film', 'brand')).isSymbolicLink());
    const named = folder => JSON.parse(readFileSync(path.join(outDir, folder, 'brand.json'), 'utf8')).name;
    assert.deepEqual([files('shared-film/brand'), named('shared-film/brand'), files('shared'), named('shared')], [['brand.json'], 'Other', ['brand.json'], 'Shared']);
  });
});

// launch-film plans from the address, so it tries the stand-ins its Chrome gets before easybrandkit reads it.
test('plan_launch_film from a website has easybrandkit make brand/ again where it is, keeping a file of the user\'s', { skip: LAUNCH_FILM_TEMP }, async () => {
  await withLaunchFilm(async (client, outDir) => {
    const write = (file, body) => {
      mkdirSync(path.dirname(path.join(outDir, file)), { recursive: true });
      writeFileSync(path.join(outDir, file), body);
    };
    write('words.json', JSON.stringify(ACME_WORDS));
    write('project/brand/team-logo.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>');
    const plan = out_dir => ended(client, {
      name: 'plan_launch_film',
      arguments: { url: 'https://acme.com', words: 'words.json', out_dir },
    });
    const files = folder => readdirSync(path.join(outDir, folder)).sort();

    const first = await plan('site');
    assert.equal(resultFacts(first)?.status, 'done', text(first));
    assert.deepEqual(files('site/brand'), ['BRAND.md', 'brand.json']);
    // A note added to that kit stays: easybrandkit replaces only the kit's own files.
    write('site/brand/our-notes.md', '# Our notes\n');
    const again = await plan('site');
    assert.equal(resultFacts(again)?.status, 'done', text(again));
    assert.deepEqual(files('site/brand'), ['BRAND.md', 'brand.json', 'our-notes.md']);
    assert.equal(readFileSync(path.join(outDir, 'site', 'brand', 'our-notes.md'), 'utf8'), '# Our notes\n');

    // easybrandkit works on launch-film's copy of brand/, which takes the folder's place and follows a link that stays in brand/, or
    // in the film's folder for brand/ itself, so such a link becomes a plain copy of the file or the folder it leads to, and nothing
    // changes where it leads.
    for (const name of ['linked', 'moved']) assert.equal(resultFacts(await plan(name))?.status, 'done', name);
    write('linked/brand/team/notes.md', '# Team notes\n');
    write('linked/brand/team/sheets/plan.md', '# Plan\n');
    symlinkSync(path.join('team', 'notes.md'), path.join(outDir, 'linked', 'brand', 'notes.md'));
    symlinkSync(path.join('team', 'sheets'), path.join(outDir, 'linked', 'brand', 'sheets'));
    write('moved/brand/BRAND.md', '# The team text\n');
    renameSync(path.join(outDir, 'moved', 'brand'), path.join(outDir, 'moved', 'our-brand'));
    symlinkSync('our-brand', path.join(outDir, 'moved', 'brand'));
    for (const name of ['linked', 'moved']) {
      const result = await plan(name);
      assert.equal(resultFacts(result)?.status, 'done', `${name}: ${text(result)}`);
    }
    const plain = file => !lstatSync(path.join(outDir, file)).isSymbolicLink();
    assert.ok(plain('linked/brand/notes.md') && plain('linked/brand/sheets') && plain('moved/brand'));
    assert.equal(readFileSync(path.join(outDir, 'linked', 'brand', 'notes.md'), 'utf8'), '# Team notes\n');
    assert.equal(readFileSync(path.join(outDir, 'linked', 'brand', 'sheets', 'plan.md'), 'utf8'), '# Plan\n');
    assert.equal(readFileSync(path.join(outDir, 'moved', 'brand', 'BRAND.md'), 'utf8'), '# Acme\n');
    assert.equal(readFileSync(path.join(outDir, 'moved', 'our-brand', 'BRAND.md'), 'utf8'), '# The team text\n');
    // A link in brand/ that leads out of it, to a file or a folder, the film's own folder too, and brand/ itself as a link out of the
    // film's folder are refused by the kit before any work, as a project from someone else can hold one that leads to a file or a
    // folder of the user's: brand/ and what it leads to stay as they were.
    write('team/notes.md', '# Team notes\n');
    for (const [name, link, target, said] of [
      ['file-out', 'brand/notes.md', 'team/notes.md', "brand/notes.md leads out of the folder's own brand/ through a link: put the file itself there"],
      ['folder-out', 'brand/team', 'team', "brand/team leads out of the folder's own brand/ through a link: put the folder itself there"],
      ['up', 'brand/film', 'up', "brand/film leads out of the folder's own brand/ through a link: put the folder itself there"],
      ['brand-out', 'brand', 'team', "brand leads out of the film's folder through a link: put the kit's folder itself there, or give the kit with brand"],
    ]) {
      if (link === 'brand') mkdirSync(path.join(outDir, name));
      else assert.equal(resultFacts(await plan(name))?.status, 'done', name);
      symlinkSync(path.join(outDir, target), path.join(outDir, name, link));
      const before = files(`${name}/brand`);
      const out = await plan(name);
      assert.equal(resultFacts(out)?.status, 'failed', `${name}: ${text(out)}`);
      assert.ok(text(out).includes(`${name}/${said}`), `${name}: ${text(out)}`);
      assert.deepEqual([files(`${name}/brand`), files('team')], [before, ['notes.md']], name);
      assert.ok(!plain(`${name}/${link}`), name);
    }

    // The copy leaves out a link that leads nowhere or to brand/ or a folder in it that holds the link, and a pipe, so the tool does
    // not start.
    for (const name of ['nowhere', 'back', 'piped']) assert.equal(resultFacts(await plan(name))?.status, 'done', name);
    symlinkSync(path.join(outDir, 'usb', 'plan.md'), path.join(outDir, 'nowhere', 'brand', 'plan.md'));
    symlinkSync('.', path.join(outDir, 'back', 'brand', 'here'));
    const piped = process.platform !== 'win32' && spawnSync('mkfifo', [path.join(outDir, 'piped', 'brand', 'pipe')]).status === 0;
    for (const [name, what] of [['nowhere', 'plan\\.md \\(a link that leads nowhere\\)'], ['back', 'here \\(a link the copy reads as one to a folder that holds it\\)'], ...(piped ? [['piped', 'pipe \\(a pipe\\)']] : [])]) {
      const result = await plan(name);
      assert.equal(result.isError, true, name);
      assert.match(text(result), new RegExp(`not started[\\s\\S]*${name}/brand holds ${what}, which the copy the kit puts in the folder's place leaves out\\.`), name);
      assert.deepEqual(files(`${name}/brand`), ['BRAND.md', 'brand.json', name === 'nowhere' ? 'plan.md' : name === 'back' ? 'here' : 'pipe'].sort(), name);
    }
    // A brand/ that holds no kit, only a pipe whose name starts with a dot: launch-film starts in it, and easybrandkit takes the
    // copy, which leaves the pipe out, for an empty folder, so the tool does not start.
    if (piped) {
      mkdirSync(path.join(outDir, 'dots', 'brand'), { recursive: true });
      assert.equal(spawnSync('mkfifo', [path.join(outDir, 'dots', 'brand', '.pipe')]).status, 0, 'mkfifo');
      const dots = await plan('dots');
      assert.equal(dots.isError, true);
      assert.match(text(dots), /not started[\s\S]*dots\/brand holds \.pipe \(a pipe\), which the copy the kit puts in the folder's place leaves out\./);
      assert.deepEqual(files('dots/brand'), ['.pipe']);
      // So is such a pipe in a kit whose brand.json lists its name: easybrandkit takes no name that starts with a dot for the kit's.
      assert.equal(resultFacts(await plan('dotted'))?.status, 'done');
      const marker = path.join(outDir, 'dotted', 'brand', 'brand.json');
      writeFileSync(marker, JSON.stringify({ ...JSON.parse(readFileSync(marker, 'utf8')), logos: [{ file: '.team-sync' }] }));
      assert.equal(spawnSync('mkfifo', [path.join(outDir, 'dotted', 'brand', '.team-sync')]).status, 0, 'mkfifo');
      const dotted = await plan('dotted');
      assert.equal(dotted.isError, true);
      assert.match(text(dotted), /not started[\s\S]*dotted\/brand holds \.team-sync \(a pipe\), which the copy the kit puts in the folder's place leaves out\./);
      assert.deepEqual(files('dotted/brand'), ['.team-sync', 'BRAND.md', 'brand.json']);
    }
    // On Linux, a file whose name is no UTF-8, which Node lists with U+FFFD and the copy cannot open, so the tool does not start.
    if (process.platform === 'linux') {
      assert.equal(resultFacts(await plan('bytes'))?.status, 'done');
      const name = Buffer.from([0x66, 0xff, 0x2e, 0x6d, 0x64]);
      writeFileSync(Buffer.concat([Buffer.from(`${path.join(outDir, 'bytes', 'brand')}${path.sep}`), name]), 'ours');
      const bytes = await plan('bytes');
      assert.equal(bytes.isError, true);
      assert.match(text(bytes), /not started[\s\S]*bytes\/brand holds f\ufffd\.md \(a name that is not valid Unicode\), which the copy the kit puts in the folder's place leaves out\./);
      assert.ok(readdirSync(path.join(outDir, 'bytes', 'brand'), { encoding: 'buffer' }).some(entry => entry.equals(name)));
      // So is one whose name as Node gives it brand.json lists, which names another file.
      assert.equal(resultFacts(await plan('listed'))?.status, 'done');
      const marker = path.join(outDir, 'listed', 'brand', 'brand.json');
      writeFileSync(marker, JSON.stringify({ ...JSON.parse(readFileSync(marker, 'utf8')), logos: [{ file: 'f\ufffd.md' }] }));
      writeFileSync(Buffer.concat([Buffer.from(`${path.join(outDir, 'listed', 'brand')}${path.sep}`), name]), 'ours');
      const listed = await plan('listed');
      assert.equal(listed.isError, true);
      assert.match(text(listed), /not started[\s\S]*listed\/brand holds f\ufffd\.md \(a name that is not valid Unicode\), which the copy the kit puts in the folder's place leaves out\./);
      assert.ok(readdirSync(path.join(outDir, 'listed', 'brand'), { encoding: 'buffer' }).some(entry => entry.equals(name)));
    }

    // A file named like the kit's own logos would be replaced, so the tool does not start.
    write('site/brand/logo-03.png', 'ours');
    const named = await plan('site');
    assert.equal(named.isError, true);
    assert.match(text(named), /not started[\s\S]*makes the brand folder in .*site again[\s\S]*holds logo-03\.png, which its brand\.json does not list/);
    assert.equal(readFileSync(path.join(outDir, 'site', 'brand', 'logo-03.png'), 'utf8'), 'ours');

    // A brand/ that holds no kit: easybrandkit does not start in it, and nothing goes.
    const project = await plan('project');
    assert.equal(project.isError, true);
    assert.equal(resultFacts(project)?.status, 'failed');
    assert.match(text(project), /is not empty and holds no earlier brand kit/);
    assert.deepEqual(files('project/brand'), ['team-logo.svg']);
  }, { kitPaths: { easybrandkit: fakeEasybrandkit } });
});

test('plan_launch_film refuses a kit that is the brand/ folder by another path, or a folder around it, and loses nothing', { skip: process.platform === 'win32' && 'Windows makes links only with rights' }, async () => {
  await withLaunchFilm(async (client, outDir) => {
    const write = (file, body) => {
      mkdirSync(path.dirname(path.join(outDir, file)), { recursive: true });
      writeFileSync(path.join(outDir, file), body);
    };
    write('words.json', JSON.stringify(ACME_WORDS));
    // The team's kit with their notes and logo, and a second path to it through a link to the folder above.
    write('marketing/brand/brand.json', JSON.stringify(ACME_KIT));
    write('marketing/brand/notes.md', '# The team notes\n');
    write('marketing/brand/team-logo.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>');
    symlinkSync(path.join(outDir, 'marketing'), path.join(outDir, 'alias'));
    // A kit folder that holds a film's folder, with the brand/ copied from it before.
    write('big/brand.json', JSON.stringify(ACME_KIT));
    write('big/film/brand/brand.json', JSON.stringify(ACME_KIT));
    // A kit with only its own files, and a kit folder whose brand.json is a link to that kit's.
    write('pure/brand/brand.json', JSON.stringify(ACME_KIT));
    mkdirSync(path.join(outDir, 'linked-kit'));
    symlinkSync(path.join('..', 'pure', 'brand', 'brand.json'), path.join(outDir, 'linked-kit', 'brand.json'));
    const plan = (brand, out_dir) => ended(client, {
      name: 'plan_launch_film',
      arguments: { url: 'https://acme.com', brand, words: 'words.json', out_dir },
    });
    const files = folder => readdirSync(path.join(outDir, folder)).sort();
    const team = ['brand.json', 'notes.md', 'team-logo.svg'];

    for (const [brand, out_dir] of [['alias/brand', 'marketing'], ['marketing/brand', 'alias']]) {
      const aliased = await plan(brand, out_dir);
      assert.equal(aliased.isError, true, brand);
      assert.match(text(aliased), /not started[\s\S]*is that same folder under another name\. Give brand as .*\/brand to use it where it is\./);
      assert.deepEqual(files('marketing/brand'), team);
    }
    // As the refusal says, the folder is then used where it is: the copy of it takes its place, with what it holds.
    const inPlace = await plan('marketing/brand', 'marketing');
    assert.equal(resultFacts(inPlace)?.status, 'done', text(inPlace));
    assert.deepEqual(files('marketing/brand'), team);
    // That copy takes the folder's place: a link in it to a file it holds becomes a plain copy of that file, and a link that leads
    // nowhere, which the copy leaves out, stops the tool.
    symlinkSync('notes.md', path.join(outDir, 'marketing', 'brand', 'team-notes.md'));
    symlinkSync(path.join(outDir, 'usb', 'plan.md'), path.join(outDir, 'marketing', 'brand', 'plan.md'));
    const nowhere = await plan('marketing/brand', 'marketing');
    assert.equal(nowhere.isError, true);
    assert.match(text(nowhere), /not started[\s\S]*replaces the brand folder in .*marketing with a copy of it, and .*marketing\/brand holds plan\.md \(a link that leads nowhere\), which the copy the kit puts in the folder's place leaves out\./);
    assert.ok(lstatSync(path.join(outDir, 'marketing', 'brand', 'plan.md')).isSymbolicLink());
    rmSync(path.join(outDir, 'marketing', 'brand', 'plan.md'));
    const copied = await plan('marketing/brand', 'marketing');
    assert.equal(resultFacts(copied)?.status, 'done', text(copied));
    assert.deepEqual(files('marketing/brand'), [...team, 'team-notes.md'].sort());
    assert.ok(!lstatSync(path.join(outDir, 'marketing', 'brand', 'team-notes.md')).isSymbolicLink());
    assert.equal(readFileSync(path.join(outDir, 'marketing', 'brand', 'team-notes.md'), 'utf8'), '# The team notes\n');

    const around = await plan('big', 'big/film');
    assert.equal(around.isError, true);
    assert.match(text(around), /not started[\s\S]*film\/brand is inside .*big, and a folder cannot be copied into itself\. Give an out_dir outside/);
    assert.deepEqual(files('big/film/brand'), ['brand.json']);

    // A kit whose brand.json is a link into pure/brand, the folder the plan would replace, does not start.
    const linked = await plan('linked-kit', 'pure');
    assert.equal(linked.isError, true);
    assert.match(text(linked), /not started[\s\S]*linked-kit\/brand\.json is inside it\. Give another out_dir/);
    assert.deepEqual(JSON.parse(readFileSync(path.join(outDir, 'pure', 'brand', 'brand.json'), 'utf8')), ACME_KIT);
    assert.deepEqual(JSON.parse(readFileSync(path.join(outDir, 'linked-kit', 'brand.json'), 'utf8')), ACME_KIT);
  });
});

test('plan_launch_film from a website refuses a kit folder with a file named like a kit\'s own in other letters, or with pages/ a link, and loses nothing', { skip: process.platform === 'win32' && 'Windows makes links only with rights' }, async () => {
  await withLaunchFilm(async (client, outDir) => {
    const write = (file, body) => {
      mkdirSync(path.dirname(path.join(outDir, file)), { recursive: true });
      writeFileSync(path.join(outDir, file), body);
    };
    write('words.json', JSON.stringify(ACME_WORDS));
    // A kit easybrandkit made, with the team's card and logo next to its own logo.
    write('cards/brand/brand.json', JSON.stringify({ ...ACME_KIT, logos: [{ file: 'logo-01.png' }] }));
    write('cards/brand/logo-01.png', 'kit logo');
    write('cards/brand/Card.png', 'THE TEAM CARD');
    write('cards/brand/Logo-02.PNG', 'THE TEAM LOGO');
    // A kit whose pages/ is the team's own folder of pages.
    write('team-pages/home.md', '# Our home page\n');
    write('team-pages/about.md', '# About us\n');
    write('team-pages/roadmap.md', '# Roadmap\n');
    write('paged/brand/brand.json', JSON.stringify(ACME_KIT));
    symlinkSync(path.join(outDir, 'team-pages'), path.join(outDir, 'paged', 'brand', 'pages'));
    const plan = out_dir => ended(client, {
      name: 'plan_launch_film',
      arguments: { url: 'https://acme.com', words: 'words.json', out_dir },
    });

    const cards = await plan('cards');
    assert.equal(cards.isError, true);
    assert.match(text(cards), /not started[\s\S]*cards\/brand holds Card\.png and Logo-02\.PNG, which its brand\.json does not list/);
    assert.equal(readFileSync(path.join(outDir, 'cards', 'brand', 'Card.png'), 'utf8'), 'THE TEAM CARD');
    assert.equal(readFileSync(path.join(outDir, 'cards', 'brand', 'Logo-02.PNG'), 'utf8'), 'THE TEAM LOGO');
    assert.equal(readFileSync(path.join(outDir, 'cards', 'brand', 'logo-01.png'), 'utf8'), 'kit logo');

    const paged = await plan('paged');
    assert.equal(paged.isError, true);
    assert.match(text(paged), /not started[\s\S]*paged\/brand\/pages is a link where the kit keeps its pages folder\. Give another out_dir/);
    assert.deepEqual(readdirSync(path.join(outDir, 'team-pages')).sort(), ['about.md', 'home.md', 'roadmap.md']);
  }, { kitPaths: { easybrandkit: fakeEasybrandkit } });
});

// Whether a folder is on a disk that ignores letter case, as macOS and Windows have by default.
function ignoresCase(folder) {
  writeFileSync(path.join(folder, 'case.txt'), '');
  try {
    return existsSync(path.join(folder, 'CASE.TXT'));
  } finally {
    rmSync(path.join(folder, 'case.txt'), { force: true });
  }
}

test('on a real disk that ignores letter case, and through a bind mount, a kit given as brand/ by another path loses nothing', t => {
  const fixture = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'alias-disk.mjs');
  const folder = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-alias-'));
  try {
    let run;
    if (ignoresCase(folder)) {
      run = spawnSync(process.execPath, [fixture, folder], { encoding: 'utf8', timeout: 120_000 });
    } else if (process.platform === 'linux') {
      // Linux makes both where only this test sees them: a tmpfs that folds letter case, in a
      // user and mount namespace of the test's own, where it may mount.
      const script = 'mount -t tmpfs -o casefold,size=16m makersmcp "$1" && mkdir "$1/ci" && chattr +F "$1/ci" || exit 77\nexec "$2" "$3" "$1/ci" --bind';
      run = spawnSync('unshare', ['--user', '--map-root-user', '--mount', 'sh', '-c', script, 'sh', folder, process.execPath, fixture], { encoding: 'utf8', timeout: 120_000 });
      // A probe that runs out of its time fails below; only a disk or a namespace that cannot be made skips the test.
      if ((run.error && run.error.code !== 'ETIMEDOUT') || run.status === 77 || /^unshare:/m.test(run.stderr)) {
        t.skip(`no such disk can be made here: ${(run.error?.message ?? run.stderr).trim().split('\n').pop()}`);
        return;
      }
    } else {
      t.skip('the temporary folder minds letter case, and no disk that ignores it can be made here');
      return;
    }
    assert.equal(run.status, 0, run.error ? `the probe did not end: ${run.error.message}` : run.stderr);
    const calls = run.stdout.trim().split('\n').map(line => JSON.parse(line));
    const refused = {
      'kit given in other letters': /is that same folder under another name/,
      'kit with only its own files, as its brand.json in other letters': /is that same folder under another name/,
      'website, the team card named like the kit card': /site\/brand holds Card\.png, which its brand\.json does not list/,
      'website, the team notes named like BRAND.md but for a character that does not show': /unseen\/brand holds BRAND\u200b\.md \(named like BRAND\.md with a character that does not show\), which its brand\.json does not list/,
      'kit given through a bind mount': /is that same folder under another name/,
      'out_dir through a bind mount': /is that same folder under another name/,
      'website, pages/ another disk': /mounted\/brand\/pages is another disk mounted where the kit keeps its pages folder\. Give another out_dir/,
    };
    for (const call of calls) {
      if (call.name === 'kit given the way out_dir is') {
        assert.equal(call.status, 'done', call.said);
      } else {
        assert.equal(call.status, 'not started', `${call.name}: ${call.said}`);
        assert.match(call.said, refused[call.name], call.name);
      }
      assert.ok(call.kept, `${call.name}: a file went or changed. ${call.said}`);
    }
    assert.ok(calls.length >= 4, run.stdout);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('make_launch_stills takes for a film.json what launch-film takes for one, and the rest for an address', () => {
  const stills = kits.find(kit => kit.kit === 'launch-film').tools.find(tool => tool.name === 'make_launch_stills');
  const asFile = new RegExp(`^(?:${stills.params.source.filePattern})$`);
  const folder = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kits-'));
  try {
    // Values none of which reach the network: the kit fails on each, saying how it took it.
    const values = [
      'https://example.com/film.json', 'https://example.com/plans/FILM.JSON', 'http://example.com/a.Json',
      path.join(folder, 'missing.json'), path.join(folder, 'Missing.JSON'),
      path.join(folder, 'film.txt'), path.join(folder, 'film.json.bak'), path.join(folder, 'film.jsonx'),
    ];
    for (const value of values) {
      const run = spawnSync(process.execPath, [launchFilm.script, 'stills', value], { cwd: folder, encoding: 'utf8', timeout: 30_000 });
      const tookFile = /is not a file|is a web address, and launch-film reads a file there/.test(run.stderr);
      assert.ok(tookFile || /is not an address or a film\.json/.test(run.stderr), `${value}: ${run.stderr}`);
      assert.equal(asFile.test(value), tookFile, value);
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('render_launch_film and make_launch_stills read the brand and every picture a film.json names, as launch-film\'s loader reads them', () => {
  const source = name => readFileSync(path.join(launchFilm.dir, 'src', name), 'utf8');
  const film = source('film.js');
  // loadFilm reads the brand from film.json's folder, and each clip's files through fileOf, a list of them like images too,
  // and from launch-film 0.3 the user's own track that music names, a path from that folder too (musicOf).
  const brand = /readBrand\(path\.resolve\(dir, film\.(\w+)\), dir\)/.exec(film)?.[1];
  assert.ok(brand && /Array\.isArray\(film\.clips\)/.test(film) && /fileOf\(rel,/.test(film), 'launch-film\'s loadFilm reads its brand and clips another way now');
  const track = /musicOf\(film\.(\w+), dir, problems\)/.exec(film)?.[1];
  assert.ok(track && /track: path\.resolve\(dir, value\)/.test(film), 'launch-film\'s loadFilm reads a track another way now');
  const lists = [...film.matchAll(/Array\.isArray\(c\.(\w+)\) \? c\.\1 : \[\]/g)];
  const places = [brand, track, ...[...film.matchAll(/fileOf\(c\.(\w+),/g), ...lists].map(match => `clips.${match[1]}`)];
  assert.deepEqual([...new Set(places)].sort(), ['brand', 'clips.icon', 'clips.image', 'clips.images', 'clips.logo', 'music']);
  assert.match(source('stills.js'), /loadFilm\(filmFile\)/, 'make_launch_stills reads its film.json with loadFilm');
  const tools = kits.find(kit => kit.kit === 'launch-film').tools;
  const folder = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kits-'));
  try {
    mkdirSync(path.join(folder, 'film'));
    const filmJson = path.join(folder, 'film', 'film.json');
    writeFileSync(filmJson, JSON.stringify({
      brand: 'brand/brand.json',
      music: 'music/fitted.wav',
      clips: [
        { kind: 'screen', image: '../shots/01.png' },
        { kind: 'shots', images: ['../store/a.png', '../store/b.png'] },
        { kind: 'logo', logo: 'brand/logo-01.png' },
        { kind: 'logo', icon: '../store/icon.png' },
      ],
    }));
    const named = ['film/brand/brand.json', 'film/music/fitted.wav', 'shots/01.png', 'store/a.png', 'store/b.png', 'film/brand/logo-01.png', 'store/icon.png'].map(file => path.join(folder, file));
    for (const [name, param] of [['render_launch_film', 'film'], ['make_launch_stills', 'source']]) {
      const tool = tools.find(entry => entry.name === name);
      assert.deepEqual([...tool.params[param].reads].sort(), [...new Set(places)].sort(), `${name}.${param}`);
      const { reads } = buildCommand(tool, { [param]: 'film/film.json' }, { baseDir: folder, installed: USED_KITS });
      assert.deepEqual(reads.slice().sort(), [filmJson, ...named].sort(), name);
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('easybrandkit reads a deeper page of a site, or its blog, docs or help site, from the home page at its root, and a home page in a language, /home or another path of two letters as it is, as the texts say', () => {
  const require = createRequire(import.meta.url);
  const { homePageOf } = require('easybrandkit');
  for (const [page, home] of [
    ['https://linear.app/about', 'https://linear.app/'],
    ['https://linear.app/pricing/teams', 'https://linear.app/'],
    ['https://blog.linear.app/a-post', 'https://linear.app/'],
    ['https://docs.linear.app/', 'https://linear.app/'],
    // An app's sign-in page is read from that app's own home page, not the product's site.
    ['https://app.linear.app/login', 'https://app.linear.app/'],
    // A deeper page under a home page in a language is read from the root, a language chooser on many sites.
    ['https://linear.app/en/about', 'https://linear.app/'],
    ['https://linear.app/pt-br/pricing', 'https://linear.app/'],
  ]) assert.equal(homePageOf(page), home, page);
  // A home page, one in a language of its own or at /home too, is read as it is, and so is any other path of at most two
  // parts of two letters each, like /ai, which may be a deeper page. tests/playbooks.test.mjs holds the sentence that gives
  // these addresses as examples to the same reading.
  for (const page of ['https://linear.app/', 'https://linear.app/tr', 'https://linear.app/en-us/', 'https://linear.app/de', 'https://linear.app/en/', 'https://linear.app/pt-br', 'https://linear.app/home',
    'https://linear.app/en/home', 'https://linear.app/ai', 'https://linear.app/go']) {
    assert.equal(homePageOf(page), null, page);
  }
  const tool = kits.find(kit => kit.kit === 'easybrandkit').tools.find(entry => entry.name === 'make_brand_kit');
  assert.match(tool.description, /a deeper page is read from the home page/);
});

test('what launch-film\'s tools take for a brand kit\'s own files, easybrandkit writes as its own too', () => {
  const require = createRequire(import.meta.url);
  const { prepareDir } = require('easybrandkit');
  // The names easybrandkit writes in a kit, which replace a file of that name there whether the earlier kit listed it or
  // not: its logos, first screen and card, and the pictures of the listings and profiles it reads, one type of
  // SOURCE_ORDER each, as <type>-icon, <type>-profile or <type>-shot-NN, in the format each picture came in.
  const lib = path.dirname(require.resolve('easybrandkit'));
  const code = ['kit.js', 'logos.js', 'stores.js', 'card.js'].map(file => readFileSync(path.join(lib, file), 'utf8')).join('\n');
  for (const form of ['`logo-${String(written.length + 1).padStart(2, "0")}.png`', 'file.replace(/\\.png$/, ".svg")', '"screen-01.png"', '"card.png"',
    '`shot-${String(++shot).padStart(2, "0")}`', '`${link.type}-${suffix}.${info.ext}`', 'ext: "png"', 'ext: "jpg"', 'ext: "webp"']) {
    assert.ok(code.includes(form), `easybrandkit no longer names a file with ${form}: see which files it writes now`);
  }
  const order = /^const SOURCE_ORDER = \[([^\]]*)\];$/m.exec(code);
  assert.ok(order, 'easybrandkit has no SOURCE_ORDER any more: see which listings and profiles it saves pictures of');
  const types = [...order[1].matchAll(/"([a-z]+)"/g)].map(match => match[1]);
  const ownName = new RegExp(`^(?:(?:logo|screen)-\\d{2}\\.png|logo-\\d{2}\\.svg|card\\.png|(?:${types.join('|')})-(?:icon|profile|shot-\\d{2})\\.(?:png|jpg|webp))$`);
  const tools = kits.find(kit => kit.kit === 'launch-film').tools.filter(tool => tool.out?.replaces?.brand);
  assert.deepEqual(tools.map(tool => tool.name), ['make_launch_film', 'plan_launch_film', 'make_launch_stills']);
  // A kit as easybrandkit writes one: a file at each place its brand.json lists them.
  const marker = {
    version: 1,
    logos: [{ file: 'logo-01.png', svg: 'logo-01.svg' }],
    screenshots: [{ file: 'screen-01.png' }],
    card: { file: 'card.png' },
    stores: [{ type: 'appstore', assets: [{ file: 'appstore-icon.png' }, { file: 'appstore-shot-01.jpg' }] }],
  };
  const listed = ['logo-01.png', 'logo-01.svg', 'screen-01.png', 'card.png', 'appstore-icon.png', 'appstore-shot-01.jpg'];
  const names = [
    ...listed, 'logo-1.png', 'logo-123.png', 'logo-02.svg', 'screen-02.png', 'googleplay-shot-12.webp', 'x-profile.jpg',
    'youtube-icon.png', 'linkedin-profile.webp', 'threads-shot-3.png', 'pinterest-icon.jpg',
    'logo.png', 'logo-01.jpg', 'screen-01.svg', 'card.jpg', 'appstore-icon.gif', 'tiktok-icon.png', 'team-logo.svg', 'our-notes.md',
  ];
  for (const tool of tools) {
    const kind = tool.out.replaces.brand;
    const named = new RegExp(`^(?:${kind.names})$`);
    for (const name of names) assert.equal(named.test(name), ownName.test(name), `${tool.name}: ${name}`);

    const baseDir = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kit-'));
    try {
      const brand = path.join(baseDir, 'film', 'brand');
      for (const file of ['brand.json', ...kind.files, ...listed]) {
        mkdirSync(path.dirname(path.join(brand, file)), { recursive: true });
        writeFileSync(path.join(brand, file), file === 'brand.json' ? JSON.stringify(marker) : 'x');
      }
      const call = address => () => buildCommand(tool, { url: address, source: address, out_dir: 'film' }, { baseDir, installed: USED_KITS });
      const store = 'https://apps.apple.com/us/app/acme/id1234567890';
      assert.ok(member(call(store)(), 'out'), tool.name);
      writeFileSync(path.join(brand, 'our-notes.md'), '# Our notes\n');
      // For an App Store page, launch-film may delete all of brand/.
      assert.throws(call(store), /film\/brand holds our-notes\.md, which its brand\.json does not list/, tool.name);
      // A logo of the user's own, which they had brand.json list, is no file of the kit's either.
      writeFileSync(path.join(brand, 'acme.png'), 'theirs');
      writeFileSync(path.join(brand, 'brand.json'), JSON.stringify({ ...marker, logos: [...marker.logos, { file: 'acme.png' }] }));
      assert.throws(call(store), /film\/brand holds our-notes\.md, which its brand\.json does not list, and [^,]*film\/brand holds acme\.png \(a name the kit gives none of its files, so not its own even when listed\)\./, tool.name);
      // For a website, easybrandkit makes the kit again in it and keeps the note and that logo.
      assert.ok(member(call('https://acme.com')(), 'out'), tool.name);
      // easybrandkit, making a kit again in that folder, deletes every one of the kit's files and keeps the two.
      prepareDir(brand);
      assert.deepEqual(readdirSync(brand), ['acme.png', 'our-notes.md'], tool.name);
    } finally {
      rmSync(baseDir, { recursive: true, force: true });
    }
  }
});

// makersmcp reads the brand.json of the brand/ a launch-film tool makes again, and compares a file there with the one of its name
// in the folder the kit copies in its place, each no further than its size: one that reads on past it, as files under /proc do,
// refuses the call, under out_dir for a file of brand/ and under brand for one of the folder given.
test('a brand.json, or a file of brand/ compared with the folder given, that reads on past its size refuses the call before anything starts', { skip: process.platform !== 'linux' && 'only Linux has /proc/self/status' }, async () => {
  const { PAST_SIZE } = await import('../dist/args.js');
  const tool = name => kits.find(kit => kit.kit === 'launch-film').tools.find(entry => entry.name === name);
  const baseDir = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kit-'));
  try {
    const brand = path.join(baseDir, 'film', 'brand');
    mkdirSync(brand, { recursive: true });
    const call = (name, input) => () => buildCommand(tool(name), { out_dir: 'film', ...input }, { baseDir, installed: USED_KITS });
    // brand.json as a link to a file under /proc, read for a website and for an App Store page.
    symlinkSync('/proc/self/status', path.join(brand, 'brand.json'));
    for (const name of ['make_launch_film', 'plan_launch_film', 'make_launch_stills']) {
      for (const url of ['https://acme.com', 'https://apps.apple.com/us/app/acme/id1234567890']) {
        assert.throws(call(name, { url, source: url }), { message: `out_dir: ${path.join(brand, 'brand.json')} ${PAST_SIZE}` }, `${name}, ${url}`);
      }
    }
    // A file of brand/ as long as the one of its name in the folder given as brand, /proc/self here, which says it holds 0 bytes.
    rmSync(path.join(brand, 'brand.json'));
    writeFileSync(path.join(brand, 'status'), '');
    for (const name of ['make_launch_film', 'plan_launch_film']) {
      assert.throws(call(name, { url: 'https://acme.com', brand: '/proc/self' }), { message: `brand: /proc/self/status ${PAST_SIZE}` }, name);
    }
  } finally {
    rmSync(baseDir, { recursive: true, force: true });
  }
});

// launch-film reads the brand.json of the brand folder given, so one that reads on past its size, like a link to /proc/self/pagemap,
// or that is a device or a socket, its links followed, like a link to /dev/zero, refuses the call before anything starts, given in the
// folder or by its own path. A fifo there is held in tests/service.test.mjs, in a process of its own. An ordinary brand.json, an empty
// one and a brand folder without one start: the kit says what it makes of them.
test('the brand.json of the brand folder given that reads on past its size, or is a device or a socket, refuses the call before anything starts', { skip: process.platform !== 'linux' && 'only Linux has /proc/self/pagemap' }, async t => {
  const { NOT_ON_DISK, PAST_SIZE } = await import('../dist/args.js');
  const tool = name => kits.find(kit => kit.kit === 'launch-film').tools.find(entry => entry.name === name);
  const baseDir = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kit-'));
  const socket = net.createServer();
  const { openSync } = fs;
  let listening = false;
  try {
    const marker = name => {
      mkdirSync(path.join(baseDir, name));
      return path.join(baseDir, name, 'brand.json');
    };
    symlinkSync('/proc/self/pagemap', marker('pagemap'));
    symlinkSync('/dev/zero', marker('zero'));
    // Node binds a Unix socket at the path it is given only when the path takes at most 108 bytes on Linux, so under a TMPDIR
    // that makes it longer no socket is there, and its cases are left out.
    const sockets = path.join(baseDir, 'socket', 'brand.json');
    listening = await new Promise(resolve => socket.once('listening', () => resolve(true)).once('error', () => resolve(false)).listen(marker('socket')));
    const isSocket = listening && fs.lstatSync(sockets, { throwIfNoEntry: false })?.isSocket() === true;
    if (!isSocket) t.diagnostic(`no socket at ${sockets}, longer than a Unix socket's path may be: the socket's cases are left out`);
    writeFileSync(marker('plain'), JSON.stringify({ version: 1 }));
    writeFileSync(marker('empty'), '');
    mkdirSync(path.join(baseDir, 'none'));
    const call = (name, brand) => () => buildCommand(tool(name), { url: 'https://acme.com', brand, out_dir: 'film' }, { baseDir, installed: USED_KITS });
    // Every path opened, so a device or a socket is seen to be only looked at.
    const opened = [];
    fs.openSync = (file, ...rest) => {
      opened.push(String(file));
      return openSync(file, ...rest);
    };
    syncBuiltinESMExports();
    for (const name of ['make_launch_film', 'plan_launch_film']) {
      for (const brand of ['pagemap', 'pagemap/brand.json']) {
        assert.throws(call(name, brand), { message: `brand: ${path.join(baseDir, 'pagemap', 'brand.json')} ${PAST_SIZE}` }, `${name}, ${brand}`);
      }
      for (const brand of ['zero', 'zero/brand.json', ...(isSocket ? ['socket', 'socket/brand.json'] : [])]) {
        assert.throws(call(name, brand), { message: `brand: ${path.join(baseDir, brand.split('/')[0], 'brand.json')} ${NOT_ON_DISK}` }, `${name}, ${brand}`);
      }
      for (const brand of ['plain', 'empty', 'none']) assert.ok(member(call(name, brand)(), 'brand'), `${name}, ${brand}`);
    }
    assert.deepEqual(opened.filter(file => /(?:zero|socket)[\\/]brand\.json$/.test(file)), []);
  } finally {
    fs.openSync = openSync;
    syncBuiltinESMExports();
    if (listening) socket.close();
    rmSync(baseDir, { recursive: true, force: true });
  }
});

// A parameter's inFolder names the files a kit reads in a folder given by it, as reframekit reads brand.json and _brand.yml in a brand
// kit's folder, and formats.json in a folder check_place_limits is given. One there that reads on past its size, or is a device or a
// socket, its links followed, refuses the call before anything starts and is never opened; a plain file, an empty one, none at all,
// and a file given by its own path start. The tools are reframekit's, as kits/reframekit.json gives them. A fifo, which the same check
// of buildCommand only looks at, is held in tests/service.test.mjs as the brand.json of the brand folder given to launch-film.
test('a file a parameter\'s inFolder names in the folder given that reads on past its size, or is a device or a socket, refuses the call before anything starts', { skip: process.platform !== 'linux' && 'only Linux has /proc/self/pagemap' }, async t => {
  const { NOT_ON_DISK, PAST_SIZE } = await import('../dist/args.js');
  const reframekit = structuredClone(kits.find(kit => kit.kit === 'reframekit'));
  const reads = { reframe_video: ['brand', 'brand.json', '_brand.yml'], plan_reframe: ['brand', 'brand.json', '_brand.yml'], check_place_limits: ['target', 'formats.json'] };
  for (const [name, [param, ...inFolder]] of Object.entries(reads)) assert.deepEqual(reframekit.tools.find(entry => entry.name === name).params[param].inFolder, inFolder, name);
  const tool = name => reframekit.tools.find(entry => entry.name === name);
  const baseDir = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kit-'));
  const socket = net.createServer();
  const { openSync } = fs;
  let listening = false;
  try {
    writeFileSync(path.join(baseDir, 'v.mp4'), 'not a video');
    const at = (folder, file) => {
      mkdirSync(path.join(baseDir, folder), { recursive: true });
      return path.join(baseDir, folder, file);
    };
    for (const file of ['brand.json', '_brand.yml', 'formats.json']) {
      symlinkSync('/proc/self/pagemap', at(`pagemap-${file}`, file));
      symlinkSync('/dev/zero', at(`zero-${file}`, file));
      writeFileSync(at(`plain-${file}`, file), '{}');
      writeFileSync(at(`empty-${file}`, file), '');
    }
    // Node binds a Unix socket at the path it is given only when the path takes at most 108 bytes on Linux, so under a TMPDIR
    // that makes it longer no socket is there, and its case is left out.
    const sockets = at('socket-brand.json', 'brand.json');
    listening = await new Promise(resolve => socket.once('listening', () => resolve(true)).once('error', () => resolve(false)).listen(sockets));
    const isSocket = listening && fs.lstatSync(sockets, { throwIfNoEntry: false })?.isSocket() === true;
    if (!isSocket) t.diagnostic(`no socket at ${sockets}, longer than a Unix socket's path may be: the socket's case is left out`);
    mkdirSync(path.join(baseDir, 'none'));
    const input = (name, folder) => (name === 'check_place_limits' ? { target: folder } : { video: 'v.mp4', brand: folder });
    const call = (name, folder) => () => buildCommand(tool(name), input(name, folder), { baseDir, installed: USED_KITS });
    const opened = [];
    fs.openSync = (file, ...rest) => {
      opened.push(String(file));
      return openSync(file, ...rest);
    };
    syncBuiltinESMExports();
    for (const [name, [param, ...files]] of Object.entries(reads)) {
      for (const file of files) {
        assert.throws(call(name, `pagemap-${file}`), { message: `${param}: ${path.join(baseDir, `pagemap-${file}`, file)} ${PAST_SIZE}` }, `${name}, ${file}`);
        assert.throws(call(name, `zero-${file}`), { message: `${param}: ${path.join(baseDir, `zero-${file}`, file)} ${NOT_ON_DISK}` }, `${name}, ${file}`);
        for (const folder of [`plain-${file}`, `empty-${file}`]) assert.ok(call(name, folder)().args.length, `${name}, ${folder}`);
      }
      assert.ok(call(name, 'none')().args.length, `${name}, none`);
    }
    if (isSocket) assert.throws(call('reframe_video', 'socket-brand.json'), { message: `brand: ${path.join(baseDir, 'socket-brand.json', 'brand.json')} ${NOT_ON_DISK}` });
    // The file itself given by its own path is refused as any file given is, and a plain one starts.
    assert.throws(call('plan_reframe', 'zero-brand.json/brand.json'), { message: `brand: ${path.join(baseDir, 'zero-brand.json', 'brand.json')} ${NOT_ON_DISK}` });
    assert.ok(call('plan_reframe', 'plain-_brand.yml/_brand.yml')().args.length);
    assert.deepEqual(opened.filter(file => /(?:zero|socket)-[^\\/]+[\\/][^\\/]+$/.test(file)), []);
    // Without inFolder, a folder given is not looked into: the kit says what it makes of it.
    const plain = structuredClone(tool('reframe_video'));
    delete plain.params.brand.inFolder;
    assert.ok(buildCommand(plain, input('reframe_video', 'zero-brand.json'), { baseDir, installed: USED_KITS }).args.length);
    // inFolder names files inside the folder, for a parameter that may take a folder.
    for (const [change, problem] of [
      [param => { param.inFolder = []; }, /inFolder lists the files the kit reads in a folder given/],
      [param => { param.inFolder = 'brand.json'; }, /inFolder lists the files the kit reads in a folder given/],
      [param => { param.inFolder = ['../brand.json']; }, /inFolder lists the files the kit reads in a folder given/],
      [param => { param.inFolder = ['/brand.json']; }, /inFolder lists the files the kit reads in a folder given/],
      [param => { param.type = 'string'; }, /only a parameter that takes a folder reads files in one/],
    ]) {
      const broken = structuredClone(reframekit);
      change(broken.tools.find(entry => entry.name === 'reframe_video').params.brand);
      assert.throws(() => validateKitDefinition(broken), problem);
    }
  } finally {
    fs.openSync = openSync;
    syncBuiltinESMExports();
    if (listening) socket.close();
    rmSync(baseDir, { recursive: true, force: true });
  }
});

// A parameter's beside names the files a kit reads next to a file given, or with of, next to each file its reads names at that place:
// reframekit reads the steps.json in a video's folder and the video's name with its extension taken off then .timeline.json,
// check_video the film's name with .mp4 in any letter case taken off then .timeline.json, and render_launch_film the cues.json beside
// the film's music. One there that reads on past its size, or is a device or a socket, its links followed, refuses the call before
// anything starts and is never opened, where the kit would read it; a plain one, none, one of a name the kit does not read and one
// beside a file of another place start. launch-film 0.3.5 reads a film's timeline and a track's cues.json only as a regular file
// and passes over anything else there (regularOnly, the test after this one), so check_video and render_launch_film start with
// such a file there, which is never opened either. The tools are the kits', as their kit files give them. A fifo there is held in
// tests/service.test.mjs.
test('a file a parameter\'s beside names next to a file given or named that reads on past its size, or is a device or a socket, refuses the call before anything starts, where the kit would read it', { skip: process.platform !== 'linux' && 'only Linux has /proc/self/pagemap' }, async t => {
  const { NOT_ON_DISK, PAST_SIZE } = await import('../dist/args.js');
  const reframekit = structuredClone(kits.find(kit => kit.kit === 'reframekit'));
  const launchFilm = structuredClone(kits.find(kit => kit.kit === 'launch-film'));
  const tools = Object.fromEntries([...reframekit.tools, ...launchFilm.tools].map(entry => [entry.name, entry]));
  const video = [{ name: 'steps.json' }, { end: '\\.[^./\\\\]+', name: '.timeline.json' }];
  const given = { reframe_video: ['video', video], plan_reframe: ['video', video], check_video: ['film', [{ end: '\\.[mM][pP]4', name: '.timeline.json', regularOnly: true }]], render_launch_film: ['film', [{ of: 'music', name: 'cues.json', regularOnly: true }]] };
  for (const [name, [param, beside]] of Object.entries(given)) assert.deepEqual(tools[name].params[param].beside, beside, name);
  const baseDir = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kit-'));
  const socket = net.createServer();
  const { openSync } = fs;
  const kept = [];
  let listening = false;
  try {
    // A folder of its own for each case, with the file the call gives and what is next to it.
    const folder = (name, given, next) => {
      mkdirSync(path.join(baseDir, name), { recursive: true });
      for (const [file, text] of Object.entries(given)) {
        mkdirSync(path.dirname(path.join(baseDir, name, file)), { recursive: true });
        writeFileSync(path.join(baseDir, name, file), text);
      }
      const at = path.join(baseDir, name, next[0]);
      mkdirSync(path.dirname(at), { recursive: true });
      if (next[1] === 'pagemap' || next[1] === 'zero') symlinkSync(next[1] === 'zero' ? '/dev/zero' : '/proc/self/pagemap', at);
      else if (next[1] !== 'socket' && next[1] !== 'none') writeFileSync(at, next[1]);
      if (next[1] === 'zero' || next[1] === 'socket') kept.push(at);
      return at;
    };
    const input = (tool, file) => (tool.startsWith('check_video') || tool === 'render_launch_film' ? { film: file } : { video: file });
    const call = (tool, file) => () => buildCommand(tools[tool], input(tool, file), { baseDir, installed: USED_KITS });
    // Node binds a Unix socket at the path it is given only when the path takes at most 108 bytes on Linux, so under a TMPDIR
    // that makes it longer no socket is there, and its case is left out.
    const sockets = folder('socket', { 'v.mp4': 'not a video' }, ['v.timeline.json', 'socket']);
    listening = await new Promise(resolve => socket.once('listening', () => resolve(true)).once('error', () => resolve(false)).listen(sockets));
    const isSocket = listening && fs.lstatSync(sockets, { throwIfNoEntry: false })?.isSocket() === true;
    if (!isSocket) t.diagnostic(`no socket at ${sockets}, longer than a Unix socket's path may be: the socket's case is left out`);
    fs.openSync = (file, ...rest) => {
      if (kept.includes(String(file))) kept.push(`opened ${file}`);
      return openSync(file, ...rest);
    };
    syncBuiltinESMExports();
    const film = music => JSON.stringify({ look: 'launch', music, clips: [{ kind: 'page', image: 'pics/a.png' }] });
    for (const tool of ['reframe_video', 'plan_reframe']) {
      for (const [next, video] of [['steps.json', 'v.mp4'], ['v.timeline.json', 'v.mp4'], ['v.tar.timeline.json', 'v.tar.gz'], ['v.timeline.json', 'v']]) {
        const name = `${tool}-${video}-${next}`;
        assert.throws(call(tool, `${name}-pagemap/${video}`), { message: `video: ${folder(`${name}-pagemap`, { [video]: 'not a video' }, [next, 'pagemap'])} ${PAST_SIZE}` }, name);
        assert.throws(call(tool, `${name}-zero/${video}`), { message: `video: ${folder(`${name}-zero`, { [video]: 'not a video' }, [next, 'zero'])} ${NOT_ON_DISK}` }, name);
        folder(`${name}-plain`, { [video]: 'not a video' }, [next, '{}']);
        assert.ok(call(tool, `${name}-plain/${video}`)().args.length, name);
      }
      if (isSocket) assert.throws(call(tool, 'socket/v.mp4'), { message: `video: ${path.join(baseDir, 'socket', 'v.timeline.json')} ${NOT_ON_DISK}` });
      // A name reframekit does not read next to the video, and none at all.
      folder(`${tool}-other`, { 'v.mp4': 'not a video' }, ['v.mp4.timeline.json', 'zero']);
      assert.ok(call(tool, `${tool}-other/v.mp4`)().args.length);
      folder(`${tool}-none`, { 'v.mp4': 'not a video' }, ['steps.json', 'none']);
      assert.ok(call(tool, `${tool}-none/v.mp4`)().args.length);
    }
    // launch-film passes over a timeline beside a film that is no regular file, so check_video starts, and the timeline is still
    // one of the files the job reads, held against the running jobs.
    for (const [film, next] of [['f.MP4', 'f.timeline.json'], ['g.mov', 'g.mov.timeline.json'], ['h.mp4', 'h.timeline.json']]) {
      for (const kind of ['zero', 'pagemap']) {
        const timeline = folder(`check-${kind}-${film}`, { [film]: 'not a video' }, [next, kind]);
        assert.ok(call('check_video', `check-${kind}-${film}/${film}`)().reads.includes(timeline), `${kind} ${film}`);
      }
    }
    if (isSocket) assert.ok(call('check_video', 'socket/v.mp4')().reads.includes(sockets));
    folder('check-other', { 'h.mov': 'not a video' }, ['h.timeline.json', 'zero']);
    assert.ok(call('check_video', 'check-other/h.mov')().args.length);
    // The cues.json beside the film's music, which launch-film passes over too when it is no regular file, and none beside a file of
    // another place or a music that is not there.
    const cues = folder('music', { 'film.json': film('track/song.wav'), 'track/song.wav': 'not a track' }, ['track/cues.json', 'zero']);
    assert.ok(call('render_launch_film', 'music/film.json')().reads.includes(cues));
    folder('picture', { 'film.json': film(false), 'pics/a.png': 'not a picture' }, ['pics/cues.json', 'zero']);
    assert.ok(call('render_launch_film', 'picture/film.json')().args.length);
    folder('gone', { 'film.json': film('track/song.wav') }, ['track/cues.json', 'zero']);
    assert.ok(call('render_launch_film', 'gone/film.json')().args.length);
    assert.deepEqual(kept.filter(entry => entry.startsWith('opened ')), []);
    // Without beside, nothing next to the file is looked at: the kit reads what it reads.
    const plain = structuredClone(tools.plan_reframe);
    delete plain.params.video.beside;
    assert.ok(buildCommand(plain, { video: 'plan_reframe-v.mp4-steps.json-zero/v.mp4' }, { baseDir, installed: USED_KITS }).args.length);
    // beside names files in the folder of a file, each with a name and at most an end and an of, for a parameter that takes a file.
    const words = /beside lists the files the kit reads next to a file, each an object with a name that stays in its folder, and at most an end, a regular expression, with endOnly true or false, and an of, a place of reads/;
    for (const [change, problem] of [
      [video => { video.beside = []; }, words],
      [video => { video.beside = 'steps.json'; }, words],
      [video => { video.beside = ['steps.json']; }, words],
      [video => { video.beside = [{ name: '' }]; }, words],
      [video => { video.beside = [{ name: '..' }]; }, words],
      [video => { video.beside = [{ name: '../steps.json' }]; }, words],
      [video => { video.beside = [{ name: 'a\\steps.json' }]; }, words],
      [video => { video.beside = [{ name: '.timeline.json', end: '(' }]; }, words],
      [video => { video.beside = [{ name: 'cues.json', of: 'music' }]; }, words],
      [video => { video.beside = [{ name: 'steps.json', at: 'here' }]; }, words],
      // endOnly goes with an end, and is true or false.
      [video => { video.beside = [{ name: '.timeline.json', endOnly: true }]; }, words],
      [video => { video.beside = [{ name: '.timeline.json', end: '\\.[^./\\\\]+', endOnly: 'yes' }]; }, words],
      // regularOnly is true or false.
      [video => { video.beside = [{ name: 'steps.json', regularOnly: 'yes' }]; }, words],
      [video => { video.beside = [{ name: 'steps.json', regularOnly: 1 }]; }, words],
      // A name one folder up goes with folder, the name of the one it is next to, stands alone after its ../, and goes no further up.
      ...[
        { name: 'cues.json', folder: 'music' }, { name: '../cues.json', folder: '' }, { name: '../cues.json', folder: '..' },
        { name: '../cues.json', folder: 'a/music' }, { name: '../cues.json', folder: 1 }, { name: '../', folder: 'music' }, { name: '../..', folder: 'music' },
        { name: '../../cues.json', folder: 'music' }, { name: '../a/cues.json', folder: 'music' }, { name: '..\\cues.json', folder: 'music' },
        { name: '/cues.json', folder: 'music' }, { name: '../cues.json', folder: 'music', end: '\\.wav' }, { name: '../cues.json', folder: 'music', endOnly: true },
      ].map(entry => [video => { video.beside = [entry]; }, words]),
      [(video, params) => { params.pad.beside = [{ name: 'steps.json' }]; }, /only a parameter that takes a file reads files beside it/],
    ]) {
      const broken = structuredClone(reframekit);
      const { params } = broken.tools.find(entry => entry.name === 'reframe_video');
      change(params.video, params);
      assert.throws(() => validateKitDefinition(broken), problem, JSON.stringify(params.video.beside));
    }
  } finally {
    fs.openSync = openSync;
    syncBuiltinESMExports();
    if (listening) socket.close();
    rmSync(baseDir, { recursive: true, force: true });
  }
});

// launch-film 0.3.5 reads the timeline beside a film (src/frames.js readTimeline) and the cues.json beside a track a film.json names
// (src/film.js earlierFit) through src/doc.js readDoc, since 0.4.2 the cues.json through its readGiven, which ends in readDoc and
// holds the file to what it was. readDoc looks at a file before it opens it and refuses one that is no regular
// file, and both pass over such a refusal as over a file that is not there: so check_video's film and render_launch_film's film
// mark those files regularOnly, held here to launch-film's code as installed, and launch-film's own readTimeline gives no clips for
// a film whose timeline is a fifo, at once, where makersmcp refused the call. Of the other kits' beside files only voiceoverfit's two
// reports, easysfxkit's steps.json and the fonts.json beside a fonts.css in easycaptionkit are marked so (the test of what the kit
// files name beside a file holds their code), and the rest stay refused.
test('launch-film passes over a timeline beside a film and a cues.json beside a track that are no regular file, so makersmcp does not refuse them', { skip: process.platform === 'win32' && 'Windows makes no fifo' }, () => {
  const kit = kits.find(entry => entry.kit === 'launch-film');
  const installed = resolveKit(kit, kitPaths);
  assert.ok(installed.dir, `launch-film is not installed: ${installed.reason}`);
  const source = file => readFileSync(path.join(installed.dir, 'src', file), 'utf8');
  for (const [file, lines] of [
    ['frames.js', ['function readTimeline(film) {\n  try {\n    const t = JSON.parse(readDoc(film.replace(/\\.mp4$/i, "") + ".timeline.json", TIMELINE_MOST));\n    return Array.isArray(t.clips) && t.clips.length ? t.clips : null;\n  } catch {\n    return null;\n  }\n}']],
    ['film.js', ['  const list = path.join(beside, "cues.json");\n  let cues = null;\n  try {\n    const read = confine.outside(dir, list, "film.json") ? null : JSON.parse(readGiven(list, CUES_MOST));\n    if (read && typeof read === "object" && read.musicfit !== undefined) cues = read;\n  } catch {\n    // No cues.json of musicfit\'s there.\n  }']],
    ['doc.js', ['function readGiven(file, most, name = file) {\n  try {\n    placeOf(file);\n    asGiven(file, true);\n  } catch (err) {\n    throw Object.assign(err, { refused: true });\n  }\n  return readDoc(file, most, name);\n}', 'function readDoc(file, most, name = file) {\n  const at = placeOf(file);\n  lookAt(at, most, name);\n  const fd = fs.openSync(at, fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK || 0));', 'const kindOf = (stat) => (stat.isFile() ? null : stat.isDirectory() ? "a folder" : stat.isFIFO() ? "a pipe" : stat.isSocket() ? "a socket" : "a device");']],
  ]) {
    for (const line of lines) assert.ok(source(file).includes(line), `launch-film reads it another way now: ${file}: ${line.split('\n')[0]}`);
  }
  const besides = Object.fromEntries(kit.tools.flatMap(tool => Object.entries(tool.params).filter(([, param]) => param.beside).map(([name, param]) => [`${tool.name}.${name}`, param.beside])));
  assert.deepEqual(besides, {
    'render_launch_film.film': [{ of: 'music', name: 'cues.json', regularOnly: true }],
    'check_video.film': [{ end: '\\.[mM][pP]4', name: '.timeline.json', regularOnly: true }],
  });
  const others = kits.filter(entry => entry !== kit).flatMap(entry => entry.tools.flatMap(tool => Object.values(tool.params).flatMap(param => (param.beside ?? []).map(({ name, regularOnly }) => `${entry.kit} ${name} ${regularOnly}`))));
  assert.deepEqual([...new Set(others)].sort(), ['easycaptionkit fonts.json true', 'easysfxkit steps.json true', 'reframekit .timeline.json undefined', 'reframekit steps.json undefined', 'voiceoverfit ../cues.json true', 'voiceoverfit .mp4 undefined', 'voiceoverfit clean.json true', 'voiceoverfit cues.json true']);
  const baseDir = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kit-'));
  try {
    const film = path.join(baseDir, 'film.mp4');
    writeFileSync(film, 'not a video');
    assert.equal(spawnSync('mkfifo', [path.join(baseDir, 'film.timeline.json')]).status, 0, 'mkfifo');
    const frames = path.join(installed.dir, 'src', 'frames.js');
    const run = spawnSync(process.execPath, ['-e', `process.stdout.write(JSON.stringify(require(${JSON.stringify(frames)}).readTimeline(${JSON.stringify(film)})))`], { encoding: 'utf8', timeout: 30_000, killSignal: 'SIGKILL' });
    assert.equal(run.status, 0, run.error ? `readTimeline did not return: ${run.error.message}` : run.stderr);
    assert.equal(run.stdout, 'null');
    const check = kit.tools.find(entry => entry.name === 'check_video');
    assert.ok(buildCommand(check, { film: 'film.mp4' }, { baseDir, installed: USED_KITS }).reads.includes(path.join(baseDir, 'film.timeline.json')));
  } finally {
    rmSync(baseDir, { recursive: true, force: true });
  }
});

// The socket tests above and in tests/server.test.mjs leave a socket's cases out where its path is too long for one, and their
// comments give the most bytes of a path at which Node binds a socket on Linux. This holds each number they give to what Node
// does, with names a child process binds in a folder of its own, so that the length of TMPDIR plays no part.
test('the socket tests\' comments give the most bytes of a path at which Node binds a Unix socket on Linux', { skip: process.platform !== 'linux' && 'the comments give the number for Linux' }, t => {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-socket-'));
  try {
    const probe = [
      "const fs = require('node:fs'), net = require('node:net');",
      '(async () => {',
      '  const at = [];',
      '  for (let bytes = 100; bytes <= 116; bytes += 1) {',
      "    const name = 'x'.repeat(bytes), server = net.createServer();",
      "    const listening = await new Promise(resolve => server.once('listening', () => resolve(true)).once('error', () => resolve(false)).listen(name));",
      '    if (fs.lstatSync(name, { throwIfNoEntry: false })?.isSocket()) at.push(bytes);',
      '    if (listening) await new Promise(resolve => server.close(resolve));',
      '  }',
      '  process.stdout.write(JSON.stringify(at));',
      '})();',
    ].join(' ');
    const run = spawnSync(process.execPath, ['-e', probe], { cwd: folder, encoding: 'utf8', timeout: 30_000 });
    assert.equal(run.status, 0, run.stderr);
    const at = JSON.parse(run.stdout);
    if (at.length === 0) {
      t.skip(`no Unix socket can be made in ${folder}`);
      return;
    }
    // A socket is at its path for every length from 100 bytes to the most, and for none longer.
    const most = at.at(-1);
    assert.deepEqual(at, Array.from({ length: most - 99 }, (_, index) => 100 + index));
    assert.ok(most < 116, `a socket is at a path of ${most} bytes`);
    const said = ['kits.mjs', 'server.test.mjs'].flatMap(file => [...readFileSync(new URL(file, import.meta.url), 'utf8')
      .replace(/\n *\/\/ ?/g, ' ').matchAll(/path (?:is|takes) at most (\d+) bytes/g)].map(match => `${file}: ${match[1]}`));
    assert.deepEqual(said, [...Array(3).fill(`kits.mjs: ${most}`), ...Array(2).fill(`server.test.mjs: ${most}`)]);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

// The files a kit reads beside a file a film.json names are looked at once in a call, however often the film.json names that file:
// one that names a music file 1,000 times, in four spellings of its path, makes the stat and open calls of one that names it once,
// a few of each, and one that names 200 music files of one folder looks at the cues.json they share as often as one that names one.
// launch-film reads that cues.json only as a regular file and passes over anything else (regularOnly), so makersmcp does not look at
// it for what it is at all; the looks are counted for a kit that reads any file there, render_launch_film without regularOnly.
test('the files beside a file a film.json names are looked at once in a call, however often it names the file', () => {
  const own = kits.find(kit => kit.kit === 'launch-film').tools.find(entry => entry.name === 'render_launch_film');
  assert.deepEqual(own.params.film.beside, [{ of: 'music', name: 'cues.json', regularOnly: true }]);
  const tool = structuredClone(own);
  delete tool.params.film.beside[0].regularOnly;
  const baseDir = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kit-'));
  const { openSync, statSync } = fs;
  try {
    mkdirSync(path.join(baseDir, 'track'));
    const cues = path.join(baseDir, 'track', 'cues.json');
    writeFileSync(cues, '{}');
    const songs = Array.from({ length: 200 }, (_, i) => `track/song-${i}.wav`);
    for (const song of songs) writeFileSync(path.join(baseDir, song), 'not a track');
    // The paths buildCommand gives statSync and openSync for a film.json of this music.
    const looked = (music, which = tool) => {
      writeFileSync(path.join(baseDir, 'film.json'), JSON.stringify({ look: 'launch', music, clips: [{ kind: 'page', image: songs[0] }] }));
      const seen = { stat: [], open: [] };
      fs.statSync = (file, ...rest) => {
        seen.stat.push(String(file));
        return statSync(file, ...rest);
      };
      fs.openSync = (file, ...rest) => {
        seen.open.push(String(file));
        return openSync(file, ...rest);
      };
      syncBuiltinESMExports();
      try {
        assert.ok(buildCommand(which, { film: 'film.json' }, { baseDir, installed: USED_KITS }).args.length);
      } finally {
        fs.statSync = statSync;
        fs.openSync = openSync;
        syncBuiltinESMExports();
      }
      return seen;
    };
    for (const music of [songs[0], songs]) {
      const passed = looked(music, own);
      assert.ok(!passed.stat.includes(cues) && !passed.open.includes(cues), 'launch-film\'s cues.json beside the music is not looked at');
    }
    const once = looked(songs[0]);
    assert.ok(once.stat.includes(cues), 'the cues.json beside the music is looked at');
    const spellings = [songs[0], `./${songs[0]}`, songs[0].replace('/', '//'), `track/../${songs[0]}`];
    const many = looked(Array.from({ length: 1000 }, (_, i) => spellings[i % spellings.length]));
    assert.equal(many.stat.length, once.stat.length);
    assert.equal(many.open.length, once.open.length);
    assert.ok(many.stat.length <= 20 && many.open.length <= 20, `${many.stat.length} stat calls and ${many.open.length} opens`);
    const folder = looked(songs);
    for (const kind of ['stat', 'open']) {
      assert.equal(folder[kind].filter(file => file === cues).length, once[kind].filter(file => file === cues).length, kind);
    }
  } finally {
    fs.statSync = statSync;
    fs.openSync = openSync;
    syncBuiltinESMExports();
    rmSync(baseDir, { recursive: true, force: true });
  }
});

// Each file a film.json names is looked at with one stat in a call, which the look for the files the kit reads beside it takes up,
// and one that is not there is told by the stat's answer, not by an error, which costs more: 1,000 music names that are not there
// make a stat each and none that throws, and 200 music files that are there a stat each.
test('each file a film.json names is looked at with one stat, and one that is not there makes no error', () => {
  const tool = kits.find(kit => kit.kit === 'launch-film').tools.find(entry => entry.name === 'render_launch_film');
  assert.deepEqual(tool.params.film.beside, [{ of: 'music', name: 'cues.json', regularOnly: true }]);
  const baseDir = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kit-'));
  const { statSync } = fs;
  try {
    mkdirSync(path.join(baseDir, 'track'));
    writeFileSync(path.join(baseDir, 'track', 'cues.json'), '{}');
    const songs = Array.from({ length: 200 }, (_, i) => `track/song-${i}.wav`);
    for (const song of songs) writeFileSync(path.join(baseDir, song), 'not a track');
    const gone = Array.from({ length: 1000 }, (_, i) => `gone/song-${i}.wav`);
    // The stat calls buildCommand makes for a film.json of this music, and how many of them threw.
    const looked = music => {
      writeFileSync(path.join(baseDir, 'film.json'), JSON.stringify({ look: 'launch', music, clips: [] }));
      const seen = { calls: 0, threw: 0 };
      fs.statSync = (...rest) => {
        seen.calls += 1;
        try {
          return statSync(...rest);
        } catch (error) {
          seen.threw += 1;
          throw error;
        }
      };
      syncBuiltinESMExports();
      try {
        // The film.json and each music, then the cues.json the kit reads beside the music that is there, once.
        const { reads } = buildCommand(tool, { film: 'film.json' }, { baseDir, installed: USED_KITS });
        assert.deepEqual(reads.slice(music.length + 1), music === songs ? [path.join(baseDir, 'track', 'cues.json')] : []);
        assert.equal(reads.length, music.length + 1 + (music === songs ? 1 : 0));
      } finally {
        fs.statSync = statSync;
        syncBuiltinESMExports();
      }
      return seen;
    };
    for (const music of [gone, songs]) {
      const seen = looked(music);
      assert.equal(seen.threw, 0, `${seen.threw} of ${seen.calls} stat calls threw`);
      assert.ok(seen.calls <= music.length + 5, `${seen.calls} stat calls for ${music.length} names`);
    }
  } finally {
    fs.statSync = statSync;
    syncBuiltinESMExports();
    rmSync(baseDir, { recursive: true, force: true });
  }
});

// Each file the kit files name beside a file given or in a folder given is one the installed kits read there: the line of the
// kit's code that reads it is found as it is, so a kit that changes one of those reads fails this test, and the name the kit's own
// regular expression makes from a file's name is the one the kit file's end makes, over names with and without an extension.
test('the files the kit files name beside a file and in a folder given are read there by the installed kits', () => {
  const read = (kit, file) => readFileSync(path.join(path.dirname(createRequire(import.meta.url).resolve(`${kit}/package.json`)), file), 'utf8');
  const hints = read('reframekit', 'skills/reframekit/scripts/lib/hints.js');
  const check = read('reframekit', 'skills/reframekit/scripts/lib/check.js');
  const frames = read('launch-film', 'src/frames.js');
  const film = read('launch-film', 'src/film.js');
  for (const [text, line] of [
    [hints, 'const file = video.replace(/\\.[^./\\\\]+$/, "") + ".timeline.json";'],
    [hints, 'const file = given || path.join(path.dirname(video), "steps.json");'],
    [hints, 'const json = file && /\\.json$/i.test(file) ? file : path.join(dir, "brand.json");'],
    [hints, 'const yml = file && /\\.ya?ml$/i.test(file) ? file : path.join(dir, "_brand.yml");'],
    [check, 'const formats = folder ? path.join(target, "formats.json") : /formats\\.json$/i.test(target) ? target : null;'],
    [frames, 'const t = JSON.parse(readDoc(film.replace(/\\.mp4$/i, "") + ".timeline.json", TIMELINE_MOST));'],
    [film, 'const beside = path.dirname(track);'],
    [film, 'const list = path.join(beside, "cues.json");'],
    [film, 'const read = confine.outside(dir, list, "film.json") ? null : JSON.parse(readGiven(list, CUES_MOST));'],
    [film, 'const fit = earlierFit(music.track, folder, dir);'],
  ]) assert.ok(text.includes(line), line);
  const tool = name => kits.flatMap(kit => kit.tools).find(entry => entry.name === name);
  const made = (entry, name) => `${name.replace(new RegExp(`(?:${entry.end})$`), '')}${entry.name}`;
  const names = ['film.mp4', 'film.MP4', 'film.Mp4', 'film.mov', 'film', 'film.', '.mp4', 'a.b.mp4', 'film.mp4x', 'a.b\\c'];
  for (const name of ['reframe_video', 'plan_reframe']) {
    const [steps, timeline] = tool(name).params.video.beside;
    assert.deepEqual(steps, { name: 'steps.json' });
    for (const each of names) assert.equal(made(timeline, each), `${each.replace(/\.[^./\\]+$/, '')}.timeline.json`, `${name} ${each}`);
    assert.deepEqual(tool(name).params.brand.inFolder, ['brand.json', '_brand.yml']);
  }
  assert.deepEqual(tool('check_place_limits').params.target.inFolder, ['formats.json']);
  // easycaptionkit takes one file of a brand folder, the first of three that is there, and of a font folder its fonts.css. The fonts.json
  // next to that, or next to a fonts.css given, says how each family is licensed, and one that is no regular file is passed over.
  const [caption, look] = ['caption.js', 'look.js'].map(file => read('easycaptionkit', `skills/easycaptionkit/scripts/lib/${file}`));
  for (const [text, line] of [
    [caption, 'if (role === "brand") return folder ? ["brand.json", "_brand.yml", "brand/brand.json"].map((name) => path.join(given, name)) : [given];'],
    [caption, 'const css = folder ? path.join(given, "fonts.css") : given;'],
    [caption, 'return [css, path.join(path.dirname(css), "fonts.json")];'],
    [look, 'file = ["brand.json", "_brand.yml", "brand/brand.json"].map((name) => path.join(given, name)).find((f) => fs.existsSync(f));'],
    [look, '  try {\n    kit = JSON.parse(readSmall(path.join(dir, "fonts.json"), "a fonts.json", "the folder easyfontkit made"));\n  } catch {\n    kit = null;\n  }'],
    [look, '  const odd = notAFile(file);\n  if (odd) throw Object.assign('],
  ]) assert.ok(text.includes(line), line);
  for (const name of ['caption_video', 'make_subtitles']) {
    const { brand, fonts } = tool(name).params;
    assert.deepEqual([brand.inFolder, brand.beside], [['brand.json', '_brand.yml', 'brand/brand.json'], undefined], name);
    assert.deepEqual([fonts.inFolder, fonts.beside], [['fonts.css', 'fonts.json'], [{ name: 'fonts.json', regularOnly: true }]], name);
  }
  // easysfxkit reads the steps.json beside a video where the call gives no moments, only where it is a regular file, and otherwise goes
  // on as if none were there. A call that gives moments reads no other, and no file a list names is opened.
  const place = read('easysfxkit', 'skills/easysfxkit/scripts/lib/place.js');
  for (const line of [
    'const at = path.join(path.dirname(where(video)), "steps.json");',
    'return stat && stat.isFile() ? at : null;',
    'const steps = options.moments ? null : stepsBeside(options.video);',
  ]) assert.ok(place.includes(line), line);
  for (const name of ['add_sound_effects', 'plan_sound_effects']) {
    assert.deepEqual(tool(name).params.video.beside, [{ name: 'steps.json', regularOnly: true }], name);
    assert.deepEqual([tool(name).params.moments.beside, tool(name).params.moments.reads], [undefined, undefined], name);
  }
  const [timeline] = tool('check_video').params.film.beside;
  for (const each of names) assert.equal(made(timeline, each), `${each.replace(/\.mp4$/i, '')}.timeline.json`, `check_video ${each}`);
  assert.deepEqual(tool('render_launch_film').params.film.beside, [{ of: 'music', name: 'cues.json', regularOnly: true }]);
  assert.ok(tool('render_launch_film').params.film.reads.includes('music'));
  // voiceoverfit takes a launch-film timeline's film beside it by its name, a steps.json's video and an earlier fit's by the name
  // the file gives, in the document's folder.
  const cuesCode = read('voiceoverfit', 'skills/voiceoverfit/scripts/lib/cues.js');
  for (const line of [
    'const named = /\\.timeline\\.json$/i.test(file) ? path.join(dir, path.basename(file).replace(/\\.timeline\\.json$/i, ".mp4")) : null;',
    'const video = typeof given.file === "string" && given.file.trim() ? path.join(dir, path.basename(given.file.trim())) : null;',
    'const was = typeof source.videoFile === "string" ? path.basename(source.videoFile) : null;',
  ]) assert.ok(cuesCode.includes(line), line);
  const [filmBeside] = tool('fit_voice').params.cues.beside;
  for (const each of ['film.timeline.json', 'film.TIMELINE.JSON', 'a.b.Timeline.Json']) assert.equal(made(filmBeside, each), each.replace(/\.timeline\.json$/i, '.mp4'), each);
  assert.deepEqual(tool('fit_voice').params.cues.reads, ['video.file', 'source.videoFile', 'source.videoAt']);
  // voiceoverfit takes a steps.json's video and an earlier fit's by their base names next to the file, the first trimmed, and a
  // film's .mp4 only next to a .timeline.json, where reframekit and launch-film read their timelines next to any video.
  assert.deepEqual(tool('fit_voice').params.cues.readsName, ['video.file', 'source.videoFile']);
  assert.deepEqual(tool('fit_voice').params.cues.readsNameTrimmed, ['video.file']);
  assert.equal(filmBeside.endOnly, true);
  for (const name of ['reframe_video', 'plan_reframe']) assert.equal(tool(name).params.video.beside[1].endOnly, undefined, name);
  assert.equal(tool('check_video').params.film.beside[0].endOnly, undefined);
  // The reports voiceoverfit tells a track of its own by, a fit's cues.json and a clean's clean.json, each only as a regular file:
  // beside the voice of every tool and each line file of a folder, and by fitMix beside the video of a fit, given or the one its cues
  // name. A video named by its base name or beside a film's timeline lies in the cues file's folder, one at source.videoAt anywhere.
  // For each of these files in a folder named music, a fit's own for its music, it reads that fit's cues.json too, one folder up.
  const [checks, fits, cleans, errors] = ['voice-check.js', 'voice-fit.js', 'voice-clean.js', 'errors.js'].map(file => read('voiceoverfit', `skills/voiceoverfit/scripts/lib/${file}`));
  for (const [text, line] of [
    [checks, 'for (const [report, kind] of [["cues.json", "fit"], ["clean.json", "clean"]]) {'],
    [checks, 'r = JSON.parse(readRegular(path.join(dir, report)));'],
    [checks, 'for (const { sum } of sumsOf(file)) if (sum !== null) await heldSum(file, sum);'],
    [checks, 'const t = madeOn(file, info);'],
    [checks, 'const clean = read("clean.json");'],
    [checks, 'const { file, name, info, dir, plan, links } = await planCheck(input, options);'],
    [checks, '  await primeSums(file);'],
    [cleans, '  await primeSums(file);'],
    [fits, '  for (const f of files) await primeSums(f);'],
    [fits, 'const mixOf = videoInfo ? fitMix(videoFile, videoInfo) : null;'],
    [errors, 'const was = notFile(fs.statSync(file));'],
    [checks, '  if (path.basename(dir) !== "music") return null;'],
    [checks, '  const fit = read(path.join(path.dirname(dir), "cues.json"));'],
    [checks, '  const above = fitAbove(file);'],
    [cleans, '  const sat = madeOn(file, info);'],
    [fits, '    const sat = madeOn(files[i], info);'],
  ]) assert.ok(text.includes(line), line);
  const reports = [{ name: 'cues.json', regularOnly: true }, { name: 'clean.json', regularOnly: true }, { name: '../cues.json', folder: 'music', regularOnly: true }];
  for (const name of ['fit_voice', 'clean_voice', 'check_voice']) assert.deepEqual(tool(name).params.voice.beside, reports, name);
  assert.deepEqual(tool('fit_voice').params.voice.inFolder, ['cues.json', 'clean.json']);
  assert.deepEqual(tool('fit_voice').params.video.beside, reports);
  assert.deepEqual(tool('fit_voice').params.cues.beside.slice(1), [...reports, ...reports.map(report => ({ of: 'source.videoAt', ...report }))]);
});

// What a kit file's readsFirst says of a text_or_path is what the installed kit's code reads by the text's name in the folder it
// runs in: reframekit takes its cuts as text only while nothing the system finds has that name, by the same regular expression as
// the kit file's pattern, and launch-film reads a regular file of that name, links followed in both. easyscreenshotkit reads a
// background as a file only by a picture's name, which no colour is, so background has none. reframekit takes a cuts path only by
// a name that ends in .json, in any case, which its kit file's fileEnding says, and launch-film by any name. Each line is found as
// it is, so a kit that reads its text another way fails this test.
test('the kit files say what the installed kits read by a cuts text\'s name, as their code reads it', () => {
  const read = (kit, file) => readFileSync(path.join(path.dirname(createRequire(import.meta.url).resolve(`${kit}/package.json`)), file), 'utf8');
  const tool = name => kits.flatMap(kit => kit.tools).find(entry => entry.name === name);
  const hints = read('reframekit', 'skills/reframekit/scripts/lib/hints.js');
  const script = read('reframekit', 'skills/reframekit/scripts/reframekit.js');
  const frames = read('launch-film', 'src/frames.js');
  const compose = read('easyscreenshotkit', 'skills/easyscreenshotkit/scripts/lib/compose.js');
  for (const [text, line] of [
    [hints, `const SECONDS_LIST = /^${tool('reframe_video').params.cuts.pattern}$/;`],
    [hints, 'if (SECONDS_LIST.test(text) && !fs.existsSync(text)) {'],
    [script, `if (!SECONDS_LIST.test(raw.cuts) && !/\\${tool('reframe_video').params.cuts.fileEnding}$/i.test(raw.cuts)) throw`],
    [frames, 'if (fs.existsSync(text) && fs.statSync(text).isFile()) {'],
    [compose, 'if (PICTURE_FILE.test(text)) {'],
  ]) assert.ok(text.includes(line), line);
  const marked = kits.flatMap(kit => kit.tools.flatMap(entry => Object.entries(entry.params)
    .filter(([, param]) => param.type === 'text_or_path')
    .map(([name, param]) => `${entry.name}.${name} ${param.readsFirst ?? 'none'} ${param.fileEnding ?? 'any name'}`)));
  // voiceoverfit reads a regular file of a JSON list's name in place of the list, links followed, and a script with a line break as
  // its text, never as a name.
  const cues = read('voiceoverfit', 'skills/voiceoverfit/scripts/lib/cues.js');
  for (const line of [
    'function isList(value) {\n  const text = String(value).trim();\n  if (!/^\\[[\\s\\S]*\\]$/.test(text)) return false;\n  const at = path.resolve(text);\n  if (!LISTED.has(at)) LISTED.set(at, !isFile(at));\n  return LISTED.get(at);\n}',
    'return fs.statSync(f).isFile();',
    `const TIMES = new RegExp(\`^\\\\s*\${TIME}(?:\\\\s*,\\\\s*\${TIME})*\\\\s*$\`);`,
    'const inline = /\\n/.test(String(value));',
  ]) assert.ok(cues.includes(line), line);
  // The pattern of fit_voice's cues takes the times the kit's TIMES takes, and a JSON list without a list in it; of those, the kit
  // looks up by its name only a list, trimmed, as isList reads it.
  assert.equal(tool('fit_voice').params.cues.readsFirstPattern, /^\[[\s\S]*\]$/.source.slice(1, -1));
  assert.equal(tool('fit_voice').params.cues.readsFirstTrimmed, true);
  const unpaired = structuredClone(kits.find(kit => kit.kit === 'voiceoverfit'));
  delete unpaired.tools[0].params.cues.readsFirst;
  assert.throws(() => validateKitDefinition(unpaired), /fit_voice\.cues: readsFirstPattern and readsFirstTrimmed say which texts the kit reads by their names, so they go with readsFirst/);
  const time = JSON.parse(/^const TIME = (".*");$/m.exec(cues)[1]);
  assert.equal(tool('fit_voice').params.cues.pattern, `\\s*${time}(?:\\s*,\\s*${time})*\\s*|\\s*\\[[^\\[\\]]*\\]\\s*`);
  assert.deepEqual(marked.sort(), ['check_video.cuts file any name', 'fit_voice.cues file any name', 'fit_voice.script none any name', 'make_carousel.logo none any name', 'make_carousel.outline none any name', 'make_press_kit.press none any name', 'make_press_kit.release none any name', 'plan_reframe.cuts anything .json', 'record_demo_video.background none any name', 'reframe_video.cuts anything .json']);
  assert.equal(tool('plan_reframe').params.cuts.pattern, tool('reframe_video').params.cuts.pattern);
});

// Every path a cuts refusal tells to give is one the installed kit takes, and so is every cuts path makersmcp starts with, while one
// it refuses for its name is one the kit refuses: reframekit takes --cuts only as seconds or as a name that ends in .json, in any
// case (scripts/reframekit.js), and launch-film reads a path to a regular file (src/frames.js). Each rule is taken from the kit's
// own text, and the test fails where that text is not found.
test('a cuts path a refusal tells to give, or that makersmcp starts with, is one the installed kit takes', { skip: process.platform === 'win32' && 'Windows makes links only with rights' }, () => {
  const installed = new Map(kits.map(kit => [kit.kit, resolveKit(kit, kitPaths)]));
  const reframekit = installed.get('reframekit');
  const film = installed.get('launch-film');
  assert.ok(reframekit.script && film.dir, 'reframekit and launch-film are installed');
  const parse = 'if (!SECONDS_LIST.test(raw.cuts) && !/\\.json$/i.test(raw.cuts)) throw';
  assert.ok(readFileSync(reframekit.script, 'utf8').includes(parse), 'reframekit reads --cuts another way now');
  const { SECONDS_LIST } = createRequire(reframekit.script)('./lib/hints');
  const givenCuts = 'if (fs.existsSync(text) && fs.statSync(text).isFile()) {';
  assert.ok(readFileSync(path.join(film.dir, 'src', 'frames.js'), 'utf8').includes(givenCuts), 'launch-film reads --cuts another way now');
  const takes = {
    reframekit: value => SECONDS_LIST.test(value) || /\.json$/i.test(value),
    'launch-film': value => fs.statSync(value, { throwIfNoEntry: false })?.isFile() === true,
  };
  const root = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-test-'));
  const baseDir = path.join(root, 'job');
  try {
    mkdirSync(baseDir);
    writeFileSync(path.join(baseDir, 'film.mp4'), 'x');
    writeFileSync(path.join(baseDir, 'cuts.json'), '[2.5]');
    writeFileSync(path.join(baseDir, 'cuts.JSON'), '[2.5]');
    writeFileSync(path.join(baseDir, '7.5'), '[2.5]');
    writeFileSync(path.join(baseDir, 'notes.txt'), '[2.5]');
    mkdirSync(path.join(baseDir, '3'));
    symlinkSync('cuts.json', path.join(baseDir, '12'));
    const tools = kits.flatMap(kit => kit.tools.map(tool => [kit.kit, tool]))
      .filter(([, tool]) => tool.params.cuts?.readsFirst !== undefined);
    assert.deepEqual(tools.map(([, tool]) => tool.name).sort(), ['check_video', 'plan_reframe', 'reframe_video']);
    let told = 0;
    for (const [kit, tool] of tools) {
      const call = cuts => buildCommand(tool, tool.name === 'check_video' ? { film: 'film.mp4', cuts } : { video: 'film.mp4', cuts }, { baseDir, installed });
      const answer = cuts => {
        try {
          return { cuts: lineOf(call(cuts)).cuts };
        } catch (error) {
          return { refused: error.message };
        }
      };
      for (const text of ['7.5', '3', '12', '3.0', 'cuts.json', 'cuts.JSON', './7.5', './12', 'notes.txt']) {
        const got = answer(text);
        // A text reaches the kit as it is, and a path is held to the kit's own rule.
        if (got.cuts !== undefined) {
          if (path.isAbsolute(got.cuts)) assert.ok(takes[kit](got.cuts), `${tool.name} ${text} starts ${kit} with --cuts ${got.cuts}, which ${kit} does not take`);
          continue;
        }
        // A path refused for its name is one the kit refuses.
        if (got.refused.includes('takes a file here only by a name')) assert.ok(!takes[kit](path.resolve(baseDir, text)), `${tool.name} ${text}: ${got.refused}`);
        for (const offered of got.refused.match(/\.\/[^\s,;:]*[^\s,;:.]/g) ?? []) {
          const built = answer(offered);
          told += 1;
          assert.ok(built.cuts !== undefined && takes[kit](built.cuts), `${tool.name} ${text}: the refusal tells ${offered}, which ${kit} does not take (${got.refused})`);
        }
      }
    }
    assert.ok(told > 0, 'no refusal told a ./ path at all');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// voiceoverfit reads a regular file of a JSON list's name in the folder it runs in in place of the list given as cues: the refusal of
// such a text tells ./<name>, which the kit reads as that file, as it is then no list and no times, while a list that no entry is
// named after reaches the kit as the text it is.
test('a cues list a refusal tells to give as ./<name> is one voiceoverfit reads as a file, and one with no entry of its name stays text', () => {
  const definition = kits.find(kit => kit.kit === 'voiceoverfit');
  const tool = definition.tools.find(entry => entry.name === 'fit_voice');
  const { typed } = createRequire(resolveKit(definition, kitPaths).script)('./lib/cues');
  const baseDir = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'makersmcp-cues-')));
  try {
    writeFileSync(path.join(baseDir, 'take.wav'), 'RIFF');
    writeFileSync(path.join(baseDir, '[2.5]'), '[2.5]');
    const call = cues => buildCommand(tool, { voice: 'take.wav', cues }, { baseDir, installed: new Map([['voiceoverfit', resolveKit(definition, kitPaths)]]) });
    assert.throws(() => call('[2.5]'), /^Error: cues: voiceoverfit reads a file named \[2\.5\] in .*, the folder kits run in, in place of the text \[2\.5\]: give \.\/\[2\.5\] to use it, or rename it to use the text\.$/);
    const given = JSON.parse(call('./[2.5]').stdin).cues;
    assert.equal(given, path.join(baseDir, '[2.5]'));
    assert.equal(typed(given), false, 'voiceoverfit reads ./[2.5] as a file');
    assert.equal(JSON.parse(call('[4.5]').stdin).cues, '[4.5]');
    assert.equal(typed('[4.5]'), true);
    // Seconds are never looked up by name, as voiceoverfit tests them first and takes them as text, so an entry named like them
    // refuses nothing; a list is looked up by its name with the white space at its ends taken off, as the kit trims it first.
    writeFileSync(path.join(baseDir, '0,2,4'), '[1]');
    assert.equal(JSON.parse(call('0,2,4').stdin).cues, '0,2,4');
    assert.equal(typed('0,2,4'), true);
    assert.throws(() => call('[2.5] '), /^Error: cues: voiceoverfit reads a file named \[2\.5\] in .*, the folder kits run in, in place of the text \[2\.5\]: give \.\/\[2\.5\] to use it, or rename it to use the text\.$/);
    assert.throws(() => call(' [2.5]'), /give \.\/\[2\.5\] to use it/);
  } finally {
    rmSync(baseDir, { recursive: true, force: true });
  }
});

// A file of brand/ and the one of its name in the brand folder given are compared a piece of at most 1 MB of each at a time, so two
// large pictures take no more memory than two pieces: two equal files of 5 MB, and of 5 MB and 3 bytes, come back and the call starts,
// with no read of more than 1 MB, and two that differ only in their last byte are told apart, which refuses it.
test('a file of brand/ is compared with the one in the brand folder given a piece of at most 1 MB at a time', () => {
  const tool = kits.find(kit => kit.kit === 'launch-film').tools.find(entry => entry.name === 'make_launch_film');
  const baseDir = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kit-'));
  const { readSync } = fs;
  try {
    for (const folder of [path.join(baseDir, 'film', 'brand'), path.join(baseDir, 'kit')]) {
      mkdirSync(folder, { recursive: true });
      writeFileSync(path.join(folder, 'brand.json'), JSON.stringify({ version: 1 }));
    }
    const call = () => buildCommand(tool, { url: 'https://acme.com', brand: 'kit', out_dir: 'film' }, { baseDir, installed: USED_KITS });
    for (const size of [5 * 1024 * 1024, 5 * 1024 * 1024 + 3]) {
      const bytes = Buffer.alloc(size);
      for (let i = 0; i < size; i += 1) bytes[i] = i % 251;
      writeFileSync(path.join(baseDir, 'film', 'brand', 'big.bin'), bytes);
      writeFileSync(path.join(baseDir, 'kit', 'big.bin'), bytes);
      let most = 0;
      let asked = 0;
      fs.readSync = (fd, buffer, offset, length, position) => {
        if (typeof length === 'number') {
          most = Math.max(most, length);
          asked += length;
        }
        return readSync(fd, buffer, offset, length, position);
      };
      syncBuiltinESMExports();
      let built;
      try {
        built = call();
      } finally {
        fs.readSync = readSync;
        syncBuiltinESMExports();
      }
      assert.ok(member(built, 'brand'), `${size}`);
      assert.ok(asked >= 2 * size, `${size}: ${asked} bytes asked for`);
      assert.ok(most <= 1024 * 1024, `${size}: ${most} bytes asked for in one read`);
      bytes[size - 1] = (bytes[size - 1] + 1) % 251;
      writeFileSync(path.join(baseDir, 'kit', 'big.bin'), bytes);
      assert.throws(call, { message: /brand holds big\.bin, which its brand\.json does not list and the copy would not bring back\./ }, `${size}`);
    }
  } finally {
    fs.readSync = readSync;
    syncBuiltinESMExports();
    rmSync(baseDir, { recursive: true, force: true });
  }
});

// makersmcp compares no more than 256 MB of brand/'s files with those of the brand folder given in one call, each pair counted by its
// size before any of it is read, as a file of zeros that takes no room on the disk, or many names of one file, may say it holds
// terabytes. Past that the call is refused in words of its own with nothing more read: one pair of 1 GB, and eight names of one
// file of 160 MB on each side, where the second pair would pass it. Two pairs of 128 MB, one in a folder of brand/, start, each
// read whole, and one byte more on each side refuses the call.
test('brand/ is compared with the brand folder given for no more than 256 MB of its files in one call', { skip: process.platform === 'win32' && 'a file made larger with truncate takes that room on the disk on Windows' }, () => {
  const tool = kits.find(kit => kit.kit === 'launch-film').tools.find(entry => entry.name === 'make_launch_film');
  const baseDir = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kit-'));
  const MB = 1024 * 1024;
  const { readSync } = fs;
  // brand/ in <name>/film and the brand folder <name>/kit, each with its brand.json and a file of zeros for each of `sizes`, and
  // each name of `links` a second name of the file it gives, on each side.
  const make = (name, sizes, links = {}) => {
    for (const top of [path.join(baseDir, name, 'film', 'brand'), path.join(baseDir, name, 'kit')]) {
      mkdirSync(top, { recursive: true });
      writeFileSync(path.join(top, 'brand.json'), JSON.stringify({ version: 1 }));
      for (const [file, size] of Object.entries(sizes)) {
        mkdirSync(path.dirname(path.join(top, file)), { recursive: true });
        writeFileSync(path.join(top, file), '');
        fs.truncateSync(path.join(top, file), size);
      }
      for (const [file, to] of Object.entries(links)) fs.linkSync(path.join(top, to), path.join(top, file));
    }
  };
  // The call for <name>, what it gave or threw, and the bytes it asked readSync for.
  const call = name => {
    let asked = 0;
    fs.readSync = (fd, buffer, offset, length, position) => {
      if (typeof length === 'number') asked += length;
      return readSync(fd, buffer, offset, length, position);
    };
    syncBuiltinESMExports();
    try {
      const built = buildCommand(tool, { url: 'https://acme.com', brand: `${name}/kit`, out_dir: `${name}/film` }, { baseDir, installed: USED_KITS });
      return { built, asked };
    } catch (error) {
      return { error, asked };
    } finally {
      fs.readSync = readSync;
      syncBuiltinESMExports();
    }
  };
  const at = (name, ...rest) => path.join(baseDir, name, ...rest);
  const refusal = name => `make_launch_film replaces the brand folder in ${at(name, 'film')} with a copy of ${at(name, 'kit')}, deleting what is there, and ${at(name, 'film', 'brand')} holds more than 256 MB of files that ${at(name, 'kit')} holds too under the same names and sizes, too much to compare byte for byte. Give another out_dir, or move those files first.`;
  try {
    make('one', { 'big.bin': 1024 * MB });
    let result = call('one');
    assert.equal(result.error?.message, refusal('one'));
    assert.ok(result.asked < MB, `${result.asked} bytes asked for`);

    make('linked', { 'big0.bin': 160 * MB }, Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map(i => [`big${i}.bin`, 'big0.bin'])));
    result = call('linked');
    assert.equal(result.error?.message, refusal('linked'));
    assert.ok(result.asked >= 2 * 160 * MB && result.asked < 2 * 160 * MB + MB, `${result.asked} bytes asked for`);

    make('even', { 'a.bin': 128 * MB, 'more/b.bin': 128 * MB });
    result = call('even');
    assert.equal(result.error, undefined);
    assert.ok(member(result.built, 'brand'));
    assert.ok(result.asked >= 2 * 256 * MB && result.asked < 2 * 256 * MB + MB, `${result.asked} bytes asked for`);
    for (const top of [at('even', 'film', 'brand'), at('even', 'kit')]) fs.truncateSync(path.join(top, 'more', 'b.bin'), 128 * MB + 1);
    result = call('even');
    assert.equal(result.error?.message, refusal('even'));
    assert.ok(result.asked >= 2 * 128 * MB && result.asked < 2 * 128 * MB + MB, `${result.asked} bytes asked for`);
  } finally {
    fs.readSync = readSync;
    syncBuiltinESMExports();
    rmSync(baseDir, { recursive: true, force: true });
  }
});

// A brand folder the call gives inside out_dir is written in a refusal as a path the call gave, each format character of its name
// as its escape, in each place the refusal names it: here as the folder copied and as the one brand/ is compared with.
test('a brand folder given inside out_dir is written as a path the call gave wherever a refusal names it', { skip: process.platform === 'win32' && 'a file made larger with truncate takes that room on the disk on Windows' }, () => {
  const tool = kits.find(kit => kit.kit === 'launch-film').tools.find(entry => entry.name === 'make_launch_film');
  const baseDir = fs.realpathSync(mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kit-')));
  const joiner = String.fromCodePoint(0x200d);
  const escape = `${String.fromCharCode(92)}u200d`;
  try {
    for (const [given, folder] of [[`film/k${joiner}it`, 'film'], [`k${joiner}it`, 'other']]) {
      for (const top of [path.join(baseDir, folder, 'brand'), path.join(baseDir, given)]) {
        mkdirSync(top, { recursive: true });
        writeFileSync(path.join(top, 'brand.json'), JSON.stringify({ version: 1 }));
        writeFileSync(path.join(top, 'big.bin'), '');
        fs.truncateSync(path.join(top, 'big.bin'), 300 * 1024 * 1024);
      }
      const copied = path.join(baseDir, given.replace(joiner, escape));
      assert.throws(
        () => buildCommand(tool, { url: 'https://acme.com', brand: given, out_dir: folder }, { baseDir, installed: USED_KITS }),
        { message: `make_launch_film replaces the brand folder in ${path.join(baseDir, folder)} with a copy of ${copied}, deleting what is there, and ${path.join(baseDir, folder, 'brand')} holds more than 256 MB of files that ${copied} holds too under the same names and sizes, too much to compare byte for byte. Give another out_dir, or move those files first.` },
        given,
      );
    }
  } finally {
    rmSync(baseDir, { recursive: true, force: true });
  }
});

// A path below a brand folder the call gives inside out_dir is written whole as a path the call gave too, each format character of
// it as its escape: here a file of that folder that reads on past its size, a link to /proc/self/stat compared with brand/x.
test('a file below a brand folder given inside out_dir is written as a path the call gave when a refusal names it', { skip: process.platform !== 'linux' && 'only Linux has /proc/self/stat' }, async () => {
  const { PAST_SIZE } = await import('../dist/args.js');
  const tool = kits.find(kit => kit.kit === 'launch-film').tools.find(entry => entry.name === 'make_launch_film');
  const baseDir = fs.realpathSync(mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kit-')));
  const joiner = String.fromCodePoint(0x200d);
  try {
    const brand = path.join(baseDir, 'film', 'brand');
    const given = path.join(baseDir, 'film', `k${joiner}it`);
    for (const top of [brand, given]) {
      mkdirSync(top, { recursive: true });
      writeFileSync(path.join(top, 'brand.json'), JSON.stringify({ version: 1 }));
    }
    writeFileSync(path.join(brand, 'x'), '');
    symlinkSync('/proc/self/stat', path.join(given, 'x'));
    assert.throws(
      () => buildCommand(tool, { url: 'https://acme.com', brand: `film/k${joiner}it`, out_dir: 'film' }, { baseDir, installed: USED_KITS }),
      { message: `brand: ${path.join(baseDir, 'film', `k${String.fromCharCode(92)}u200dit`, 'x')} ${PAST_SIZE}` },
    );
  } finally {
    rmSync(baseDir, { recursive: true, force: true });
  }
});

// launch-film 0.3.5 reads a kit's brand.json up to 16 MB (src/brand.js BRAND_MOST, read by src/doc.js readGiven through brandText),
// the one an easybrandkit run of a plan writes among them, so its tools that replace brand/ give that bound as the marker's
// markerMost, read here from the installed launch-film's code: makersmcp reads a brand/ folder's brand.json up to that size for its
// version and the files it lists, which a kit's own file of the folder is told by, and a larger one may list any name, so the call
// is refused as for one makersmcp cannot read, for a website and for an App Store page, where an ordinary one would have the kit make
// the folder again. launch-film's own reader reads a brand.json of that size and refuses one a byte larger. makersmcp read 1 MB of it.
test('a brand/ folder\'s brand.json is read up to the 16 MB launch-film reads of one, and a larger one refuses the call as one makersmcp cannot read', () => {
  const kit = kits.find(entry => entry.kit === 'launch-film');
  const installed = resolveKit(kit, kitPaths);
  assert.ok(installed.dir, `launch-film is not installed: ${installed.reason}`);
  const code = readFileSync(path.join(installed.dir, 'src', 'brand.js'), 'utf8');
  const [, ...factors] = /^const BRAND_MOST = (\d+) \* (\d+) \* (\d+);$/m.exec(code) ?? [];
  assert.equal(factors.length, 3, 'launch-film bounds a brand.json another way now');
  assert.ok(code.includes('const brandText = (file) => readGiven(file, BRAND_MOST, path.basename(file));'), 'launch-film reads a brand.json another way now');
  const most = factors.reduce((product, factor) => product * Number(factor), 1);
  const replacing = kit.tools.filter(entry => entry.out?.replaces?.brand);
  assert.deepEqual(replacing.map(entry => [entry.name, entry.out.replaces.brand.markerMost]), ['make_launch_film', 'plan_launch_film', 'make_launch_stills'].map(name => [name, most]));
  const { readDoc } = createRequire(path.join(installed.dir, 'package.json'))('./src/doc.js');
  const tool = kit.tools.find(entry => entry.name === 'make_launch_film');
  const baseDir = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kit-'));
  try {
    const brand = path.join(baseDir, 'film', 'brand');
    mkdirSync(brand, { recursive: true });
    // A file only the marker's list makes a kit's own, which a marker read for no names would leave as one the run would lose.
    writeFileSync(path.join(brand, 'logo-01.png'), '');
    const marker = path.join(brand, 'brand.json');
    const json = JSON.stringify({ version: 1, logos: [{ file: 'logo-01.png' }] });
    const sized = bytes => writeFileSync(marker, `${json}${' '.repeat(bytes - json.length)}`);
    const call = url => () => buildCommand(tool, { url, out_dir: 'film' }, { baseDir, installed: USED_KITS });
    const urls = ['https://acme.com', 'https://apps.apple.com/us/app/acme/id1234567890'];
    for (const bytes of [json.length, 1048576 + 1, 2 * 1048576, most]) {
      sized(bytes);
      for (const url of urls) assert.ok(member(call(url)(), 'out'), `${bytes} ${url}`);
      assert.equal(readDoc(marker, most).length, bytes);
    }
    // The marker is read in one pass, never whole with JSON.parse, which takes seconds and hundreds of MB for some of 16 MB. The
    // calls are counted, not refused, as a reader that catches what JSON.parse throws would take a refusal for a marker no kit made.
    const { parse } = JSON;
    let whole = 0;
    JSON.parse = (text, ...rest) => {
      if (String(text).length >= 1048576) whole += 1;
      return parse(text, ...rest);
    };
    try {
      assert.ok(member(call(urls[0])(), 'out'));
    } finally {
      JSON.parse = parse;
    }
    assert.equal(whole, 0, 'a marker was given to JSON.parse whole');
    sized(most + 1);
    for (const url of urls) {
      assert.throws(call(url), { message: new RegExp(`, and ${escapeRegExp(marker)} is larger than ${most / 1048576} MB, too large for makersmcp to read\\. Give another out_dir, or move those files first\\.$`) }, url);
    }
    assert.throws(() => readDoc(marker, most), { message: `launch-film takes a file here only up to ${most / 1048576} MB, and ${marker} is larger` });
    // markerMost is a whole number of MiB from 1 to 16, for a marker read for its version or its lists.
    const kitWith = change => {
      const copy = structuredClone(kit);
      change(copy.tools.find(entry => entry.name === 'make_launch_film').out.replaces.brand);
      return () => validateKitDefinition(copy);
    };
    for (const markerMost of [0, 1048575, 1.5 * 1048576, 17 * 1048576, '16777216', null]) {
      assert.throws(kitWith(brand => { brand.markerMost = markerMost; }), /make_launch_film: replaces\.brand: markerMost is the largest marker the kit reads, in bytes, a whole number of MiB from 1 to 16, like 16777216/, String(markerMost));
    }
    assert.doesNotThrow(kitWith(brand => { brand.markerMost = 1048576; }));
    assert.throws(kitWith(brand => { delete brand.version; delete brand.lists; }), /make_launch_film: replaces\.brand: markerMost says how much of the marker makersmcp reads for its version and its lists, so it goes with version or lists/);
    // A marker that lists more than 10,000 names, at one place or over several, is not looked through, as a kit lists a few dozen and
    // telling a million names from the folder's files took seconds: it counts as one makersmcp cannot read, for a website and for an
    // App Store page. 10,000 are read, and a key given again lets go of what it listed before, as JSON.parse does.
    const names = count => Array.from({ length: count }, (_, i) => ({ file: i === 0 ? 'logo-01.png' : `n-${i}.png` }));
    for (const [listing, read] of [
      [{ version: 1, logos: names(10000) }, true],
      [{ version: 1, logos: names(10001) }, false],
      [{ version: 1, logos: names(5000), screenshots: names(5001) }, false],
      [{ version: 1, card: { file: 'logo-01.png' }, stores: [{ assets: names(10001) }] }, false],
    ]) {
      writeFileSync(marker, JSON.stringify(listing));
      for (const url of urls) {
        if (read) assert.ok(member(call(url)(), 'out'), url);
        else assert.throws(call(url), { message: new RegExp(`, and ${escapeRegExp(marker)} lists more than 10,000 names, too many for makersmcp to read\\. Give another out_dir, or move those files first\\.$`) }, `${url} ${Object.keys(listing)}`);
      }
    }
    writeFileSync(marker, `{"version":1,"logos":${JSON.stringify(names(10001))},"logos":[{"file":"logo-01.png"}]}`);
    for (const url of urls) assert.ok(member(call(url)(), 'out'), url);
    // The marker's own bound holds for any kit file: one that gives none is read up to 1 MB, as before.
    const bare = structuredClone(tool);
    delete bare.out.replaces.brand.markerMost;
    sized(1048576 + 1);
    assert.throws(() => buildCommand(bare, { url: urls[0], out_dir: 'film' }, { baseDir, installed: USED_KITS }), { message: new RegExp(`, and ${escapeRegExp(marker)} is larger than 1 MB, too large for makersmcp to read\\.`) });
    sized(1048576);
    assert.ok(member(buildCommand(bare, { url: urls[0], out_dir: 'film' }, { baseDir, installed: USED_KITS }), 'out'));
  } finally {
    rmSync(baseDir, { recursive: true, force: true });
  }
});

// A brand.json of 16 MB is read in one pass that builds only its version and the names its lists give (src/places.ts markerValues),
// as JSON.parse and listedIn read them, so what the read costs grows with its size alone: here against JSON.parse and listedIn on
// documents made from a fixed seed, with keys given twice and written with escapes, numbers for the version in every form JSON
// takes, a byte order mark and documents broken by one character, which name nothing as JSON.parse refuses them, and on the markers
// the test of easybrandkit's kitFiles reads. JSON.parse of 16 MB of nested lists took 3 seconds and 436 MB here.
test('a brand/ folder\'s brand.json is read in one pass as JSON.parse and listedIn read it, its version a number and its lists through lists only where a step is marked []', async t => {
  const { markerValues } = await import('../dist/places.js');
  const { listedIn } = await import('../dist/args.js');
  const lists = kits.find(entry => entry.kit === 'launch-film').tools.find(entry => entry.name === 'plan_launch_film').out.replaces.brand.lists;
  const expected = text => {
    let json;
    try {
      json = JSON.parse(text);
    } catch {
      return undefined;
    }
    const version = json !== null && typeof json === 'object' && !Array.isArray(json) && Object.hasOwn(json, 'version') && typeof json.version === 'number' ? json.version : undefined;
    return { version, listed: lists.map(where => listedIn(json, where)) };
  };
  const read = text => {
    const values = markerValues(Buffer.from(text), lists);
    return values && { version: values.version, listed: values.listed.map(names => names.map(name => path.basename(name)).filter(Boolean)) };
  };
  let seed = 20261215;
  const random = () => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return seed / 4294967296;
  };
  const pick = list => list[Math.floor(random() * list.length)];
  const KEYS = ['version', 'logos', 'file', 'svg', 'card', 'stores', 'assets', 'screenshots', 'x', '__proto__', 'versio\\u006e', 'fil\\u0065', 'logo\\u0073', 'file\\n'];
  const SCALARS = ['1', '1.0', '1e0', '10E-1', '-1', '0', '-0', '2', '1e400', 'true', 'false', 'null', '"1"', '"a.png"', '""', '"x/y.png"', '"\\u0061.png"', '"é.png"', '"/"', '"\\ud800"'];
  const value = depth => {
    const roll = depth === 0 ? 0.3 + random() * 0.7 : random();
    if (depth > 4 || roll < 0.3) return pick(SCALARS);
    const count = (depth === 0 ? 1 : 0) + Math.floor(random() * 4);
    if (roll < 0.65) return `{${Array.from({ length: count }, () => `${pick(['', ' '])}"${pick(KEYS)}"${pick(['', '\n'])}:${value(depth + 1)}`).join(',')}}`;
    return `[${Array.from({ length: count }, () => value(depth + 1)).join(pick([',', ', ']))}]`;
  };
  const broken = text => {
    if (random() < 0.7) return text;
    const at = Math.floor(random() * (text.length + 1));
    return `${text.slice(0, at)}${pick([',', ']', '}', '"', ':', '\\', 'x', '\u0001', ' ', '\uFEFF', '0', '-', '.', 'e', 'é'])}${text.slice(at)}`;
  };
  // A document in a marker's shape, as a kit writes one and as one may go wrong: an object whose logos, screenshots, card and stores,
  // and each store's assets, are a list, one value or something else, their items objects with file and svg of any kind, keys given
  // twice or written with escapes, other keys and noise among them, so names come up at every place the lists give.
  const NAMES = ['"a.png"', '"logo-01.png"', '"x/y.png"', '"\\u0061.png"', '"é.png"', '"/"', '""', '"\\ud800"', '"dir/.hidden.png"', '"a\\\\b.png"'];
  const named = depth => {
    const roll = random();
    if (roll < 0.6) return pick(NAMES);
    if (roll < 0.8) return pick(SCALARS);
    return value(depth + 1);
  };
  const shaped = (depth, keys, make) => `{${Array.from({ length: 1 + Math.floor(random() * 3) }, () => {
    const key = random() < 0.85 ? pick(keys) : pick(KEYS);
    return `${pick(['', ' '])}"${key}":${make(key, depth + 1)}`;
  }).join(',')}}`;
  const item = depth => (random() < 0.85 ? shaped(depth, ['file', 'svg', 'fil\\u0065', 'file', 'svg', 'type'], () => named(depth)) : value(depth + 1));
  const listOrOne = (depth, make) => {
    const roll = random();
    if (roll < 0.6) return `[${Array.from({ length: Math.floor(random() * 7) }, () => (random() < 0.9 ? make(depth + 1) : `[${make(depth + 2)}]`)).join(',')}]`;
    if (roll < 0.9) return make(depth + 1);
    return pick(SCALARS);
  };
  const store = depth => (random() < 0.9 ? shaped(depth, ['assets', 'type', 'asset\\u0073'], key => (/^asset/.test(key) ? listOrOne(depth + 1, item) : named(depth))) : value(depth + 1));
  const marker = () => shaped(0, ['version', 'logos', 'screenshots', 'card', 'stores', 'logos', 'x'], (key, depth) => {
    if (key === 'version') return pick(SCALARS);
    if (key === 'card') return random() < 0.8 ? item(depth) : listOrOne(depth, item);
    if (key === 'stores') return listOrOne(depth, store);
    if (key === 'x') return value(depth);
    return listOrOne(depth, item);
  });
  // The names at each place as JSON.parse gives them, before their base names, and the first two past a bound of one a place, which
  // is what the pass keeps of them under that bound, a key given again in an object letting go of what it found, as JSON.parse does.
  const raw = (json, where) => {
    let found = [json];
    for (const step of where.split('.')) {
      const listed = step.endsWith('[]');
      const key = listed ? step.slice(0, -2) : step;
      found = found.flatMap(value => (value === null || typeof value !== 'object' || Array.isArray(value) || !Object.hasOwn(value, key) ? [] : listed && Array.isArray(value[key]) ? value[key] : [value[key]]));
    }
    return found.filter(value => typeof value === 'string' && value !== '');
  };
  let unread = 0;
  let versions = 0;
  // For each place, the documents JSON.parse reads that name a file there, and those that name more than two, past the bound the pass
  // is held to below.
  const naming = lists.map(() => 0);
  const many = lists.map(() => 0);
  for (let n = 0; n < 20000; n++) {
    const text = `${random() < 0.05 ? '\uFEFF' : ''}${broken(n % 2 ? marker() : value(0))}`;
    const want = expected(text);
    if (want === undefined) unread++;
    else if (want.version !== undefined) versions++;
    assert.deepEqual(read(text), want, text);
    if (want === undefined) continue;
    const found = lists.map(where => raw(JSON.parse(text), where));
    found.forEach((names, i) => {
      if (names.length) naming[i] += 1;
      if (names.length > 2) many[i] += 1;
    });
    assert.deepEqual(markerValues(Buffer.from(text), lists, 1).listed, found.map(names => names.slice(0, 2)), text);
  }
  // Both kinds came up: documents JSON.parse reads and documents it refuses, documents with a version, and at every place documents
  // that name a file, and documents that name more than two at every place that can.
  assert.ok(unread > 2000 && unread < 18000, `${unread} of 20000`);
  assert.ok(versions > 200, `${versions} with a version`);
  // card.file names one file at most, as card is one object and the last of a key given twice counts.
  lists.forEach((where, i) => assert.ok(naming[i] > 500 && (many[i] > 20 || !where.includes('[]')), `${where}: ${naming[i]} documents name a file there, ${many[i]} more than two`));
  t.diagnostic(`${unread} of 20000 no JSON, ${versions} with a version; ${lists.map((where, i) => `${where} named in ${naming[i]}, more than two in ${many[i]}`).join('; ')}`);
  for (const marker of [
    { version: 1, logos: [{ file: 'logo-01.png', svg: 'logo-01.svg' }, { file: 'logo-02.png' }], screenshots: [{ file: 'screen-01.png' }], card: { file: 'card.png' }, stores: [{ type: 'appstore', assets: [{ file: 'appstore-icon.png' }] }] },
    { logos: { file: 'logo-01.png', svg: 'logo-01.svg' }, screenshots: { file: 'screen-01.png' }, stores: { assets: { file: 'icon.png' } } },
    [{ version: 1, logos: [{ file: 'logo-01.png' }], card: { file: 'card.png' } }],
    { logos: [[{ file: 'a.png' }], [[{ file: 'b.png' }]]], screenshots: [{ file: ['c.png'] }], stores: [[{ assets: [{ file: 'd.png' }] }], { assets: [[{ file: 'e.png' }]] }] },
    { logos: [{ file: 'logo.png/' }, { file: 'a/b/c.png' }, { file: 'a\\b.png' }, { file: '/' }, { file: '' }], card: { file: [] } },
    'brand.json', 7, null,
  ]) {
    assert.deepEqual(read(JSON.stringify(marker)), expected(JSON.stringify(marker)), JSON.stringify(marker));
  }
  // A marker of 16 MB of nested lists, or of one long name, is read whole.
  const deep = `${'['.repeat(8388608)}${']'.repeat(8388608)}`;
  assert.deepEqual(read(deep), { version: undefined, listed: lists.map(() => []) });
  const long = JSON.stringify({ version: 1, card: { file: 'c'.repeat(16 * 1048576 - 40) } });
  assert.deepEqual(read(long).listed[lists.indexOf('card.file')], ['c'.repeat(16 * 1048576 - 40)]);
});

// launch-film reads a film.json only up to a bound of its own and refuses a larger one before any work (src/film.js FILM_MOST, read
// by src/doc.js readGiven), so render_launch_film's film and make_launch_stills' source give that bound as readsMost, read here from
// the installed launch-film's code: a film.json of that size is read for the files it names, and one a byte larger is refused
// before anything starts, in words that say launch-film takes no larger one and would refuse it, as launch-film's own reader
// refuses that file in the same words.
test('a film.json larger than launch-film reads refuses the call in words that say launch-film would refuse it, and one of its bound is read for the files it names', () => {
  const kit = kits.find(entry => entry.kit === 'launch-film');
  const installed = resolveKit(kit, kitPaths);
  assert.ok(installed.dir, `launch-film is not installed: ${installed.reason}`);
  const code = readFileSync(path.join(installed.dir, 'src', 'film.js'), 'utf8');
  const [, times, unit] = /^const FILM_MOST = (\d+) \* (\d+);$/m.exec(code) ?? [];
  assert.ok(times && unit, 'launch-film bounds its film.json another way now');
  assert.ok(code.includes('read = readGiven(file, FILM_MOST);'), 'launch-film reads its film.json another way now');
  const most = Number(times) * Number(unit);
  const { readDoc } = createRequire(path.join(installed.dir, 'package.json'))('./src/doc.js');
  const baseDir = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kit-'));
  const file = path.join(baseDir, 'film.json');
  try {
    const json = JSON.stringify({ clips: [{ image: 'pic.png' }] });
    const sized = bytes => writeFileSync(file, `${json}${' '.repeat(bytes - json.length)}`);
    for (const [name, param] of [['render_launch_film', 'film'], ['make_launch_stills', 'source']]) {
      const tool = kit.tools.find(entry => entry.name === name);
      assert.equal(tool.params[param].readsMost, most, `${name}.${param}`);
      const call = () => buildCommand(tool, { [param]: 'film.json' }, { baseDir, installed: new Map([[kit.kit, installed]]) });
      sized(most + 1);
      assert.throws(call, { message: `${param}: launch-film takes a file here only up to ${most / 1048576} MB, and would refuse ${file}, which is larger. ${tool.params[param].description}` }, name);
      assert.throws(() => readDoc(file, most), { message: `launch-film takes a file here only up to ${most / 1048576} MB, and ${file} is larger` });
      sized(most);
      assert.deepEqual(call().reads, [file, path.join(baseDir, 'pic.png')], name);
      assert.equal(readDoc(file, most).length, most);
    }
  } finally {
    rmSync(baseDir, { recursive: true, force: true });
  }
});

// voiceoverfit reads a cues file of up to 16 MB, by its size, and the video it names at each place as one value, never through a
// list (lib/cues.js readJson and readCues), so fit_voice's cues say both (readsMost and readsOne, tests/facts.test.mjs reading
// cues_mb from the same code), while every other parameter that reads a file for the files it names, launch-film's film.json, is
// read through its lists and up to launch-film's own 1 MB (the test above). A cues file of 2 MB and those just under and at the
// bound start the kit, whose dry run reads and parses the file as a fit does and ends with 0; one a byte past it is refused before
// the kit starts, in words that say the bound and that the kit would refuse it, as the kit does, given it alone, with exit code 2.
test('fit_voice\'s cues are read up to voiceoverfit\'s 16 MB, each place as one value, and a cues file of 2 MB, of 16 MB and just under is taken in its dry run, while one past is refused in words that say the bound', { skip: !hasFfmpeg && 'its dry run needs ffmpeg' }, async () => {
  const kit = kits.find(entry => entry.kit === 'voiceoverfit');
  const tool = kit.tools.find(entry => entry.name === 'fit_voice');
  const cues = tool.params.cues;
  assert.equal(cues.readsMost, kit.facts.cues_mb * 1048576);
  assert.equal(cues.readsOne, true);
  const code = readFileSync(path.join(path.dirname(createRequire(import.meta.url).resolve('voiceoverfit/package.json')), 'skills/voiceoverfit/scripts/lib/cues.js'), 'utf8');
  for (const line of [
    `refuseLarge(file, { most: ${kit.facts.cues_mb} * 1048576, kind: "a cues file", what });`,
    'const given = json.video && typeof json.video === "object" ? json.video : {};',
    'const source = json.source && typeof json.source === "object" ? json.source : {};',
    'const at = was && typeof source.videoAt === "string" && relative(source.videoAt) && source.videoAt.split("/").pop() === was ? path.resolve(dir, source.videoAt) : null;',
  ]) assert.ok(code.includes(line), line);
  const others = kits.flatMap(entry => entry.tools.flatMap(each => Object.entries(each.params)
    .filter(([name, param]) => param.reads && !(each.name === 'fit_voice' && name === 'cues'))
    .map(([name, param]) => `${each.name}.${name} ${param.readsMost ?? 'as before'} ${param.readsOne ?? 'as before'} ${param.readsBom ?? 'as before'}`)));
  assert.deepEqual(others, ['render_launch_film.film 1048576 as before true', 'make_launch_stills.source 1048576 as before true']);
  // voiceoverfit takes a byte order mark off a cues file, and launch-film off each document it reads since 0.4.2, a film.json among
  // them (src/doc.js readDoc).
  assert.equal(cues.readsBom, true);
  assert.ok(code.includes('text = readRegular(file, { most: 16 * 1048576, given: true }).replace(/^\uFEFF/, "");'));
  const filmDir = path.dirname(createRequire(import.meta.url).resolve('launch-film/package.json'));
  assert.match(readFileSync(path.join(filmDir, 'src', 'film.js'), 'utf8'), /^ +read = readGiven\(file, FILM_MOST\);\n +film = JSON\.parse\(read\);$/m);
  assert.ok(readFileSync(path.join(filmDir, 'src', 'doc.js'), 'utf8').includes('readWhole(fd, stat.size).toString("utf8").replace(/^\\ufeff/, "");'));

  const installed = resolveKit(kit, kitPaths);
  assert.ok(installed.script, `voiceoverfit cannot run here: ${installed.reason}`);
  const folder = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kits-'));
  try {
    const json = JSON.stringify({ fps: 30, cuts: [96, 225] });
    const sized = bytes => writeFileSync(path.join(folder, 'cues.json'), `${json}${' '.repeat(bytes - json.length)}`);
    for (const bytes of [2 * 1048576, cues.readsMost - 1, cues.readsMost]) {
      sized(bytes);
      const outcome = await paramsDryRun(installed, tool, { cues: 'cues.json' }, folder);
      assert.ok(outcome.ran, `${bytes}: ${outcome.result.stderr}`);
    }
    sized(cues.readsMost + 1);
    const file = path.join(folder, 'cues.json');
    writeFileSync(path.join(folder, 'take.wav'), '');
    assert.throws(
      () => buildCommand(tool, { voice: 'take.wav', cues: 'cues.json' }, { baseDir: folder, installed: new Map([[kit.kit, installed]]) }),
      { message: `cues: voiceoverfit takes a file here only up to ${kit.facts.cues_mb} MB, and would refuse ${file}, which is larger. ${cues.description}` },
    );
    // The kit given that file itself refuses it by its size, before any work.
    const run = spawnSync(process.execPath, [installed.script, '--params', '-'], {
      cwd: folder, encoding: 'utf8', timeout: 60_000, input: `${JSON.stringify({ voice: path.join(folder, 'take.wav'), cues: file, 'dry-run': true })}\n`,
    });
    assert.equal(run.status, 2, run.stderr);
    assert.match(run.stderr, new RegExp(`cues\\.json is ${kit.facts.cues_mb * 1024 + 1} KB, more than the ${kit.facts.cues_mb * 1024} KB a cues file may hold;`));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

// A file a parameter's reads looks in is read in one pass over its bytes that builds none of it but the strings at its places
// (src/places.ts), as JSON.parse would read it: here against JSON.parse and the reading the parameter asks for, through lists as
// launch-film reads a film.json's clips, or each place as one value as voiceoverfit reads a cues file's video, on documents made
// from a fixed seed, with keys given twice, keys and strings with escapes, a key that is no own key of a list, a byte order mark,
// and documents broken by one character, which name nothing as JSON.parse refuses them.
test('a file a parameter\'s reads looks in is read as JSON.parse reads it, through lists or each place as one value, and a file that is no JSON names nothing', async () => {
  const { stringsAt } = await import('../dist/places.js');
  const through = (json, place) => {
    const flat = values => values.flatMap(value => (Array.isArray(value) ? value : [value]));
    let found = [json];
    for (const key of place.split('.')) found = flat(found).flatMap(value => (value !== null && typeof value === 'object' && Object.hasOwn(value, key) ? [value[key]] : []));
    return flat(found);
  };
  const asOne = (json, place) => {
    let found = json;
    for (const key of place.split('.')) {
      if (found === null || typeof found !== 'object' || Array.isArray(found) || !Object.hasOwn(found, key)) return [];
      found = found[key];
    }
    return [found];
  };
  const expected = (text, places, one, bom) => {
    let json;
    try {
      json = JSON.parse(bom ? text.replace(/^\uFEFF/, '') : text);
    } catch {
      return undefined;
    }
    return places.map(place => (one ? asOne : through)(json, place).filter(value => typeof value === 'string' && value !== ''));
  };
  // The generator steps in 32 bits, where a step in doubles past 2 ** 53 fell into a cycle that made 411 distinct documents of
  // the 20,000.
  let seed = 20261215;
  const random = () => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return seed / 4294967296;
  };
  const pick = list => list[Math.floor(random() * list.length)];
  const KEYS = ['video', 'file', 'source', 'videoFile', 'videoAt', 'clips', 'image', 'x', '__proto__', 'length', 'vid\\u0065o', 'fil\\u0065', 'vide\\u006F', 'video\\n'];
  const STRINGS = ['a', '', 'demo.mp4', 'x\\ny', '\\u00e9', 'é', '\\ud800', 'p q', '../c', '\\"', '\\\\'];
  // A document is an object or a list of at least one member, so few come up twice; one that is a lone value is held below.
  const value = depth => {
    const roll = depth === 0 ? 0.3 + random() * 0.7 : random();
    if (depth > 4 || roll < 0.3) return pick(['0', '-1.5e3', '2E+2', 'true', 'false', 'null', ...STRINGS.map(each => `"${each}"`)]);
    const count = (depth === 0 ? 1 : 0) + Math.floor(random() * 4);
    if (roll < 0.65) return `{${Array.from({ length: count }, () => `${pick(['', ' '])}"${pick(KEYS)}"${pick(['', '\n'])}:${value(depth + 1)}`).join(',')}}`;
    return `[${Array.from({ length: count }, () => value(depth + 1)).join(pick([',', ', ']))}]`;
  };
  const broken = text => {
    if (random() < 0.7) return text;
    const at = Math.floor(random() * (text.length + 1));
    return `${text.slice(0, at)}${pick([',', ']', '}', '"', ':', '\\', 'x', '\u0001', ' ', '\uFEFF', '0', '-', '.', 'e', 'é'])}${text.slice(at)}`;
  };
  const sets = [['video.file', 'source.videoFile', 'source.videoAt'], ['brand', 'clips.image', 'clips.images', 'music'], ['x.x.x', 'file', 'video'], ['__proto__.file', 'length', 'video.length']];
  let unread = 0;
  const made = new Set();
  for (let n = 0; n < 20000; n++) {
    const text = `${random() < 0.1 ? '\uFEFF' : ''}${broken(value(0))}`;
    made.add(text);
    const places = pick(sets);
    for (const one of [false, true]) {
      for (const bom of [false, true]) {
        const want = expected(text, places, one, bom);
        if (want === undefined) unread++;
        assert.deepEqual(stringsAt(Buffer.from(text), places, one, bom), want, JSON.stringify({ text, places, one, bom }));
      }
    }
  }
  // Both kinds came up: documents JSON.parse reads and documents it refuses, and nearly every document is made once.
  assert.ok(unread > 8000 && unread < 72000, `${unread} of 80000`);
  assert.ok(made.size > 18000, `${made.size} distinct documents`);
  // A document that is a lone value names nothing, and one that is broken is no JSON.
  for (const text of ['0', '"a"', 'null', ' true ', '[]', '{}']) assert.deepEqual(stringsAt(Buffer.from(text), ['video', 'file'], false), [[], []], text);
  for (const text of ['tru', '"a', '01', '{"a" 1}', '[1,]', '']) assert.equal(stringsAt(Buffer.from(text), ['video'], false), undefined, text);
  // An empty string at a place names nothing, read as one value and through lists.
  assert.deepEqual(stringsAt(Buffer.from('{"video":{"file":""},"source":{"videoAt":""}}'), ['video.file', 'source.videoFile', 'source.videoAt'], true), [[], [], []]);
  assert.deepEqual(stringsAt(Buffer.from('{"clips":[{"image":""}]}'), ['clips.image'], false), [[]]);
  // Through lists, a list found at a step is taken item by item and a list in it is not; as one value, a list names nothing.
  const clips = Buffer.from('{"clips": [{"image": "a.png"}, [{"image": "b.png"}], {"image": ["c.png", ["d.png"]]}], "clips": [{"image": "e.png"}]}');
  assert.deepEqual(stringsAt(clips, ['clips.image'], false), [['e.png']]);
  assert.deepEqual(stringsAt(Buffer.from('{"clips": [{"image": "a.png"}, [{"image": "b.png"}], {"image": ["c.png", ["d.png"]]}]}'), ['clips.image'], false), [['a.png', 'c.png']]);
  assert.deepEqual(stringsAt(Buffer.from('{"video": [{"file": "a.mp4"}], "source": {"videoAt": ["b.mp4"]}}'), ['video.file', 'source.videoAt'], true), [[], []]);
  // A byte order mark is taken off only where the kit takes it off, as voiceoverfit does with its cues; elsewhere it is no JSON.
  const marked = Buffer.from('\uFEFF{"video": {"file": "a.mp4"}, "video": {"fil\\u0065": "b.mp4"}}');
  assert.deepEqual(stringsAt(marked, ['video.file'], true, true), [['b.mp4']]);
  assert.equal(stringsAt(marked, ['video.file'], true), undefined);
  // A long string is found whole, read as JSON.parse reads it, with no escape or with them, and bytes that are no UTF-8 as U+FFFD.
  const found = raw => stringsAt(Buffer.concat([Buffer.from('{"video":{"file":"'), raw, Buffer.from('"}}')]), ['video.file'], true)[0];
  assert.deepEqual(found(Buffer.from('a'.repeat(100000))), ['a'.repeat(100000)]);
  assert.deepEqual(found(Buffer.from('\\u0041'.repeat(5000))), ['A'.repeat(5000)]);
  assert.deepEqual(found(Buffer.alloc(5000, 0xff)), ['\uFFFD'.repeat(5000)]);
});

// A cues file of 16 MB costs about what one of 1 MB did: read in one pass that builds none of it, with JSON.parse given no more
// than each string found, and as one value at each place, so a list of many thousand videos names none, where read through its
// lists it named each, every one looked at on the disk before the kit started.
test('a cues file of 16 MB of nested lists or of a list of many thousand videos is read with JSON.parse given only the strings found, and names no file from a list', () => {
  const kit = kits.find(entry => entry.kit === 'voiceoverfit');
  const tool = kit.tools.find(entry => entry.name === 'fit_voice');
  const baseDir = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kit-'));
  const { parse } = JSON;
  let longest = 0;
  JSON.parse = function (text, ...rest) {
    longest = Math.max(longest, String(text).length);
    return parse.call(this, text, ...rest);
  };
  try {
    writeFileSync(path.join(baseDir, 'take.wav'), '');
    const most = tool.params.cues.readsMost;
    const half = Math.floor(most / 2);
    const videos = Array.from({ length: 100000 }, (_, i) => `{"file":"v${i}.mp4"}`).join(',');
    const head = Buffer.from('{"kind":"demo","steps":[{"start":0}],"video":{"file":"');
    const long = Buffer.concat([head, Buffer.alloc(most - head.length - 3, 0xff), Buffer.from('"}}')]);
    for (const body of ['['.repeat(half) + ']'.repeat(half), `{"kind":"demo","steps":[{"start":0}],"video":[${videos}]}`, long]) {
      writeFileSync(path.join(baseDir, 'steps.json'), Buffer.isBuffer(body) ? body : `${body}${' '.repeat(most - body.length)}`);
      longest = 0;
      const built = buildCommand(tool, { voice: 'take.wav', cues: 'steps.json' }, { baseDir, installed: USED_KITS });
      assert.ok(longest < 1000, `JSON.parse was given ${longest} characters`);
      assert.deepEqual(built.reads.map(file => path.basename(file)), ['take.wav', 'steps.json', 'cues.json', 'clean.json']);
    }
  } finally {
    JSON.parse = parse;
    rmSync(baseDir, { recursive: true, force: true });
  }
});

// readsMost and readsOne go with reads; readsMost is a whole number of MiB from 1 to 16, and one above 1 MiB goes with readsOne, as
// a file that large read through its lists could name a million files, each looked at on the disk before the kit starts.
test('a kit file\'s readsMost and readsOne go with reads, readsMost a whole number of MiB from 1 to 16 and above 1 MiB only with readsOne', () => {
  const broken = (tool, param, change) => {
    const definition = structuredClone(kits.find(kit => kit.tools.some(entry => entry.name === tool)));
    change(definition.tools.find(entry => entry.name === tool).params[param]);
    return () => validateKitDefinition(definition);
  };
  const withReads = /readsMost, readsOne, readsName, readsNameTrimmed and readsBom say how the kit reads a file that names others, so they go with reads/;
  assert.throws(broken('fit_voice', 'video', param => { param.readsMost = 1048576; }), withReads);
  assert.throws(broken('fit_voice', 'video', param => { param.readsOne = true; }), withReads);
  for (const most of [0, 1048575, 1048577, 1.5 * 1048576, 17 * 1048576, '16777216', -1048576]) {
    assert.throws(broken('fit_voice', 'cues', param => { param.readsMost = most; }), /readsMost is the largest file the kit reads there, in bytes, a whole number of MiB from 1 to 16, like 16777216/, String(most));
  }
  for (const one of [undefined, false]) {
    assert.throws(broken('fit_voice', 'cues', param => { param.readsOne = one; }), /readsMost above 1 MiB goes with readsOne true/, String(one));
  }
  assert.throws(broken('fit_voice', 'cues', param => { param.readsOne = 'true'; }), /readsOne is true or false/);
  for (const [most, one] of [[1048576, undefined], [1048576, false], [2 * 1048576, true], [16 * 1048576, true]]) {
    broken('fit_voice', 'cues', param => {
      param.readsMost = most;
      param.readsOne = one;
    })();
  }
  broken('render_launch_film', 'film', param => { param.readsMost = 1048576; })();
  assert.throws(broken('render_launch_film', 'film', param => { param.readsMost = 2 * 1048576; }), /readsMost above 1 MiB goes with readsOne true/);
});

// voiceoverfit takes the video a steps.json names at video.file, trimmed, and the one an earlier fit's cues.json names at
// source.videoFile only by their base names, as files next to the file (lib/cues.js readCues), and a film's .mp4 only next to its
// .timeline.json, so makersmcp looks only at those (readsName, readsNameTrimmed and endOnly): a steps.json whose video.file leads
// up a folder names the demo.mp4 next to it, which the kit's dry run gives as the video it takes, and under confine starts though
// the path leads out of baseDir; a cues.json starts with a link to /dev/zero named cues.json.mp4 next to it, which the kit never
// reads, while a film.timeline.json with one named film.mp4 is refused, as the kit reads that film.
test('fit_voice looks only at the files voiceoverfit reads by a cues file: a named video by its base name next to it, and a film\'s .mp4 only next to its .timeline.json', { skip: process.platform === 'win32' && 'its links lead to /dev/zero' }, async () => {
  const { NOT_ON_DISK } = await import('../dist/args.js');
  const kit = kits.find(entry => entry.kit === 'voiceoverfit');
  const tool = kit.tools.find(entry => entry.name === 'fit_voice');
  const baseDir = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kit-'));
  const at = (...names) => path.join(baseDir, ...names);
  const build = (cues, options = {}) => buildCommand(tool, { voice: 'take.wav', cues }, { baseDir, installed: USED_KITS, ...options });
  // The two reports the kit reads beside the voice and beside the cues file (the test after this one), last in what a call reads.
  const reports = [at('cues.json'), at('clean.json')];
  try {
    writeFileSync(at('take.wav'), '');
    mkdirSync(at('demo'));
    writeFileSync(at('demo.mp4'), 'not the video');
    writeFileSync(at('demo', 'steps.json'), JSON.stringify({ kind: 'demo', steps: [{ start: 0, note: 'Open it.' }], video: { file: '../demo.mp4' } }));
    assert.deepEqual(build('demo/steps.json').reads, [at('take.wav'), at('demo', 'steps.json'), at('demo', 'demo.mp4'), ...reports, at('demo', 'cues.json'), at('demo', 'clean.json')]);
    if (hasFfmpeg) {
      // The kit's own dry run gives the video it takes: the demo.mp4 next to the steps.json.
      tinyVideo(baseDir);
      fs.copyFileSync(at('tiny.mp4'), at('demo', 'demo.mp4'));
      const outcome = await paramsDryRun(resolveKit(kit, kitPaths), tool, { cues: 'demo/steps.json' }, baseDir);
      assert.ok(outcome.ran, outcome.result.stderr);
      assert.equal(/^ {2}video +(.+)$/m.exec(outcome.result.stderr)?.[1], at('demo', 'demo.mp4'), outcome.result.stderr);
    }
    // Under confine a path that leads out of baseDir names the file of its base name next to the steps.json all the same.
    writeFileSync(at('steps.json'), JSON.stringify({ kind: 'demo', steps: [{ start: 0 }], video: { file: '../outside.mp4' } }));
    assert.deepEqual(build('steps.json', { confine: true }).reads, [at('take.wav'), at('steps.json'), at('outside.mp4'), ...reports]);
    // video.file is trimmed and source.videoFile is not; a base name that is . or .. names no file.
    const named = json => {
      writeFileSync(at('demo', 'cues.json'), JSON.stringify(json));
      const { reads } = build('demo/cues.json');
      assert.deepEqual(reads.slice(-3), [...reports, at('demo', 'clean.json')]);
      return reads.slice(2, -3);
    };
    assert.deepEqual(named({ video: { file: ' clips/demo.mp4 ' } }), [at('demo', 'demo.mp4')]);
    assert.deepEqual(named({ source: { videoFile: '../clips/v.mp4', videoAt: '../clips/v.mp4' } }), [at('demo', 'v.mp4'), at('clips', 'v.mp4')]);
    assert.deepEqual(named({ source: { videoFile: ' v.mp4' } }), [at('demo', ' v.mp4')]);
    for (const file of ['..', '.', 'a/..', '/']) assert.deepEqual(named({ video: { file }, source: { videoFile: file } }), [], file);
    assert.deepEqual(named({ video: { file: '  ' } }), []);
    // A cues.json has no film next to it: a link named cues.json.mp4 there is not looked at, as the kit never reads it.
    symlinkSync('/dev/zero', at('demo', 'cues.json.mp4'));
    assert.deepEqual(named([0, 4.5]), []);
    writeFileSync(at('demo', 'film.timeline.json'), JSON.stringify({ seconds: 6, clips: [{ start: 0, seconds: 3 }, { start: 3, seconds: 3 }] }));
    symlinkSync('/dev/zero', at('demo', 'film.mp4'));
    assert.throws(() => build('demo/film.timeline.json'), { message: `cues: ${at('demo', 'film.mp4')} ${NOT_ON_DISK}` });
  } finally {
    rmSync(baseDir, { recursive: true, force: true });
  }
});

// voiceoverfit reads two reports beside a voice it is given, a fit's cues.json and a clean's clean.json, to tell a track of its own
// (lib/voice-check.js sumsOf), and fit_voice reads them in a folder of line files too, beside its video and beside the video its cues
// name, each only as a regular file (lib/errors.js readRegular). So under confine one of them that is a link out of baseDir refuses
// the call before its job, named by its own path, as one the call gives, and nothing opens it, while one that leads inside, one that
// is there itself, none, and one the kit passes over start, and so does a link out where nothing confines makersmcp.
test('under confine a report voiceoverfit reads beside a voice or a video, or in a folder of line files, that is a link out of the folder refuses the call', { skip: process.platform === 'win32' && 'Windows makes links only with rights' }, () => {
  const kit = kits.find(entry => entry.kit === 'voiceoverfit');
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kit-')));
  const [baseDir, outside] = ['base', 'outside'].map(name => path.join(root, name));
  const at = (...names) => path.join(baseDir, ...names);
  const { openSync } = fs;
  const opened = [];
  try {
    for (const folder of [outside, ...['take', 'lines', 'film', 'demo', 'launch', 'earlier', 'clips'].map(name => at(name))]) mkdirSync(folder, { recursive: true });
    for (const file of ['take.wav', 'take/voice.wav', 'lines/01.wav', 'lines/02.wav', 'film/mix.mp4', 'demo/demo.mp4', 'launch/film.mp4', 'clips/v.mp4']) writeFileSync(at(file), 'x');
    writeFileSync(at('demo', 'steps.json'), JSON.stringify({ kind: 'demo', steps: [{ start: 0, note: 'Open it.' }], video: { file: 'demo.mp4' } }));
    writeFileSync(at('launch', 'film.timeline.json'), JSON.stringify({ seconds: 6, clips: [{ start: 0, seconds: 6 }] }));
    writeFileSync(at('earlier', 'fit.json'), JSON.stringify({ voiceoverfit: '0.2.6', kind: 'fit', cues: [0], source: { videoAt: '../clips/v.mp4' } }));
    fs.openSync = (file, ...rest) => {
      opened.push(String(file));
      return openSync(file, ...rest);
    };
    syncBuiltinESMExports();
    for (const report of ['cues.json', 'clean.json']) {
      writeFileSync(path.join(outside, report), '{}');
      for (const [name, input, param, folder] of [
        ['check_voice', { voice: 'take/voice.wav' }, 'voice', 'take'],
        ['clean_voice', { voice: 'take/voice.wav' }, 'voice', 'take'],
        ['fit_voice', { voice: 'take/voice.wav', cues: '0' }, 'voice', 'take'],
        ['fit_voice', { voice: 'lines', cues: '0,1' }, 'voice', 'lines'],
        ['fit_voice', { voice: 'take.wav', cues: '0', video: 'film/mix.mp4' }, 'video', 'film'],
        ['fit_voice', { voice: 'take.wav', cues: 'demo/steps.json' }, 'cues', 'demo'],
        ['fit_voice', { voice: 'take.wav', cues: 'launch/film.timeline.json' }, 'cues', 'launch'],
        ['fit_voice', { voice: 'take.wav', cues: 'earlier/fit.json' }, 'cues', 'clips'],
      ]) {
        const tool = kit.tools.find(entry => entry.name === name);
        const label = `${name} ${JSON.stringify(input)} ${report}`;
        const file = at(folder, report);
        const build = (confine = true) => buildCommand(tool, input, { baseDir, installed: USED_KITS, confine });
        assert.ok(build().reads.includes(file), `${label}: there or not, it is one of the files the job reads`);
        symlinkSync(path.join(outside, report), file);
        opened.length = 0;
        assert.throws(() => build(), { message: `${param}: ${file} is outside ${baseDir}, the only folder this server reads from` }, label);
        assert.deepEqual(opened.filter(each => each === file || each.startsWith(outside)), [], label);
        assert.ok(build(false).reads.includes(file), label);
        rmSync(file);
        // One that leads inside, and one that is there itself.
        writeFileSync(at('own.json'), '{}');
        symlinkSync(at('own.json'), file);
        assert.ok(build().reads.includes(file), label);
        rmSync(file);
        writeFileSync(file, '{}');
        assert.ok(build().reads.includes(file), label);
        rmSync(file);
      }
      // One that is no regular file, which the kit passes over beside a voice, is neither refused nor opened.
      if (spawnSync('mkfifo', [at('take', report)]).status === 0) {
        opened.length = 0;
        for (const name of ['check_voice', 'clean_voice']) assert.ok(buildCommand(kit.tools.find(entry => entry.name === name), { voice: 'take/voice.wav' }, { baseDir, installed: USED_KITS, confine: true }).stdin, `${name} ${report}`);
        assert.ok(!opened.includes(at('take', report)), report);
        rmSync(at('take', report));
      }
    }
  } finally {
    fs.openSync = openSync;
    syncBuiltinESMExports();
    rmSync(root, { recursive: true, force: true });
  }
});

// A fit keeps musicfit's files in a folder named music, and voiceoverfit tells such a file by the fit's cues.json, one folder up
// (lib/voice-check.js fitAbove), for each file it takes from a folder of that name. So a link out there refuses the call under
// confine as one beside the file does, while next to a folder of any other name the kit reads no such file and makersmcp looks at
// none. A file right in a confined folder that is itself named music has it outside, where the kit would look, so it is refused.
test('under confine the cues.json voiceoverfit reads one folder above a folder named music, and above no other, is held to the folder too', { skip: process.platform === 'win32' && 'Windows makes links only with rights' }, () => {
  const kit = kits.find(entry => entry.kit === 'voiceoverfit');
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kit-')));
  const [baseDir, outside] = ['base', 'outside'].map(name => path.join(root, name));
  const at = (...names) => path.join(baseDir, ...names);
  const build = (name, input, options = {}) => buildCommand(kit.tools.find(entry => entry.name === name), input, { baseDir, installed: USED_KITS, confine: true, ...options });
  try {
    mkdirSync(outside);
    writeFileSync(path.join(outside, 'cues.json'), '{}');
    for (const folder of ['music', 'song']) {
      for (const [file, body = 'x'] of [
        ['fit/mix.wav'], ['lines/01.wav'], ['film/mix.mp4'], ['clips/v.mp4'], ['demo/demo.mp4'],
        ['demo/steps.json', JSON.stringify({ kind: 'demo', steps: [{ start: 0, note: 'Open it.' }], video: { file: 'demo.mp4' } })],
      ]) {
        const [dir, name] = file.split('/');
        mkdirSync(at(dir, folder), { recursive: true });
        writeFileSync(at(dir, folder, name), body);
      }
      mkdirSync(at('earlier'), { recursive: true });
      writeFileSync(at('earlier', `${folder}.json`), JSON.stringify({ voiceoverfit: '0.2.6', kind: 'fit', cues: [0], source: { videoAt: `../clips/${folder}/v.mp4` } }));
      writeFileSync(at('take.wav'), 'x');
      for (const [name, input, param, dir] of [
        ['check_voice', { voice: `fit/${folder}/mix.wav` }, 'voice', 'fit'],
        ['clean_voice', { voice: `fit/${folder}/mix.wav` }, 'voice', 'fit'],
        ['fit_voice', { voice: `fit/${folder}/mix.wav`, cues: '0' }, 'voice', 'fit'],
        ['fit_voice', { voice: `lines/${folder}`, cues: '0' }, 'voice', 'lines'],
        ['fit_voice', { voice: 'take.wav', cues: '0', video: `film/${folder}/mix.mp4` }, 'video', 'film'],
        ['fit_voice', { voice: 'take.wav', cues: `demo/${folder}/steps.json` }, 'cues', 'demo'],
        ['fit_voice', { voice: 'take.wav', cues: `earlier/${folder}.json` }, 'cues', 'clips'],
      ]) {
        const label = `${name} ${JSON.stringify(input)}`;
        const file = at(dir, 'cues.json');
        const read = folder === 'music';
        // There or not it is one of the files the job reads, which the running jobs are held against, where the kit reads it.
        assert.equal(build(name, input).reads.includes(file), read, label);
        symlinkSync(path.join(outside, 'cues.json'), file);
        if (read) assert.throws(() => build(name, input), { message: `${param}: ${file} is outside ${baseDir}, the only folder this server reads from` }, label);
        else assert.ok(!build(name, input).reads.includes(file), label);
        assert.equal(build(name, input, { confine: false }).reads.includes(file), read, label);
        rmSync(file);
        // One that is there itself, and one the kit passes over.
        for (const make of [() => writeFileSync(file, '{}'), () => mkdirSync(file)]) {
          make();
          assert.equal(build(name, input).reads.includes(file), read, label);
          rmSync(file, { recursive: true });
        }
      }
      const own = { voice: 'mix.wav' };
      if (folder === 'music') assert.throws(() => build('check_voice', own, { baseDir: at('fit', folder) }), { message: `voice: ${at('fit', 'cues.json')} is outside ${at('fit', folder)}, the only folder this server reads from` });
      else assert.ok(build('check_voice', own, { baseDir: at('fit', folder) }).stdin);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// A file that starts with a UTF-8 byte order mark names files only for a kit that takes the mark off (readsBom): a steps.json with one
// names its demo.mp4 to fit_voice, and a film.json with one its pictures to render_launch_film, as both kits read them after the mark,
// launch-film since 0.4.2, so a link to /dev/zero it names as a picture refuses the call. A tool whose kit takes no mark off reads
// such a file as no JSON, and it names nothing there, where makersmcp took the mark off every such file.
test('a file that starts with a byte order mark names files where the kit takes the mark off, as voiceoverfit does with its cues and launch-film with a film.json, and nowhere else', { skip: process.platform === 'win32' && 'its link leads to /dev/zero' }, () => {
  const tool = name => kits.flatMap(kit => kit.tools).find(entry => entry.name === name);
  const baseDir = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kit-'));
  const at = (...names) => path.join(baseDir, ...names);
  try {
    writeFileSync(at('take.wav'), '');
    writeFileSync(at('steps.json'), `\uFEFF${JSON.stringify({ kind: 'demo', steps: [{ start: 0 }], video: { file: 'demo.mp4' } })}`);
    assert.deepEqual(buildCommand(tool('fit_voice'), { voice: 'take.wav', cues: 'steps.json' }, { baseDir, installed: USED_KITS }).reads, [at('take.wav'), at('steps.json'), at('demo.mp4'), at('cues.json'), at('clean.json')]);
    symlinkSync('/dev/zero', at('pic.png'));
    const film = JSON.stringify({ look: 'launch', clips: [{ kind: 'page', image: 'pic.png' }] });
    const render = tool('render_launch_film');
    for (const mark of ['\uFEFF', '']) {
      writeFileSync(at('film.json'), `${mark}${film}`);
      assert.throws(() => buildCommand(render, { film: 'film.json' }, { baseDir, installed: USED_KITS }), { message: /^film: .*pic\.png is a device, a fifo or a socket/ });
    }
    const without = structuredClone(render);
    delete without.params.film.readsBom;
    writeFileSync(at('film.json'), `\uFEFF${film}`);
    assert.deepEqual(buildCommand(without, { film: 'film.json' }, { baseDir, installed: USED_KITS }).reads, [at('film.json')]);
  } finally {
    rmSync(baseDir, { recursive: true, force: true });
  }
});

// A path a file names that takes more than 4096 bytes as the kit opens it names nothing, as no system opens a path that long (src/args.ts,
// MOST_PATH_BYTES): counted from the file's folder, with its .. read and a byte that is no UTF-8 as the three of U+FFFD, so a long
// name whose base name, or whose path once its .. are read, is short still names that file, as the kit reads it.
test('a path a cues file names that takes more than 4096 bytes as the kit opens it names nothing, and a long name that leads to a shorter one names it', () => {
  const kit = kits.find(entry => entry.kit === 'voiceoverfit');
  const tool = kit.tools.find(entry => entry.name === 'fit_voice');
  const baseDir = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kit-'));
  const at = (...names) => path.join(baseDir, ...names);
  try {
    writeFileSync(at('take.wav'), '');
    const named = json => {
      writeFileSync(at('cues.json'), typeof json === 'string' || Buffer.isBuffer(json) ? json : JSON.stringify(json));
      const { reads } = buildCommand(tool, { voice: 'take.wav', cues: 'cues.json' }, { baseDir, installed: USED_KITS });
      // Last the report of a clean beside the voice, as the kit reads that too; a fit's there is the cues file itself.
      assert.equal(reads.at(-1), at('clean.json'));
      return reads.slice(2, -1);
    };
    // Up to 4096 bytes from the folder's path on, a name names its file, and one byte more names none.
    const room = 4096 - Buffer.byteLength(`${baseDir}${path.sep}`);
    assert.ok(room > 100, `${baseDir} leaves no room for a name`);
    assert.deepEqual(named({ video: { file: 'a'.repeat(room) } }), [at('a'.repeat(room))]);
    assert.deepEqual(named({ video: { file: 'a'.repeat(room + 1) } }), []);
    assert.deepEqual(named({ source: { videoFile: 'b'.repeat(room + 1), videoAt: 'c'.repeat(room + 1) } }), []);
    // A byte that is no UTF-8 counts as the three bytes of U+FFFD the path holds in its place.
    const bad = count => Buffer.concat([Buffer.from('{"video":{"file":"'), Buffer.alloc(count, 0xff), Buffer.from('"}}')]);
    assert.deepEqual(named(bad(Math.floor(room / 3))), [at('\uFFFD'.repeat(Math.floor(room / 3)))]);
    assert.deepEqual(named(bad(Math.floor(room / 3) + 1)), []);
    // A long name that leads to a short path names it: by its base name, and with its .. read.
    assert.deepEqual(named({ video: { file: `${'x'.repeat(10000)}/demo.mp4` } }), [at('demo.mp4')]);
    assert.deepEqual(named({ source: { videoAt: `${'a/'.repeat(3000)}${'../'.repeat(3000)}v.mp4` } }), [at('v.mp4')]);
  } finally {
    rmSync(baseDir, { recursive: true, force: true });
  }
});

// readsName and readsNameTrimmed go with reads: readsName lists places of reads, each once, and readsNameTrimmed places of readsName.
test('a kit file\'s readsName lists places of reads and readsNameTrimmed places of readsName, each once', () => {
  const broken = change => {
    const definition = structuredClone(kits.find(kit => kit.kit === 'voiceoverfit'));
    change(definition.tools.find(entry => entry.name === 'fit_voice').params);
    return () => validateKitDefinition(definition);
  };
  const withReads = /readsMost, readsOne, readsName, readsNameTrimmed and readsBom say how the kit reads a file that names others, so they go with reads/;
  assert.throws(broken(params => { params.video.readsName = ['file']; }), withReads);
  assert.throws(broken(params => { params.video.readsBom = true; }), withReads);
  for (const bom of ['true', 1, null]) assert.throws(broken(params => { params.cues.readsBom = bom; }), /readsBom is true or false/, String(bom));
  broken(params => { params.cues.readsBom = false; })();
  assert.throws(broken(params => { params.video.readsNameTrimmed = ['file']; }), withReads);
  for (const list of [[], 'video.file', ['video.file', 'video.file'], ['video'], ['clips.image'], [3]]) {
    assert.throws(broken(params => { params.cues.readsName = list; }), /readsName lists places of reads, each once, whose value the kit takes only by its base name next to the file/, JSON.stringify(list));
  }
  for (const list of [[], 'video.file', ['video.file', 'video.file'], ['source.videoAt']]) {
    assert.throws(broken(params => { params.cues.readsNameTrimmed = list; }), /readsNameTrimmed lists places of readsName, each once, whose value the kit trims first/, JSON.stringify(list));
  }
  assert.throws(broken(params => { delete params.cues.readsName; }), /readsNameTrimmed lists places of readsName/);
  broken(params => { delete params.cues.readsNameTrimmed; })();
  broken(params => {
    params.cues.readsName = ['source.videoAt'];
    delete params.cues.readsNameTrimmed;
  })();
});

// Each file a film.json names is looked for among those met before in a set, so a film.json that names many thousands costs time that
// grows with their count, where a look through the list for each cost its square.
test('a film.json that names 10,000 files is read with no look through the list of files for each', () => {
  const tool = kits.find(kit => kit.kit === 'launch-film').tools.find(entry => entry.name === 'render_launch_film');
  const baseDir = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kit-'));
  try {
    const clips = Array.from({ length: 10000 }, (_, i) => ({ image: `pics/${i}.png` }));
    writeFileSync(path.join(baseDir, 'film.json'), JSON.stringify({ clips: [...clips, { image: 'pics/0.png' }] }));
    const includes = Array.prototype.includes;
    let calls = 0;
    Array.prototype.includes = function (...rest) {
      calls += 1;
      return includes.apply(this, rest);
    };
    let built;
    try {
      built = buildCommand(tool, { film: 'film.json' }, { baseDir, installed: USED_KITS });
    } finally {
      Array.prototype.includes = includes;
    }
    assert.equal(built.reads.length, 10001);
    assert.equal(new Set(built.reads).size, 10001);
    assert.ok(calls < 100, `${calls} calls of includes`);
  } finally {
    rmSync(baseDir, { recursive: true, force: true });
  }
});

// The walks through brand/ carry each folder's path down from the one above it: a chain of 50 folders with 500 at its bottom costs
// buildCommand a few calls of path.join, from a website, with brand given and for an App Store page. A folder more than 64 levels below
// brand/, or below a link in it that the copy of the brand given goes through, refuses the call, as the system reads each path from its
// root and a deeper tree costs its folders times its depth. A chain of 64 is looked through: the call starts from a website and with
// brand given, and for an App Store page is refused for the chain, which its brand.json does not list.
test('brand/ is looked through with no path joined again for each folder, and folders more than 64 levels below it refuse the call', () => {
  const tool = kits.find(kit => kit.kit === 'launch-film').tools.find(entry => entry.name === 'make_launch_film');
  const root = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kit-'));
  // A folder with a brand.json and a chain of `depth` folders named c, with `wide` folders at its bottom.
  const tree = (top, depth, wide) => {
    mkdirSync(top, { recursive: true });
    writeFileSync(path.join(top, 'brand.json'), JSON.stringify({ version: 1 }));
    const bottom = path.join(top, ...Array(depth).fill('c'));
    mkdirSync(bottom, { recursive: true });
    for (let i = 0; i < wide; i += 1) mkdirSync(path.join(bottom, `f${i}`));
  };
  const inputs = {
    site: { url: 'https://example.com', out_dir: 'out' },
    brand: { url: 'https://example.com', brand: 'kit', out_dir: 'out' },
    store: { url: 'https://apps.apple.com/app/id12345', out_dir: 'out' },
  };
  const run = (baseDir, input) => {
    try {
      return buildCommand(tool, input, { baseDir, installed: USED_KITS });
    } catch (error) {
      return error;
    }
  };
  try {
    const broom = path.join(root, 'broom');
    tree(path.join(broom, 'out', 'brand'), 50, 500);
    tree(path.join(broom, 'kit'), 50, 500);
    const join = path.join;
    for (const [which, input] of Object.entries(inputs)) {
      let joins = 0;
      path.join = (...parts) => {
        joins += 1;
        return join(...parts);
      };
      let outcome;
      try {
        outcome = run(broom, input);
      } finally {
        path.join = join;
      }
      assert.ok(joins <= 20, `${which}: ${joins} calls of path.join`);
      // For an App Store page the kit would delete the chain, which its brand.json does not list.
      if (which === 'store') assert.match(outcome.message, /brand holds c\/, which its brand\.json does not list\./, which);
      else assert.ok(outcome.args, `${which}: ${outcome.message}`);
    }
    const why = (base, how) => `make_launch_film ${how}, and ${path.join(base, 'out', 'brand')} holds folders more than 64 levels below it, too deep to look through. Give another out_dir, or move those files first.`;
    const hows = base => ({
      site: `makes the brand folder in ${path.join(base, 'out')} again, which replaces a kit's own files there and any file named like one in any letter case`,
      brand: `replaces the brand folder in ${path.join(base, 'out')} with a copy of ${path.join(base, 'kit')}, deleting what is there`,
      store: `replaces the brand folder in ${path.join(base, 'out')} with its own for an App Store page, deleting what is there`,
    });
    for (const depth of [64, 65]) {
      const base = path.join(root, `chain${depth}`);
      tree(path.join(base, 'out', 'brand'), depth, 0);
      tree(path.join(base, 'kit'), depth, 0);
      for (const [which, input] of Object.entries(inputs)) {
        const outcome = run(base, input);
        if (depth === 65) assert.equal(outcome.message, why(base, hows(base)[which]), `${which} at ${depth}`);
        else if (which === 'store') assert.match(outcome.message, /brand holds c\/, which its brand\.json does not list\./, `${which} at ${depth}`);
        else assert.ok(outcome.args, `${which} at ${depth}: ${outcome.message}`);
      }
      // brand/c as a link to the chain in the folder given as brand, which the copy goes through.
      if (process.platform === 'win32') continue;
      const linked = path.join(root, `link${depth}`);
      tree(path.join(linked, 'kit'), depth, 0);
      mkdirSync(path.join(linked, 'out', 'brand'), { recursive: true });
      writeFileSync(path.join(linked, 'out', 'brand', 'brand.json'), JSON.stringify({ version: 1 }));
      symlinkSync(path.join(linked, 'kit', 'c'), path.join(linked, 'out', 'brand', 'c'));
      const outcome = run(linked, inputs.brand);
      if (depth === 65) assert.equal(outcome.message, why(linked, hows(linked).brand), `a link at ${depth}`);
      else assert.ok(outcome.args, `a link at ${depth}: ${outcome.message}`);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// notOwn finds the folders of a kit's own files once for the whole walk: 500 folders beside a brand.json that lists 2,000 logos cost
// buildCommand fewer than 10,000 calls of startsWith, for an App Store page and with brand given.
test('brand/ with 500 folders and a brand.json that lists 2,000 logos is looked through with no look through those names for each folder', () => {
  const tool = kits.find(kit => kit.kit === 'launch-film').tools.find(entry => entry.name === 'make_launch_film');
  const baseDir = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kit-'));
  try {
    const marker = JSON.stringify({ version: 1, logos: Array.from({ length: 2000 }, (_, i) => ({ file: `logo-${i}.png` })) });
    for (const top of [path.join(baseDir, 'out', 'brand'), path.join(baseDir, 'kit')]) {
      mkdirSync(top, { recursive: true });
      writeFileSync(path.join(top, 'brand.json'), marker);
      for (let i = 0; i < 500; i += 1) mkdirSync(path.join(top, `d${i}`));
    }
    const startsWith = String.prototype.startsWith;
    for (const input of [{ url: 'https://apps.apple.com/app/id12345', out_dir: 'out' }, { url: 'https://example.com', brand: 'kit', out_dir: 'out' }]) {
      let calls = 0;
      String.prototype.startsWith = function (...rest) {
        calls += 1;
        return startsWith.apply(this, rest);
      };
      let outcome;
      try {
        outcome = buildCommand(tool, input, { baseDir, installed: USED_KITS });
      } catch (error) {
        outcome = error;
      } finally {
        String.prototype.startsWith = startsWith;
      }
      assert.ok(calls < 10000, `${input.url}: ${calls} calls of startsWith`);
      if (input.brand) assert.ok(outcome.args, outcome.message);
      else assert.match(outcome.message, /brand holds d0\/, d1\/, d10\/ and 497 more, which its brand\.json does not list\./);
    }
  } finally {
    rmSync(baseDir, { recursive: true, force: true });
  }
});

// With brand given, a link in brand/ that the copy keeps is looked through as the folder it leads to, and each folder only once, by
// what the disk says it is: chains of 14 folders where each holds two links to the next, in brand/ and in the folder given, would
// double the walk at every level, and refuse the call at the first folder met again, with a few folders read. A chain of 14 single
// links starts, with each folder read once.
test('links in brand/ that lead to the next folder in pairs refuse the call at the first folder met again, and a chain of single links starts', { skip: process.platform === 'win32' && 'links need rights on Windows' }, () => {
  const tool = kits.find(kit => kit.kit === 'launch-film').tools.find(entry => entry.name === 'make_launch_film');
  const root = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kit-'));
  const { readdirSync: readdir } = fs;
  const read = [];
  fs.readdirSync = (folder, ...rest) => {
    read.push(String(folder));
    return readdir(folder, ...rest);
  };
  syncBuiltinESMExports();
  try {
    for (const links of [['l1', 'l2'], ['l1']]) {
      const baseDir = path.join(root, `by${links.length}`);
      for (const [side, top] of [['D', path.join(baseDir, 'film', 'brand')], ['E', path.join(baseDir, 'kit')]]) {
        for (let i = 1; i <= 14; i += 1) mkdirSync(path.join(baseDir, `${side}${i}`), { recursive: true });
        for (let i = 1; i < 14; i += 1) for (const link of links) symlinkSync(path.join(baseDir, `${side}${i + 1}`), path.join(baseDir, `${side}${i}`, link));
        mkdirSync(top, { recursive: true });
        writeFileSync(path.join(top, 'brand.json'), JSON.stringify({ version: 1 }));
        for (const link of links) symlinkSync(path.join(baseDir, `${side}1`), path.join(top, link));
      }
      read.length = 0;
      let outcome;
      try {
        outcome = buildCommand(tool, { url: 'https://acme.com', brand: 'kit', out_dir: 'film' }, { baseDir, installed: USED_KITS });
      } catch (error) {
        outcome = error;
      }
      assert.ok(read.length <= 40, `${links.length} links a folder: ${read.length} folders read`);
      if (links.length === 2) {
        const met = [...Array(13).fill('l1'), 'l2'].join('/');
        assert.equal(outcome.message, `make_launch_film replaces the brand folder in ${path.join(baseDir, 'film')} with a copy of ${path.join(baseDir, 'kit')}, deleting what is there, and ${path.join(baseDir, 'film', 'brand')} holds ${met}, a link to a folder makersmcp has already looked through by another path, and it looks through each folder only once. Give another out_dir, or move those files first.`);
      } else {
        assert.ok(outcome.args, outcome.message);
      }
    }
  } finally {
    fs.readdirSync = readdir;
    syncBuiltinESMExports();
    rmSync(root, { recursive: true, force: true });
  }
});

// 100 links in brand/ to one folder of 100 files, and the same in the folder given, would have each file read and compared again for
// each link: the call is refused at the second link, with a few files opened, while one link alone starts. A link to a folder brand/
// holds as a folder too is refused the same way whichever of the two comes first by name, the folder told as one.
test('a folder that links in brand/ lead to by more than one path is read once, and refuses the call whichever path comes first', { skip: process.platform === 'win32' && 'links need rights on Windows' }, () => {
  const tool = kits.find(kit => kit.kit === 'launch-film').tools.find(entry => entry.name === 'make_launch_film');
  const root = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kit-'));
  const { openSync: open } = fs;
  let opens = 0;
  fs.openSync = (...rest) => {
    opens += 1;
    return open(...rest);
  };
  syncBuiltinESMExports();
  const run = baseDir => {
    opens = 0;
    try {
      return buildCommand(tool, { url: 'https://acme.com', brand: 'kit', out_dir: 'film' }, { baseDir, installed: USED_KITS });
    } catch (error) {
      return error;
    }
  };
  const why = (baseDir, what) => `make_launch_film replaces the brand folder in ${path.join(baseDir, 'film')} with a copy of ${path.join(baseDir, 'kit')}, deleting what is there, and ${path.join(baseDir, 'film', 'brand')} holds ${what} makersmcp has already looked through by another path, and it looks through each folder only once. Give another out_dir, or move those files first.`;
  try {
    for (const count of [1, 100]) {
      const baseDir = path.join(root, `links${count}`);
      for (const [side, top] of [['D', path.join(baseDir, 'film', 'brand')], ['E', path.join(baseDir, 'kit')]]) {
        mkdirSync(path.join(baseDir, side), { recursive: true });
        for (let i = 0; i < 100; i += 1) writeFileSync(path.join(baseDir, side, `f${i}.txt`), `file ${i}\n`);
        mkdirSync(top, { recursive: true });
        writeFileSync(path.join(top, 'brand.json'), JSON.stringify({ version: 1 }));
        for (let i = 0; i < count; i += 1) symlinkSync(path.join(baseDir, side), path.join(top, `l${String(i).padStart(2, '0')}`));
      }
      const outcome = run(baseDir);
      assert.ok(opens <= 300, `${count} links: ${opens} files opened`);
      if (count === 1) assert.ok(outcome.args, outcome.message);
      else assert.equal(outcome.message, why(baseDir, 'l01, a link to a folder'));
    }
    // brand/assets, and a link to it named to come before it or after it, the same in the folder given.
    for (const [link, what] of [['alias', 'assets/, a folder'], ['zalias', 'zalias, a link to a folder']]) {
      const baseDir = path.join(root, link);
      for (const top of [path.join(baseDir, 'film', 'brand'), path.join(baseDir, 'kit')]) {
        mkdirSync(path.join(top, 'assets'), { recursive: true });
        writeFileSync(path.join(top, 'brand.json'), JSON.stringify({ version: 1 }));
        writeFileSync(path.join(top, 'assets', 'logo.svg'), '<svg/>');
        symlinkSync(path.join(top, 'assets'), path.join(top, link));
      }
      assert.equal(run(baseDir).message, why(baseDir, what), link);
    }
  } finally {
    fs.openSync = open;
    syncBuiltinESMExports();
    rmSync(root, { recursive: true, force: true });
  }
});

// Each folder of the folder given is read once for a call, by what the disk says it is: 200 empty folders in brand/ whose names in
// the folder given are links to one folder of 2,000 files start with that folder's names read once, not 400,000 names for the 200.
// The names are read again for the next call, so a file of brand/ that folder gets since then comes back.
test('a folder of the folder given that links lead many folders of brand/ to is read once a call', { skip: process.platform === 'win32' && 'links need rights on Windows' }, () => {
  const tool = kits.find(kit => kit.kit === 'launch-film').tools.find(entry => entry.name === 'make_launch_film');
  const baseDir = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kit-'));
  const brand = path.join(baseDir, 'film', 'brand');
  const kit = path.join(baseDir, 'kit');
  const { readdirSync: readdir } = fs;
  let names = 0;
  fs.readdirSync = (...rest) => {
    const found = readdir(...rest);
    names += found.length;
    return found;
  };
  syncBuiltinESMExports();
  const call = () => {
    names = 0;
    try {
      return buildCommand(tool, { url: 'https://acme.com', brand: 'kit', out_dir: 'film' }, { baseDir, installed: USED_KITS });
    } catch (error) {
      return error;
    }
  };
  try {
    mkdirSync(path.join(kit, 'X'), { recursive: true });
    mkdirSync(brand, { recursive: true });
    for (const top of [brand, kit]) writeFileSync(path.join(top, 'brand.json'), JSON.stringify({ version: 1 }));
    for (let i = 0; i < 2000; i += 1) writeFileSync(path.join(kit, 'X', `f${i}`), '');
    for (let i = 0; i < 200; i += 1) {
      mkdirSync(path.join(brand, `a${i}`));
      symlinkSync(path.join(kit, 'X'), path.join(kit, `a${i}`));
    }
    const started = call();
    assert.ok(started.args, started.message);
    assert.ok(names < 5000, `${names} names read`);
    writeFileSync(path.join(brand, 'a7', 'notes.md'), 'mine\n');
    assert.equal(call().message, `make_launch_film replaces the brand folder in ${path.join(baseDir, 'film')} with a copy of ${kit}, deleting what is there, and ${brand} holds a7/notes.md, which its brand.json does not list and the copy would not bring back. Give another out_dir, or move those files first.`);
    writeFileSync(path.join(kit, 'X', 'notes.md'), 'mine\n');
    const again = call();
    assert.ok(again.args, again.message);
    assert.ok(names < 5000, `${names} names read`);
  } finally {
    fs.readdirSync = readdir;
    syncBuiltinESMExports();
    rmSync(baseDir, { recursive: true, force: true });
  }
});

// Two links in brand/ to one folder outside it: a link the folder given holds too, under the same name and to the same path, comes
// back without being looked through, so two such links start, and so do one such link and one looked through; two links looked
// through, where the folder given holds plain folders by their names, refuse the call at the second, as docs/kits.md says.
test('two links in brand/ to one folder refuse the call only when makersmcp looks through both', { skip: process.platform === 'win32' && 'links need rights on Windows' }, () => {
  const tool = kits.find(kit => kit.kit === 'launch-film').tools.find(entry => entry.name === 'make_launch_film');
  const root = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kit-'));
  try {
    for (const [shape, linked] of [['same', ['a', 'b']], ['mixed', ['a']], ['walked', []]]) {
      const baseDir = path.join(root, shape);
      const shared = path.join(baseDir, 'shared');
      mkdirSync(shared, { recursive: true });
      writeFileSync(path.join(shared, 'logo.svg'), '<svg/>');
      const brand = path.join(baseDir, 'film', 'brand');
      const kit = path.join(baseDir, 'kit');
      for (const top of [brand, kit]) {
        mkdirSync(top, { recursive: true });
        writeFileSync(path.join(top, 'brand.json'), JSON.stringify({ version: 1 }));
      }
      for (const name of ['a', 'b']) {
        symlinkSync(shared, path.join(brand, name));
        if (linked.includes(name)) {
          symlinkSync(shared, path.join(kit, name));
        } else {
          mkdirSync(path.join(kit, name));
          writeFileSync(path.join(kit, name, 'logo.svg'), '<svg/>');
        }
      }
      const call = () => buildCommand(tool, { url: 'https://acme.com', brand: 'kit', out_dir: 'film' }, { baseDir, installed: USED_KITS });
      if (shape === 'walked') {
        assert.throws(call, { message: `make_launch_film replaces the brand folder in ${path.join(baseDir, 'film')} with a copy of ${kit}, deleting what is there, and ${brand} holds b, a link to a folder makersmcp has already looked through by another path, and it looks through each folder only once. Give another out_dir, or move those files first.` });
      } else {
        assert.ok(call().args, shape);
      }
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// The folders looked through behind a link count toward the 10,000 a folder the kit deletes may hold: a link in brand/ to a folder of
// 9,998 folders, the same in the folder given, starts, and one more folder on each side refuses the call as too many to look through.
test('the folders behind a link in brand/ count toward the 10,000 folders it may hold', { skip: process.platform === 'win32' && 'links need rights on Windows' }, () => {
  const tool = kits.find(kit => kit.kit === 'launch-film').tools.find(entry => entry.name === 'make_launch_film');
  const baseDir = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kit-'));
  try {
    for (const [side, top] of [['X', path.join(baseDir, 'film', 'brand')], ['Y', path.join(baseDir, 'kit')]]) {
      for (let i = 0; i < 9998; i += 1) mkdirSync(path.join(baseDir, side, `f${i}`), { recursive: true });
      mkdirSync(top, { recursive: true });
      writeFileSync(path.join(top, 'brand.json'), JSON.stringify({ version: 1 }));
      symlinkSync(path.join(baseDir, side), path.join(top, 'many'));
    }
    const call = () => buildCommand(tool, { url: 'https://acme.com', brand: 'kit', out_dir: 'film' }, { baseDir, installed: USED_KITS });
    assert.ok(call().args);
    for (const side of ['X', 'Y']) mkdirSync(path.join(baseDir, side, 'f9998'));
    assert.throws(call, { message: `make_launch_film replaces the brand folder in ${path.join(baseDir, 'film')} with a copy of ${path.join(baseDir, 'kit')}, deleting what is there, and ${path.join(baseDir, 'film', 'brand')} holds 10000 folders or more, too many to look through. Give another out_dir, or move those files first.` });
  } finally {
    rmSync(baseDir, { recursive: true, force: true });
  }
});

test('check_video on a file that is not a video is an error, not a failed check, and shows no old report', async () => {
  await withLaunchFilm(async (client, outDir) => {
    writeFileSync(path.join(outDir, 'notes.txt'), 'not a video');
    mkdirSync(path.join(outDir, 'check'));
    writeFileSync(path.join(outDir, 'check', 'CHECK.md'), '# film.mp4: PASS\n\nAn earlier run.\n');
    const result = await ended(client, { name: 'check_video', arguments: { film: 'notes.txt' } });
    assert.equal(result.isError, true);
    assert.equal(resultFacts(result).status, 'failed');
    assert.equal(resultFacts(result).passed, undefined);
    assert.match(text(result), /could not be read as a video/);
    assert.match(text(result), /The check could not run: the kit wrote no CHECK\.md\./);
    assert.doesNotMatch(text(result), /An earlier run/);
  });
});

// A file that calls itself a video or a track can hold only the names of other files, which ffmpeg then opens wherever they are: up to
// 0.2.9 check_video, render_launch_film, caption_video and make_subtitles read them so, and saved pictures, sound and subtitles of
// them. The ones here are an ffconcat list called .mp4 that names an HLS playlist, which names a file of the user's in another folder,
// as ffmpeg 8 reads no playlist whose own name does not end in .m3u8. Every kit tells what a file is by its own first bytes now and
// refuses the list before ffmpeg is given it, in words that ask for the recording, which each topic says what to do with, and
// nothing is saved.
const READS_MEDIA = [
  ['check_video', 'film', {}, 'is an ffconcat list, whose files ffmpeg would open wherever they are: give the film itself'],
  ['render_launch_film', 'film', {}, '"music" "list.mp4" is an ffconcat list, whose files ffmpeg would open wherever they are: give the track itself'],
  ['caption_video', 'video', { words: 'words.srt' }, 'and easycaptionkit reads video files: give it the video itself'],
  ['make_subtitles', 'video', { words: 'words.srt' }, 'and easycaptionkit reads video files: give it the video itself'],
  ['reframe_video', 'video', { for: ['square'] }, 'and reframekit reads video files: give it the video itself'],
  ['plan_reframe', 'video', { for: ['square'] }, 'and reframekit reads video files: give it the video itself'],
  ['make_gif', 'video', {}, 'and reframekit reads video files: give it the video itself'],
  ['plan_gif', 'video', {}, 'and reframekit reads video files: give it the video itself'],
  ['compress_video', 'video', {}, 'and reframekit reads video files: give it the video itself'],
  ['check_place_limits', 'target', { for: ['square'] }, 'and reframekit reads video files: give it the video itself'],
  ['analyze_music', 'track', {}, 'and musicfit reads sound and video files: give it the recording itself'],
  ['fit_music', 'track', { length: '6' }, 'and musicfit reads sound and video files: give it the recording itself'],
  ['fit_music', 'voice', { track: 'tiny.mp4', length: '6' }, 'and musicfit reads sound and video files: give it the recording itself'],
  ['fit_music', 'video', { track: 'tiny.mp4', length: '6' }, 'and musicfit reads sound and video files: give it the recording itself'],
  ['add_sound_effects', 'video', { add: ['0.2 click'] }, 'and easysfxkit reads video files: give it the recording itself'],
  ['plan_sound_effects', 'video', {}, 'and easysfxkit reads video files: give it the recording itself'],
  ['check_voice', 'voice', {}, 'and voiceoverfit reads media files: give the recording or the video itself'],
  ['clean_voice', 'voice', {}, 'and voiceoverfit reads media files: give the recording or the video itself'],
  ['fit_voice', 'voice', { cues: '0,1' }, 'and voiceoverfit reads media files: give the recording or the video itself'],
  ['fit_voice', 'video', { voice: 'tiny.mp4', cues: '0,1' }, 'and voiceoverfit reads media files: give the recording or the video itself'],
  ['fit_voice', 'music', { voice: 'tiny.mp4', cues: '0,1', video: 'tiny.mp4' }, 'and voiceoverfit reads media files: give the recording or the video itself'],
];
test('a file that only names other files is refused by every tool given one as a video or a sound, in words that ask for the recording, with nothing saved of the files it names', { skip: !hasFfmpeg && 'ffmpeg is not installed' }, async () => {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kits-')));
  const at = (...parts) => path.join(root, ...parts);
  // Every parameter of a kit's that names a video or a sound has a row here.
  const MEDIA = new Set(['film', 'video', 'track', 'voice', 'music', 'target']);
  const takesMedia = kits.flatMap(kit => kit.tools.flatMap(tool => Object.entries(tool.params ?? {}).filter(([name, param]) => MEDIA.has(name) && param.type === 'path').map(([name]) => `${tool.name}.${name}`)));
  assert.deepEqual([...new Set(READS_MEDIA.map(([tool, param]) => `${tool}.${param}`))].sort(), takesMedia.sort());
  const server = createMcpServer({ backend: judging(new LocalBackend({ baseDir: at('project'), kitPaths })) });
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  try {
    for (const name of ['private', 'project']) mkdirSync(at(name));
    tinyVideo(at('project'));
    const made = spawnSync('ffmpeg', ['-v', 'error', '-i', at('project', 'tiny.mp4'), '-c', 'copy', '-f', 'mpegts', at('private', 'other.ts')], { timeout: 120_000 });
    assert.equal(made.status, 0, String(made.stderr));
    writeFileSync(at('project', 'list.m3u8'), `#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:4\n#EXTINF:1,\n${at('private', 'other.ts')}\n#EXT-X-ENDLIST\n`);
    writeFileSync(at('project', 'list.mp4'), "ffconcat version 1.0\nfile 'list.m3u8'\nduration 1\n");
    writeFileSync(at('project', 'words.srt'), '1\n00:00:00,100 --> 00:00:00,900\nHello there\n');
    writeFileSync(at('project', 'film.json'), JSON.stringify({ version: 1, look: 'launch', music: 'list.mp4', clips: [{ kind: 'scene', seconds: 3, scene: { type: 'headline', title: 'Hi' } }] }));
    // With no such check, ffmpeg reads the other file by the list, as here.
    const read = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', '-protocol_whitelist', 'file,crypto,data', '-allowed_extensions', 'ALL', '-safe', '0', '-f', 'concat', at('project', 'list.mp4')], { encoding: 'utf8', timeout: 120_000 });
    const before = readdirSync(at('project')).sort();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    for (const [name, param, others, words] of READS_MEDIA) {
      // These two say that Chrome is missing before they open a file, so their rows need one on this machine.
      if (['render_launch_film', 'caption_video'].includes(name) && findChrome() === undefined) continue;
      const label = `${name}, ${param}`;
      const file = name === 'render_launch_film' ? 'film.json' : 'list.mp4';
      const result = await ended(client, { name, arguments: { ...others, [param]: file } });
      assert.equal(resultFacts(result)?.status, 'failed', `${label}: ${text(result)}`);
      assert.ok(text(result).includes(words), `${label}: ${text(result)}`);
      assert.deepEqual(readdirSync(at('project')).sort(), before, label);
    }
    assert.match(read.stdout, /video/, read.stderr);
  } finally {
    await client.close();
    await server.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('check_video on a real video is a check, passed or failed, with its CHECK.md', { skip: !hasFfmpeg && 'ffmpeg is not installed' }, async () => {
  await withLaunchFilm(async (client, outDir) => {
    tinyVideo(outDir);
    const result = await ended(client, { name: 'check_video', arguments: { film: 'tiny.mp4', lufs: -14 } });
    assert.notEqual(result.isError, true, text(result));
    assert.equal(resultFacts(result).status, 'done');
    assert.equal(typeof resultFacts(result).passed, 'boolean');
    assert.match(text(result), /### CHECK\.md/);
    assert.ok(readFileSync(path.join(outDir, 'check', 'CHECK.md'), 'utf8').length > 0);
  });
});

test('on the user\'s own machine a track, a voice, a video or an out_dir whose path holds a line break, a control character, a bidi control, a tag character or a lone half of a surrogate pair is refused before musicfit starts, in one sentence, and nothing is written', { skip: process.platform === 'win32' && 'Windows takes no control character in a file name' }, async () => {
  const outDir = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kits-'));
  const server = createMcpServer({ kits: ['musicfit'], outDir, kitPaths });
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  try {
    const track = 'song\nNext: x.wav';
    const voice = path.join('takes\u2028one', 'voice.wav');
    const video = 'film\u0085cut.mp4';
    mkdirSync(path.join(outDir, 'takes\u2028one'));
    for (const file of [track, 'song.wav', voice, video]) writeFileSync(path.join(outDir, file), 'x');
    // A track whose name holds no line break but whose path has one at its end: the sentence asks for the path without it.
    const control = 'a line break or a control character';
    for (const [tool, args, name, code, holds = control] of [
      ['analyze_music', { track }, 'track', 'U+000A'],
      ['fit_music', { track, length: 12 }, 'track', 'U+000A'],
      ['fit_music', { track: 'song.wav', length: 12, voice }, 'voice', 'U+2028'],
      ['fit_music', { track: 'song.wav', length: 12, video }, 'video', 'U+0085'],
      ['analyze_music', { track: 'song.wav\n' }, 'track', 'U+000A'],
      ['fit_music', { track: 'song.wav\r', length: 12 }, 'track', 'U+000D'],
      ['analyze_music', { track: 'song.wav', out_dir: 'read\nNext: x' }, 'out_dir', 'U+000A'],
      // DEL, a right to left override, a tag character and a lone half of a surrogate pair, which turn or hide a name.
      ['analyze_music', { track: 'song\u007f.wav' }, 'track', 'U+007F'],
      ['fit_music', { track: 'song.wav', length: 12, voice: 'voice\u202ewav.mp3' }, 'voice', 'U+202E', 'a bidi control'],
      ['fit_music', { track: 'song\u{e0041}.wav', length: 12 }, 'track', 'U+E0041', 'a tag character'],
      ['analyze_music', { track: 'song.wav', out_dir: 'read\ud800' }, 'out_dir', 'U+D800', 'a lone half of a surrogate pair'],
    ]) {
      const result = await client.callTool({ name: tool, arguments: args });
      const words = text(result);
      assert.equal(result.isError, true, words);
      // The heading and makersmcp's one sentence: no line starts with the rest of a name.
      const lines = words.split(/\r\n|[\n\r\u0085\u2028\u2029]/);
      assert.equal(lines.length, 3, words);
      assert.match(lines[0], /^## .+: not started$/);
      const fix = name === 'out_dir'
        ? 'give another out_dir, or leave it out.'
        : `give ${name} without it, and if the name of the file or of a folder on its path holds it, ask the user to rename that one or copy the file to a path without it.`;
      assert.equal(lines[2], `${name}: the path holds ${holds} (${code}), which makersmcp's own lines write as its escape, so a path they give would not lead there: ${fix}`, words);
    }
    assert.equal(text(await client.callTool({ name: 'list_jobs', arguments: {} })), 'No jobs yet.');
    assert.deepEqual(readdirSync(outDir).sort(), [track, 'song.wav', 'takes\u2028one', video].sort());
  } finally {
    await client.close();
    await server.close();
    rmSync(outDir, { recursive: true, force: true });
  }
});

// reframekit needs an ffmpeg built with --enable-gpl, with libx264 and cropdetect, as Ubuntu's is.
const ffmpegLists = hasFfmpeg ? ['-filters', '-encoders'].map(flag => spawnSync('ffmpeg', ['-hide_banner', flag], { encoding: 'utf8' }).stdout ?? '').join('\n') : '';
const gplFfmpeg = /\bcropdetect\b/.test(ffmpegLists) && /\blibx264\b/.test(ffmpegLists);

// A folder of reframekit's holds the runs of one part of a video, and makersmcp hands it the folder, so a second clip of the same
// video, which had the folder of the first, was refused by the kit (0.5.0 of it, before makersmcp named a part's folder).
test('two clips out of one video are two folders beside it, each named for its part, from one plan of the whole video whose times they keep, and the plan of a part and its render are one folder', { skip: !gplFfmpeg && 'no ffmpeg with x264' }, async () => {
  const outDir = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-clips-'));
  const server = createMcpServer({ kits: ['reframekit'], outDir, kitPaths });
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  const call = async (name, args) => {
    const result = await ended(client, { name, arguments: { video: 'talk.mp4', for: ['tiktok'], ...args } });
    const view = resultFacts(result) ?? {};
    assert.equal(view.status, 'done', text(result));
    return view;
  };
  const plan = folder => JSON.parse(readFileSync(path.join(outDir, folder, 'crop.json'), 'utf8'));
  try {
    // Ten seconds of color bars before which a dark box goes from the left to the right.
    const made = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x8090a0:size=640x360:rate=30:duration=10', '-f', 'lavfi', '-i', 'color=c=0x202020:size=40x60:rate=30:duration=10',
      '-filter_complex', "[0:v][1:v]overlay=x='100+40*t':y=150[v]", '-map', '[v]', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', path.join(outDir, 'talk.mp4')]);
    assert.equal(made.status, 0, String(made.stderr));
    assert.equal((await call('plan_reframe', {})).folder, path.join(outDir, 'reframekit-talk'));
    const crop = 'reframekit-talk/crop.json';
    for (const [part, folder, from, to] of [[{ from: 1, to: '0:03' }, 'reframekit-talk-1s-3s', 1, 3], [{ from: '0:07.5' }, 'reframekit-talk-7.5s-end', 7.5, 10]]) {
      const view = await call('reframe_video', { crop, ...part });
      assert.equal(view.folder, path.join(outDir, folder));
      assert.ok(view.files.some(file => file.path === 'tiktok.mp4'), folder);
      const clip = plan(folder);
      assert.deepEqual([clip.from, clip.to, clip.shots[0].start, clip.shots.at(-1).end], [from, to, from, to], folder);
      const { format } = JSON.parse(spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'json', path.join(outDir, folder, 'tiktok.mp4')], { encoding: 'utf8' }).stdout);
      assert.ok(Math.abs(format.duration - (to - from)) < 0.05, `${folder}: ${format.duration}`);
    }
    assert.equal(plan('reframekit-talk').from, undefined);
    // A part planned by itself: its render from that plan goes to the folder of the plan.
    const part = { from: '4', to: 6 };
    assert.equal((await call('plan_reframe', part)).folder, path.join(outDir, 'reframekit-talk-4s-6s'));
    assert.equal((await call('reframe_video', { ...part, crop: 'reframekit-talk-4s-6s/crop.json' })).folder, path.join(outDir, 'reframekit-talk-4s-6s'));
  } finally {
    await client.close();
    rmSync(outDir, { recursive: true, force: true });
  }
});

// The name is the kit's own (its folder.js defaultOut and part.js partName), so a person who runs the kit and makersmcp share a
// part's folder; a time the kit cannot read names none, as the kit refuses it before it saves anything.
test('the folder of a part of a video is named as reframekit names it itself, for every way to write its times', () => {
  const kit = loadKitDefinitions().find(entry => entry.kit === 'reframekit');
  const tool = kit.tools.find(entry => entry.name === 'reframe_video');
  const installed = resolveKit(kit);
  const lib = createRequire(installed.script);
  const { defaultOut } = lib('./lib/folder.js');
  const { askedPart, partWanted } = lib('./lib/part.js');
  const baseDir = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-part-'));
  const folderOf = part => path.basename(buildCommand(tool, { video: 'talk.mp4', ...part }, { baseDir, installed: new Map([['reframekit', installed]]) }).folder);
  try {
    writeFileSync(path.join(baseDir, 'talk.mp4'), '');
    for (const [given, from, to] of [
      [{ from: '12:30', to: '13:15' }, 750, 795], [{ from: 750, to: '795s' }, 750, 795], [{ to: ' 20.5 ' }, null, 20.5], [{ from: '1:00' }, 60, null], [{ from: '1:02:05.5', to: '2:00:05' }, 3725.5, 7205],
      [{ from: '0', to: '7200' }, 0, 7200], [{ from: 59.9996 }, 60, null], [{ from: '0.1234', to: '1.0006' }, 0.123, 1.001], [{}, null, null],
    ]) {
      assert.equal(folderOf(given), defaultOut('talk.mp4', askedPart({ from, to })), JSON.stringify(given));
    }
    for (const given of [{ from: 'soon' }, { from: '1:30s' }, { from: '../x', to: '20' }]) assert.equal(folderOf(given), 'reframekit-talk', JSON.stringify(given));
    assert.equal(path.basename(buildCommand(tool, { video: 'talk.mp4', from: '1:00', out_dir: 'clip' }, { baseDir, installed: new Map([['reframekit', installed]]) }).folder), 'clip');
    // A side the call does not give is the plan's, as the kit takes it from there: a plan of a part rendered with its crop.json alone goes
    // to that part's folder, so the video itself, and a second part, still find a folder of their own. A plan that goes on to the video's
    // end, one of the whole video and one before 0.5.0 have no end or no part to name.
    const duration = 3600;
    for (const [planned, given, from, to] of [
      [{ from: 750, to: 795 }, {}, null, null], [{ from: 750, to: 795 }, { from: '12:35' }, 755, null], [{ from: 750, to: 795 }, { to: '13:00' }, null, 780], [{ from: 750, to: 795 }, { from: '12:35', to: '13:00' }, 755, 780],
      [{ from: 750.1234, to: 3600 }, {}, null, null], [{ from: 0, to: 20.5 }, {}, null, null], [{ to: 20.5 }, {}, null, null], [{}, {}, null, null], [{}, { from: '1:00' }, 60, null], [{ from: 0, to: 3600 }, {}, null, null],
    ]) {
      const raw = { reframekit: 1, duration, ...planned, shots: [{ from: 1, to: 2 }] };
      writeFileSync(path.join(baseDir, 'crop.json'), JSON.stringify(raw));
      assert.equal(folderOf({ ...given, crop: 'crop.json' }), defaultOut('talk.mp4', partWanted(askedPart({ from, to }), raw)), JSON.stringify([planned, given]));
    }
    // What is no plan names nothing, which the kit says itself, and neither does a video given from its very beginning.
    for (const text of ['', '[1, 2]', '{"from": "12:30", "to": null}', '{"from": -5}', '{"from": 750']) {
      writeFileSync(path.join(baseDir, 'crop.json'), text);
      assert.equal(folderOf({ crop: 'crop.json' }), 'reframekit-talk', text);
    }
    assert.equal(folderOf({ from: '0' }), defaultOut('talk.mp4', partWanted(askedPart({ from: 0, to: null }))));
    // A check of such a folder keeps its whole name, as a folder has no ending to leave out: two clips' checks have a folder each.
    const check = kit.tools.find(entry => entry.name === 'check_place_limits');
    const checked = target => path.basename(buildCommand(check, { target }, { baseDir, installed: new Map([['reframekit', installed]]) }).folder);
    for (const name of ['reframekit-talk-12s-27.5s', 'reframekit-talk-12s-27.8s', 'reframekit-talk-1m-end']) {
      mkdirSync(path.join(baseDir, name));
      assert.equal(checked(name), `reframekit-check-${name}`);
    }
    assert.equal(checked('talk.mp4'), 'reframekit-check-talk');
  } finally {
    rmSync(baseDir, { recursive: true, force: true });
  }
});

test('focus goes through makersmcp as texts: a plan numbers what moves, a second one stays on the point given with its close and steady, a render from its crop.json and one with the same points hold the same windows, and a point the kit does not take is refused before anything starts', { skip: !gplFfmpeg && 'needs an ffmpeg built with --enable-gpl, with libx264 and cropdetect' }, async () => {
  const outDir = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-focus-'));
  const server = createMcpServer({ kits: ['reframekit'], outDir, kitPaths });
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  const call = async (name, args) => {
    const result = await ended(client, { name, arguments: args });
    return { result, view: resultFacts(result) ?? {}, words: text(result) };
  };
  try {
    // Four seconds of color bars before which a dark box of 40 by 60 pixels goes from the left to the right.
    const made = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'smptebars=size=640x360:rate=30:duration=4', '-f', 'lavfi', '-i', 'color=c=0x202020:size=40x60:rate=30:duration=4',
      '-filter_complex', "[0:v][1:v]overlay=x='100+80*t':y=150[v]", '-map', '[v]', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', path.join(outDir, 'box.mp4')]);
    assert.equal(made.status, 0, String(made.stderr));
    const run = path.join(outDir, 'reframekit-box');
    const plan = { video: 'box.mp4', for: ['tiktok'] };
    const windows = () => JSON.parse(readFileSync(path.join(run, 'crop.json'), 'utf8')).shots.map(shot => shot.windows['9:16']);

    // Without focus the bars, wider than the crop, are shown whole; look.png numbers the box and the result gives its point.
    const looked = await call('plan_reframe', { ...plan, look: '2' });
    assert.equal(looked.view.status, 'done', looked.words);
    assert.ok(looked.view.files.some(file => file.path === 'look.png'), looked.words);
    assert.equal(windows()[0].mode, 'pad');
    const [, point, x, y] = looked.words.match(/What moves there, each with its point: 1 "(2 (\d+),(\d+))" \(\d+ by \d+ pixels\)/) ?? assert.fail(looked.words);
    assert.ok(Math.abs(x - 280) <= 4 && Math.abs(y - 180) <= 4, `${x}, ${y}`);

    // The point of number 1 as it stands there: the window goes along with the box, and followed.png shows what was followed.
    const points = { focus: [point], close: 'near', steady: 1 };
    const followed = await call('plan_reframe', { ...plan, ...points });
    assert.equal(followed.view.status, 'done', followed.words);
    assert.ok(followed.view.files.some(file => file.path === 'followed.png'), followed.words);
    const { focus } = JSON.parse(readFileSync(path.join(run, 'crop.json'), 'utf8'));
    assert.deepEqual([focus.points, focus.close, focus.steady], [[{ at: 2, x: Number(x), y: Number(y) }], 'near', 1]);
    const [held] = windows();
    assert.equal(held.mode, 'follow');
    assert.ok(held.path.at(-1)[1] - held.path[0][1] > 200, JSON.stringify(held.path));

    // From that plan's crop.json, and with the same points in its place as a hosted call gives them.
    const rendered = await call('reframe_video', { ...plan, crop: 'reframekit-box/crop.json' });
    assert.equal(rendered.view.status, 'done', rendered.words);
    assert.ok(rendered.view.files.some(file => file.path === 'tiktok.mp4'), rendered.words);
    assert.deepEqual(windows(), [held]);
    const again = await call('reframe_video', { ...plan, ...points });
    assert.equal(again.view.status, 'done', again.words);
    assert.deepEqual(windows(), [held]);

    // The kit's own words on a point it does not take, and on focus beside crop, before a job starts.
    const before = filesIn(run);
    for (const [args, words] of [
      [{ focus: ['the player'] }, /focus 1 takes a second and a place/],
      [{ focus: ['2 0.5,0.5'] }, /which looks like shares of the picture/],
      [{ focus: ['2 280,180 far'] }, /focus 1 takes a second and a place/],
      [{ close: 'near' }, /go with focus, so give focus too/],
      [{ focus: ['2 280,180'], crop: 'reframekit-box/crop.json' }, /leave one of them out/],
    ]) {
      const refused = await call('reframe_video', { ...plan, ...args });
      assert.equal(refused.result.isError, true, refused.words);
      assert.match(refused.words, words);
      assert.deepEqual(filesIn(run), before, JSON.stringify(args));
    }
    const many = await call('plan_reframe', { ...plan, focus: Array.from({ length: 41 }, (_, i) => `${i / 20} 280,180`) });
    assert.equal(many.result.isError, true, many.words);
    assert.match(many.words, /focus: reframekit takes at most 40 items here, and was given 41\./);
  } finally {
    await client.close();
    await server.close();
    rmSync(outDir, { recursive: true, force: true });
  }
});

// easysfxkit through makersmcp on a short video of moving test bars with sound: a plan of the whole video writes pictures of it and no
// video, a plan of stretches the same, three sounds of add give the video with its effects, their list and a sheet, and the call that
// goes on from that list with one moment skipped writes the folder it is given and leaves the first as it was. A plan of a list shows
// it on a sheet. A video easysfxkit made is refused in its own words, and nothing is written for it.
test('the sound tools run through makersmcp: a plan that writes no video, three sounds of add, the call that goes on from their list with one skipped, and a video easysfxkit made is refused', { skip: !hasFfmpeg && 'ffmpeg is not installed', timeout: 300_000 }, async () => {
  const outDir = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'makersmcp-sound-')));
  const server = createMcpServer({ kits: ['easysfxkit'], outDir, kitPaths });
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  const call = async (name, args) => {
    const result = await ended(client, { name, arguments: args });
    const view = resultFacts(result) ?? {};
    return { result, view, words: text(result), files: (view.files ?? []).map(file => file.path).sort() };
  };
  const listOf = folder => JSON.parse(readFileSync(path.join(folder, 'moments.json'), 'utf8')).moments;
  try {
    const made = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30:duration=4', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', path.join(outDir, 'clip.mp4')], { timeout: 120_000 });
    assert.equal(made.status, 0, String(made.stderr));

    // The look at the whole video, in a folder of its own, and at two stretches of it.
    const plan = await call('plan_sound_effects', { video: 'clip.mp4' });
    assert.equal(plan.view.status, 'done', plan.words);
    assert.equal(plan.view.folder, path.join(outDir, 'easysfxkit-clip.look'));
    assert.deepEqual(plan.files, ['SOUNDS.md', 'look-1.png', 'look-2.png', 'look-3.png', 'look-4.png', 'moments.json']);
    const stretches = await call('plan_sound_effects', { video: 'clip.mp4', look: '1-1.5, 3' });
    assert.equal(stretches.view.status, 'done', stretches.words);
    assert.ok(stretches.files.includes('look-1.png') && !stretches.files.some(file => /^(?:video\.|effects\.)/.test(file)), stretches.files.join(', '));

    // Without a list, a steps.json beside the video or a sound, the kit has nothing to lay, and says so in its own words.
    const nothing = await call('add_sound_effects', { video: 'clip.mp4' });
    assert.equal(nothing.view.status, 'failed', nothing.words);
    assert.match(nothing.words, /does not find clicks, keys or other moments in the picture by itself/);

    const three = await call('add_sound_effects', { video: 'clip.mp4', add: ['0.5 click', '1.5-2.5 keys 8', '3 whoosh-in'] });
    assert.equal(three.view.status, 'done', three.words);
    const first = path.join(outDir, 'easysfxkit-clip');
    assert.equal(three.view.folder, first);
    assert.deepEqual(three.files, ['SOUNDS.md', 'effects.wav', 'moments.json', 'sheet-1.png', 'video.mp4']);
    assert.deepEqual(listOf(first).map(({ n, kind, play }) => [n, kind, play]), [[1, 'click', true], [2, 'keys', true], [3, 'cut', true]]);
    const probe = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type:format=duration', '-of', 'json', path.join(first, 'video.mp4')], { encoding: 'utf8' });
    const info = JSON.parse(probe.stdout);
    assert.deepEqual(info.streams.map(stream => stream.codec_type).sort(), ['audio', 'video']);
    assert.ok(Math.abs(Number(info.format.duration) - 4) < 0.15, `${info.format.duration} s`);

    // The list goes on in a plan, which draws its sheet and makes no video, and in a run with one moment skipped, in another folder.
    const before = filesIn(first);
    const looked = await call('plan_sound_effects', { video: 'clip.mp4', moments: 'easysfxkit-clip/moments.json', skip: '3' });
    assert.equal(looked.view.status, 'done', looked.words);
    assert.deepEqual(looked.files, ['SOUNDS.md', 'moments.json', 'sheet-1.png']);
    const next = await call('add_sound_effects', { video: 'clip.mp4', moments: 'easysfxkit-clip/moments.json', skip: '2', out_dir: 'easysfxkit-clip-2' });
    assert.equal(next.view.status, 'done', next.words);
    assert.deepEqual(next.files, ['SOUNDS.md', 'effects.wav', 'moments.json', 'sheet-1.png', 'video.mp4']);
    assert.deepEqual(listOf(path.join(outDir, 'easysfxkit-clip-2')).map(({ n, play }) => [n, play]), [[1, true], [2, false], [3, true]]);
    assert.deepEqual(filesIn(first), before);
    // In the folder it goes on from, the run would write over the list it reads, so nothing starts.
    const over = await call('add_sound_effects', { video: 'clip.mp4', moments: 'easysfxkit-clip/moments.json', skip: '2' });
    assert.equal(over.result.isError, true, over.words);
    assert.match(over.words, /: not started\n/);
    assert.deepEqual(filesIn(first), before);

    const again = await call('add_sound_effects', { video: 'easysfxkit-clip/video.mp4', add: ['1 pop'], out_dir: 'again' });
    assert.equal(again.view.status, 'failed', again.words);
    assert.match(again.words, /is a video easysfxkit made, so its effects are in its sound already/);
    assert.ok(!existsSync(path.join(outDir, 'again')));
  } finally {
    await client.close();
    await server.close();
    rmSync(outDir, { recursive: true, force: true });
  }
});

// easycarouselkit through makersmcp: an outline gives its slides, the sheet, the PDF and the words, and the sheet is shown; the same call
// again takes the next free name and leaves the first folder as it was; one slide changed through `carousel` says which; words that do
// not fit are named and nothing is saved; and a flag on a slide is quoted as it was written, while a failure's own flags are the tool's
// parameters.
test('make_carousel runs through makersmcp: an outline, the same again in a folder of its own, one slide changed, words that do not fit, and a flag in the words stays as written', { skip: !findChrome() && 'Chrome is not installed', timeout: 600_000 }, async () => {
  const outDir = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'makersmcp-slides-')));
  const server = createMcpServer({ kits: ['easycarouselkit'], outDir, kitPaths });
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  const call = async args => {
    const result = await ended(client, { name: 'make_carousel', arguments: args });
    const view = resultFacts(result) ?? {};
    return { result, view, words: text(result), files: (view.files ?? []).map(file => file.path).sort(), pictures: result.content.filter(item => item.type === 'image') };
  };
  const first = path.join(outDir, 'easycarouselkit');
  const outline = '# Find the leak\n\n# Run it so\n`acme --theme dark --out ./app`\n\n# 31 litres\nis what a tap loses in a day';
  try {
    const made = await call({ outline, lang: 'en' });
    assert.equal(made.view.status, 'done', made.words);
    assert.equal(made.view.folder, first);
    assert.deepEqual(made.files, ['01.png', '02.png', '03.png', 'CAROUSEL.md', 'carousel.json', 'carousel.pdf', 'sheet.jpg', 'source/outline.md']);
    assert.equal(made.pictures.length, 1);
    // The sheet goes as the kit wrote it, but for what a JPEG says beside its picture, as its color profile: its last kilobyte is the same.
    const [sent, sheet] = [Buffer.from(made.pictures[0].data, 'base64'), readFileSync(path.join(first, 'sheet.jpg'))];
    assert.ok(sent.length <= sheet.length && sent.length > sheet.length - 2048, `${sent.length} of ${sheet.length} bytes`);
    assert.ok(sent.subarray(-1024).equals(sheet.subarray(-1024)));
    assert.equal(made.words.split('acme --theme dark --out ./app').length >= 3, true, made.words);
    assert.ok(!/acme (?:theme|--theme dark out)/.test(made.words), made.words);
    // The command that makes a change on a command line is the kit's own, and stands in the file alone.
    assert.ok(readFileSync(path.join(first, 'CAROUSEL.md'), 'utf8').includes('\n## To change it\n'));
    assert.ok(!made.words.includes('## To change it'), made.words);

    const before = filesIn(first).map(name => [name, readFileSync(path.join(first, name)).toString('base64')]);
    const again = await call({ outline, lang: 'en' });
    assert.equal(again.view.folder, `${first}-2`, again.words);
    const changed = await call({ carousel: 'easycarouselkit', outline: outline.replace('31 litres', '40 litres') });
    assert.equal(changed.view.status, 'done', changed.words);
    assert.equal(changed.view.folder, `${first}-3`);
    assert.match(changed.words, /Slide 3 is new or changed since "?easycarouselkit"?, the others are as they were/);

    const over = await call({ outline: `# Find the leak\n\n# ${'Water always runs to the lowest point of a floor '.repeat(30)}` });
    assert.equal(over.view.status, 'failed', over.words);
    assert.match(over.words, /too many, from /);
    assert.ok(!existsSync(`${first}-4`));
    const held = await call({ outline, out_dir: 'easycarouselkit' });
    assert.equal(held.view.status, 'failed', held.words);
    assert.match(held.words, / already, and a run replaces nothing: /);
    assert.deepEqual(filesIn(first).map(name => [name, readFileSync(path.join(first, name)).toString('base64')]), before);
  } finally {
    await client.close();
    await server.close();
    rmSync(outDir, { recursive: true, force: true });
  }
});

// The parts of a press kit through makersmcp: each run in a folder of its own, a kit changed with the last one as before, an embargo,
// under which no page is made, and the one folder a run replaces, an earlier press kit that out_dir names.
test('make_press_kit runs through makersmcp: a kit, the same again beside it, a changed one, an embargo, a kit made again in its folder, and a folder of the user\'s own that stays', { skip: !findChrome() && 'Chrome is not installed', timeout: 600_000 }, async () => {
  const outDir = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'makersmcp-press-')));
  const server = createMcpServer({ kits: ['easypresskit'], outDir, kitPaths });
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  const call = async args => {
    const result = await ended(client, { name: 'make_press_kit', arguments: { lang: 'en', ...args } });
    const view = resultFacts(result) ?? {};
    return { view, words: text(result), files: (view.files ?? []).map(file => file.path).sort(), pictures: result.content.filter(item => item.type === 'image') };
  };
  const first = path.join(outDir, 'easypresskit');
  const press = '# Lanternfish One\n\nA light that opens with one screw.\n\n## Press contact\n\nMarit de Wolde, press@lanternfish.example\n\n## Facts\n\n- Price: 89 euros\n- Run: `acme --theme dark --out ./app`';
  try {
    const made = await call({ press });
    assert.equal(made.view.status, 'done', made.words);
    assert.equal(made.view.folder, first);
    for (const file of ['PRESSKIT.md', 'page.jpg', 'presskit.json', 'press/index.html', 'prints.jpg']) assert.ok(made.files.includes(file), `${file}: ${made.files}`);
    assert.equal(made.pictures.length, 2);
    assert.match(made.words, /The folder \S*press\/index\.html lies in is uploaded as a whole/);

    const again = await call({ press });
    assert.equal(again.view.folder, `${first}-2`, again.words);
    const held = await call({ press: press.replace('dark', 'light'), before: 'easypresskit-2', embargo: '2099-03-03 08:00 Europe/Istanbul', page_zip: true });
    assert.equal(held.view.status, 'done', held.words);
    assert.equal(held.view.folder, `${first}-3`);
    assert.ok(held.files.includes('embargoed/index.html') && !held.files.some(file => file.startsWith('press/') || file === 'press-page.zip'), `${held.files}`);
    assert.match(held.words, /stays off the web until the hour/);
    // Each kit made before that has these words without the hour is named, the one of before and the first one, by the name it has here,
    // under the heading the Next line sends to before any upload.
    const kept = held.words.slice(held.words.indexOf('\nRead these first\n'), held.words.indexOf('\nWhat is new\n'));
    assert.match(kept, /^ {2}easypresskit-2\/press\/ has these words without the hour: do not upload it, /m);
    assert.match(kept, /^ {2}easypresskit\/press\/ is an earlier kit of this name without the hour: do not upload it, /m);
    // What the kit quotes of the user's words stays as it stands there, a flag of a program of theirs too.
    assert.ok(held.words.includes('acme --theme light --out ./app'), held.words);
    assert.ok(!/acme (?:theme|--theme light out)/.test(held.words), held.words);
    assert.doesNotMatch(held.words, /is uploaded as a whole/);

    // A call that forgets the hour is refused by the kit with it, where it gives the one that waits as before or gives none and that one
    // lies beside its folder, whatever the folder's name is.
    for (const args of [{}, { before: 'easypresskit-3' }, { out_dir: 'other' }]) {
      const forgot = await call({ press, ...args });
      assert.deepEqual([forgot.view.status, forgot.view.exit_code], ['failed', 2], forgot.words);
      assert.match(forgot.words, /The earlier kit in \S*easypresskit-3, of `Lanternfish One`, is under embargo until 3 March 2099, 08:00 in Istanbul \(05:00 UTC\), and this call has no embargo\. Add "embargo": "2099-03-03 08:00 Europe\/Istanbul"\. Ask whether it was lifted; if it was, give "embargo": "lifted"/);
    }
    assert.ok(!existsSync(`${first}-4`) && !existsSync(path.join(outDir, 'other')));
    // One that gives another kit as before is made, and told of the one that waits before all else.
    const told = await call({ press, before: 'easypresskit' });
    assert.deepEqual([told.view.status, told.view.folder], ['done', `${first}-4`], told.words);
    assert.match(told.words, /\nRead these first\n {2}The earlier kit of this name in easypresskit-3 is under embargo until 3 March 2099[^\n]*upload nothing and give "embargo": /);
    // Once the user said that the hour was lifted, the word for it makes the page, and the answer begins with what was lifted.
    const lifted = await call({ press, before: 'easypresskit-3', embargo: 'lifted' });
    assert.ok(lifted.files.includes('press/index.html'), lifted.words);
    assert.match(lifted.words, /```text\nThis call lifts the embargo until 3 March 2099, 08:00 in Istanbul \(05:00 UTC\), under which easypresskit-3 was made\. That hour is not over: /);
    // Where the words of another product speak of an embargo the kit asks before all else, which the Next line sends to before any upload.
    const asked = await call({ press: '# Moorhen\n\nA bell.\n\n## Facts\n\n- Launch: under embargo until 3 March 2099', out_dir: 'moorhen' });
    assert.equal(asked.view.status, 'done', asked.words);
    assert.match(asked.words, /\nRead these first\n {2}An embargo is spoken of in the fact "Launch", and this call has none: if it still runs, give "embargo" and upload nothing\./);
    const settle = asked.view.next.indexOf('settle with the user what stands under "Read these first" before anything is uploaded or mailed');
    assert.ok(settle >= 0 && settle < asked.view.next.indexOf('is uploaded as a whole'), asked.view.next);
    // An earlier press kit that out_dir names is replaced, and a folder with a file of the user's is not.
    const zipped = await call({ press: press.replace('89 euros', '95 euros'), before: 'easypresskit', out_dir: 'easypresskit-2', page_zip: true });
    assert.equal(zipped.view.folder, `${first}-2`, zipped.words);
    assert.ok(zipped.files.includes('press-page.zip') && !existsSync(path.join(`${first}-2`, 'press')), `${zipped.files}`);
    mkdirSync(path.join(outDir, 'mine'));
    writeFileSync(path.join(outDir, 'mine', 'letter.txt'), 'mine');
    const refused = await call({ press, out_dir: 'mine' });
    assert.equal(refused.view.status, 'failed', refused.words);
    assert.match(refused.words, /which easypresskit did not write, and nothing of yours is replaced/);
    assert.deepEqual(filesIn(path.join(outDir, 'mine')), ['letter.txt']);
  } finally {
    await client.close();
    await server.close();
    rmSync(outDir, { recursive: true, force: true });
  }
});

// The check reads a page on the public internet alone, so the kit is started with tests/fixtures/press-net.cjs, which gives it this
// test's own server for every address: a page with what writers look for, one with a file that is gone, and one that answers 403.
test('check_press_page runs through makersmcp: a page that is well, one with a file that is gone, which is no error, a login page and a cookie wall in its place, one read in part, and one that turns programs away', { timeout: 300_000 }, async () => {
  const outDir = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'makersmcp-press-')));
  const page = more => `<!doctype html><html lang="en"><title>Press, Lanternfish</title><meta name="viewport" content="width=device-width"><h1>Lanternfish One</h1><p>A light that opens with one screw.</p><h2>Press contact</h2><p>Marit de Wolde, <a href="mailto:press@lanternfish.example">press@lanternfish.example</a></p>${more}</html>`;
  const site = http.createServer((request, response) => {
    const { pathname } = new URL(request.url, 'http://lanternfish.example');
    if (pathname === '/blocked') return response.writeHead(403).end('no');
    if (pathname === '/press') return response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(page(''));
    if (pathname === '/moved') return response.writeHead(302, { location: '/login' }).end();
    if (pathname === '/login') return response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end('<!doctype html><html lang="en"><title>Sign in</title><form><label>Password <input type="password"></label></form></html>');
    if (pathname === '/wall') return response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end('<!doctype html><html lang="en"><title>One moment</title><p>We value your privacy. Accept to go on.</p></html>');
    if (pathname === '/long') return response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(page(`<!--${'x'.repeat(6_000_000)}-->`));
    if (pathname === '/gone') return response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(page('<p><a href="/kit.zip">Press kit</a></p>'));
    return response.writeHead(404).end();
  });
  await new Promise(resolve => site.listen(0, '127.0.0.1', resolve));
  const { NODE_OPTIONS, PRESS_TEST_PORT } = process.env;
  const server = createMcpServer({ kits: ['easypresskit'], outDir, kitPaths });
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  const check = async where => {
    const result = await ended(client, { name: 'check_press_page', arguments: { url: `http://lanternfish.example/${where}` } });
    return { result, view: resultFacts(result) ?? {}, words: text(result) };
  };
  try {
    process.env.NODE_OPTIONS = `--require ${JSON.stringify(fileURLToPath(new URL('./fixtures/press-net.cjs', import.meta.url)))}`;
    process.env.PRESS_TEST_PORT = String(site.address().port);
    const well = await check('press');
    assert.deepEqual([well.view.status, well.view.exit_code, well.view.folder], ['done', 0, path.join(outDir, 'easypresskit-check-lanternfish.example')], well.words);
    assert.deepEqual(well.view.files.map(file => file.path).sort(), ['CHECK.md', 'check.json', 'page.md']);
    const gone = await check('gone');
    assert.deepEqual([gone.view.status, gone.view.exit_code, Boolean(gone.result.isError)], ['done', 1, false], gone.words);
    assert.match(gone.words, /kit\.zip`? answers 404/);
    // An address that leads on to a page with nothing but a password to give: the top of the report, where Next sends first, names both
    // addresses, and the page is one to fix.
    const login = await check('moved');
    assert.deepEqual([login.view.status, login.view.exit_code, Boolean(login.result.isError)], ['done', 1, false], login.words);
    assert.match(login.words, /# Check of a press page\n\n(?:[^\n]+\n+){0,3}lanternfish\.example\/moved led on to `lanternfish\.example\/login`, and that one was read\. Look whether it is the page you mean\./);
    assert.match(login.words, /## To fix\n\n- the page asks for a password and gives nothing else a writer looks for, in \d{1,2} letters of words/);
    assert.match(login.view.next, /^Look first at the top of CHECK\.md below: where the address led on to another page, .*If it was one, the press page was not read/);
    // One of a few words that asks for nothing, as a cookie wall or a bot check is, passes: the number of letters tells it, and Next says so.
    const wall = await check('wall');
    assert.deepEqual([wall.view.status, wall.view.exit_code], ['done', 0], wall.words);
    assert.match(wall.words, /# Check of a press page\n\nlanternfish\.example\/wall, read [^\n]*: \d{1,2} letters, no files\.\n/);
    assert.match(wall.view.next, /^Look first at the top of CHECK\.md below: .*or the page has a few words alone, it can be a login page, a cookie wall or a bot check\./);
    // One read in part fails with nothing under "To fix", and the Next line says so.
    const long = await check('long');
    assert.deepEqual([long.view.status, long.view.exit_code, long.words.includes('## To fix')], ['done', 1, false], long.words);
    assert.match(long.words, /This page was read only in part: /);
    assert.ok(long.view.next.includes('or, where it says that the page was read only in part, that and why.'), long.view.next);
    const blocked = await check('blocked');
    assert.equal(blocked.view.status, 'failed', blocked.words);
    assert.match(blocked.words, /answered 403[\s\S]*Some sites turn programs away and answer a browser/);
  } finally {
    for (const [name, value] of Object.entries({ NODE_OPTIONS, PRESS_TEST_PORT })) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await client.close();
    await server.close();
    await new Promise(resolve => site.close(resolve));
    rmSync(outDir, { recursive: true, force: true });
  }
});

// The parts of easysfxkit the texts on a demo go by, through makersmcp: of a steps.json beside a video its click sounds and its typing
// stays silent until `add` gives its number, the result offers `kinds` as the list the tool takes, and once the video is coded again its
// steps.json still fits it and the run's moments.json does not.
test('a demo\'s steps.json gives add_sound_effects its click and leaves its typing silent until add says when, the kinds it offers go in as they stand, and a copy coded again takes the steps.json and not the moments.json', { skip: !hasFfmpeg && 'ffmpeg is not installed', timeout: 300_000 }, async () => {
  const outDir = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'makersmcp-steps-')));
  const server = createMcpServer({ kits: ['easysfxkit'], outDir, kitPaths });
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  const call = async (name, args) => {
    const result = await ended(client, { name, arguments: args });
    return { result, view: resultFacts(result) ?? {}, words: text(result) };
  };
  const playing = folder => JSON.parse(readFileSync(path.join(outDir, folder, 'moments.json'), 'utf8')).moments.filter(({ play }) => play).map(({ kind }) => kind);
  try {
    const encode = (file, quality) => spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30:duration=4', '-c:v', 'libx264', '-crf', quality, '-pix_fmt', 'yuv420p', path.join(outDir, file)], { timeout: 120_000 });
    mkdirSync(path.join(outDir, 'demo'));
    mkdirSync(path.join(outDir, 'copy'));
    for (const [file, quality] of [['demo/demo.mp4', '23'], ['copy/demo.mp4', '35']]) assert.equal(encode(file, quality).status, 0, file);
    writeFileSync(path.join(outDir, 'demo', 'steps.json'), JSON.stringify({
      version: 1, kind: 'demo', tool: 'easyscreenshotkit 0.2.2', video: { file: 'demo.mp4', width: 640, height: 360, fps: 30, frames: 120, duration: 4 },
      steps: [
        { n: 1, action: 'click', start: 0.2, end: 1, startFrame: 6, endFrame: 30, at: [320, 180], pressedAt: 0.5, pressedFrame: 15 },
        { n: 2, action: 'type', text: 'acme inc', start: 1.5, end: 3, startFrame: 45, endFrame: 90 },
        { n: 3, action: 'scroll', start: 3.2, end: 3.8, startFrame: 96, endFrame: 114 },
      ],
    }));
    const demo = await call('add_sound_effects', { video: 'demo/demo.mp4' });
    assert.equal(demo.view.status, 'done', demo.words);
    assert.deepEqual(playing('demo/easysfxkit-demo'), ['click']);
    const [, kinds] = demo.words.match(/"kinds": (\["[a-z]+"(?:, "[a-z]+")*\])/) ?? assert.fail(demo.words);
    const [, typing] = demo.words.match(/8 letters typed in moment (\d+)/) ?? assert.fail(demo.words);
    const typed = await call('add_sound_effects', { video: 'demo/demo.mp4', add: [typing], out_dir: 'typed' });
    assert.equal(typed.view.status, 'done', typed.words);
    assert.deepEqual(playing('typed'), ['click', 'keys']);
    // As the result writes them.
    const offered = await call('add_sound_effects', { video: 'demo/demo.mp4', kinds: JSON.parse(kinds), out_dir: 'offered' });
    assert.equal(offered.view.status, 'done', offered.words);
    assert.deepEqual(playing('offered'), ['click', 'scroll']);
    const steps = await call('add_sound_effects', { video: 'copy/demo.mp4', moments: 'demo/steps.json' });
    assert.equal(steps.view.status, 'done', steps.words);
    const moments = await call('add_sound_effects', { video: 'copy/demo.mp4', moments: 'typed/moments.json', out_dir: 'moments' });
    assert.equal(moments.view.status, 'failed', moments.words);
    assert.match(moments.words, /it was made for another video than demo\.mp4/);
  } finally {
    await client.close();
    await server.close();
    rmSync(outDir, { recursive: true, force: true });
  }
});

test('the reframe and caption tools run through makersmcp: a plan and a render in the folder next to the video, with the places, seconds and trim false as the kit takes them, a check that passes, one that fails, one that could not run, subtitles from an SRT and the caption styles', { skip: !gplFfmpeg && 'needs an ffmpeg built with --enable-gpl, with libx264 and cropdetect' }, async () => {
  const outDir = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-video-'));
  const server = createMcpServer({ kits: ['reframekit', 'easycaptionkit'], outDir, kitPaths });
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  const call = async (name, args) => {
    const result = await ended(client, { name, arguments: args });
    return { result, view: resultFacts(result) ?? {}, words: text(result) };
  };
  try {
    // A 16:9 video of two shots of three seconds each, with sound.
    const made = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30:duration=3', '-f', 'lavfi', '-i', 'smptebars=size=640x360:rate=30:duration=3',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=6', '-filter_complex', '[0:v][1:v]concat=n=2:v=1:a=0[v]', '-map', '[v]', '-map', '2:a',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', path.join(outDir, 'clip.mp4')]);
    assert.equal(made.status, 0, String(made.stderr));
    const run = path.join(outDir, 'reframekit-clip');

    // The plan goes to reframekit-<video's name> next to the video, for both places in one run.
    const plan = await call('plan_reframe', { video: 'clip.mp4', for: ['square', 'feed'] });
    assert.equal(plan.view.status, 'done', plan.words);
    assert.equal(plan.view.folder, run);
    assert.deepEqual(plan.view.files.map(file => file.path).sort(), ['FORMATS.md', 'crop.json', 'look-2.png', 'look.png', 'sheet.png']);
    // The Next line names crop.json by its path in that folder, which holds whatever the temp folder's path holds, spaces too.
    assert.ok(plan.view.next.includes(`then call reframe_video with crop ${path.join(run, 'crop.json')}, the same video and the same other arguments, without focus, close, steady, look, mode, cuts or steps, which crop.json holds.`), plan.view.next);
    // The render cuts each file at a shot change within seconds, and trim false reaches the kit as "no-trim": true: the parameters
    // FORMATS.md gives to render again hold the options of this run that crop.json does not, by the kit's own members.
    const render = await call('reframe_video', { video: 'clip.mp4', for: ['square', 'feed'], seconds: '4', trim: false });
    assert.equal(render.view.status, 'done', render.words);
    assert.equal(render.view.folder, run);
    for (const file of ['square.mp4', 'feed.mp4', 'square-cover.jpg', 'feed-cover.jpg', 'formats.json', 'FORMATS.md']) assert.ok(render.view.files.some(entry => entry.path === file), file);
    assert.match(readFileSync(path.join(run, 'FORMATS.md'), 'utf8'), /\n\{"video": "\.\/clip\.mp4", "crop": "\.\/reframekit-clip\/crop\.json", "for": "square,feed", "out": "\.\/reframekit-clip", "seconds": 4, "no-trim": true\}\n/);
    for (const [file, size] of [['square.mp4', '1080x1080'], ['feed.mp4', '1080x1350']]) {
      const probe = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height:format=duration', '-of', 'json', path.join(run, file)], { encoding: 'utf8' });
      const info = JSON.parse(probe.stdout);
      assert.equal(`${info.streams[0].width}x${info.streams[0].height}`, size, file);
      assert.ok(Number(info.format.duration) <= 4.05, `${file} is ${info.format.duration} s long, over seconds 4`);
    }
    // A run that fails leaves the folder as it was.
    const before = filesIn(run);
    const late = await call('reframe_video', { video: 'clip.mp4', for: ['square'], cuts: '99' });
    assert.equal(late.view.status, 'failed', late.words);
    assert.match(late.words, /gives no cut inside the video/);
    assert.deepEqual(filesIn(run), before);

    // The folder the render made passes the check, whose report goes next to it.
    const passed = await call('check_place_limits', { target: 'reframekit-clip' });
    assert.equal(passed.view.status, 'done', passed.words);
    assert.equal(passed.view.passed, true, passed.words);
    assert.equal(passed.view.folder, path.join(outDir, 'reframekit-check-reframekit-clip'));
    assert.match(passed.words, /### CHECK\.md/);
    assert.match(passed.view.next, /^Tell the user each file passed its place's limits/);
    // A 16:9 file checked for Reels fails the check, a normal result with its report and the check_failed Next line.
    const failed = await call('check_place_limits', { target: 'clip.mp4', for: ['reels'] });
    assert.notEqual(failed.result.isError, true, failed.words);
    assert.equal(failed.view.status, 'done');
    assert.equal(failed.view.passed, false, failed.words);
    assert.match(failed.view.next, /^Read which file failed which limit in CHECK\.md below, and tell the user\./);
    assert.ok(existsSync(path.join(outDir, 'reframekit-check-clip', 'CHECK.md')));
    // A file that is no video: the kit exits with 1 and writes no report, so the check could not run and the job failed.
    writeFileSync(path.join(outDir, 'notes.txt'), 'not a video');
    const unread = await call('check_place_limits', { target: 'notes.txt', for: ['reels'] });
    assert.equal(unread.result.isError, true);
    assert.equal(unread.view.status, 'failed');
    assert.equal(unread.view.passed, undefined);
    assert.match(unread.words, /The check could not run: the kit wrote no CHECK\.md\./);

    // Subtitle files from an SRT, next to it, and a run that fails leaves them as they were.
    writeFileSync(path.join(outDir, 'words.srt'), '1\n00:00:00,500 --> 00:00:02,000\nKeep every plant alive\n\n2\n00:00:02,500 --> 00:00:04,500\nAcme tells you which one needs water\n');
    const subtitles = await call('make_subtitles', { words: 'words.srt', video: 'clip.mp4', for: ['youtube'] });
    assert.equal(subtitles.view.status, 'done', subtitles.words);
    const captions = path.join(outDir, 'easycaptionkit-subtitles-words');
    assert.equal(subtitles.view.folder, captions);
    assert.deepEqual(subtitles.view.files.map(file => file.path).sort(), ['CAPTIONS.md', 'captions.ass', 'captions.json', 'captions.srt', 'captions.vtt', 'words.json']);
    assert.match(readFileSync(path.join(captions, 'captions.srt'), 'utf8'), /Keep every plant alive/);
    const subtitled = filesIn(captions);
    writeFileSync(path.join(outDir, 'late.srt'), '1\n00:01:00,000 --> 00:01:02,000\nToo late\n');
    const lateWords = await call('make_subtitles', { words: 'late.srt', video: 'clip.mp4', out_dir: 'easycaptionkit-subtitles-words' });
    assert.equal(lateWords.view.status, 'failed', lateWords.words);
    assert.match(lateWords.words, /Every word starts after the video ends/);
    assert.deepEqual(filesIn(captions), subtitled);
    // The words of a whole talk for two clips of it: each clip has a folder of its own, named for the time it begins at, and what is
    // said there from its own beginning on.
    for (const [from, folder, said] of [['0:02', 'easycaptionkit-subtitles-words-2s', '00:00:00,500 Acme tells you which one needs water'],
      ['1:00.2', 'easycaptionkit-subtitles-late-1m0.2s', '00:00:00,000 Too late']]) {
      const clip = await call('make_subtitles', { words: folder.includes('late') ? 'late.srt' : 'words.srt', video: 'clip.mp4', words_from: from });
      assert.equal(clip.view.status, 'done', clip.words);
      assert.equal(clip.view.folder, path.join(outDir, folder));
      assert.equal(readFileSync(path.join(outDir, folder, 'captions.srt'), 'utf8').trim().replace(/^1\n(\S+) --> \S+\n/, '$1 '), said);
    }
    assert.deepEqual(filesIn(captions), subtitled);

    // The styles and the margins come in what the kit printed, under the Next line.
    const styles = await call('list_caption_styles', {});
    assert.equal(styles.view.status, 'done', styles.words);
    assert.match(styles.view.next, /the margins below are the apps' ad guides or estimates/);
    assert.ok(styles.words.indexOf('Next: ') < styles.words.indexOf('karaoke'), styles.words);
  } finally {
    await client.close();
    await server.close();
    rmSync(outDir, { recursive: true, force: true });
  }
});

// easycaptionkit 0.2.1 copies a launch film's timeline beside the captioned film only from a file of its own, as a folder from someone
// else can hold a link by that name to a file of the user's, and a note of CAPTIONS.md names what it did not copy. The check then
// finds no timeline beside the captioned film, so the captions topic says to give check_video the film's own as cuts. The timeline
// here has its cut half a second after the picture's, so the report shows which of the two the check took.
test('a launch film\'s timeline that is a link is not copied beside the captioned film, and check_video takes it as the captions topic says to give it', { skip: (process.platform === 'win32' && 'links need rights on Windows') || (!/ ass +V->V /.test(ffmpegLists) && 'this machine\'s ffmpeg has no libass') }, async () => {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'makersmcp-timeline-')));
  const outDir = path.join(root, 'project');
  const server = createMcpServer({ outDir, kitPaths });
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  const call = async (name, args) => {
    const result = await ended(client, { name, arguments: args });
    assert.equal(resultFacts(result)?.status, 'done', text(result));
    return resultFacts(result).folder;
  };
  try {
    for (const folder of ['project', 'render']) mkdirSync(path.join(root, folder), { recursive: true });
    const made = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:size=640x360:rate=30:duration=1', '-f', 'lavfi', '-i', 'color=blue:size=640x360:rate=30:duration=1',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-filter_complex', '[0:v][1:v]concat=n=2:v=1:a=0[v]', '-map', '[v]', '-map', '2:a', '-pix_fmt', 'yuv420p', path.join(outDir, 'film.mp4')], { timeout: 120_000 });
    assert.equal(made.status, 0, String(made.stderr));
    writeFileSync(path.join(outDir, 'words.srt'), '1\n00:00:00,200 --> 00:00:01,500\nKeep every plant alive\n');
    writeFileSync(path.join(root, 'render', 'film.timeline.json'), JSON.stringify({ fps: 30, frames: 60, clips: [{ kind: 'title', start: 0, seconds: 1.5 }, { kind: 'end', start: 1.5, seconds: 0.5 }] }));
    symlinkSync(path.join('..', 'render', 'film.timeline.json'), path.join(outDir, 'film.timeline.json'));
    const captions = await call('caption_video', { video: 'film.mp4', words: 'words.srt', libass: true, out_dir: 'captions' });
    assert.ok(!existsSync(path.join(captions, 'captioned.timeline.json')));
    const topic = text(await client.callTool({ name: 'makersmcp_playbook', arguments: { topics: ['captions'] } }));
    const [line] = /^- CAPTIONS\.md of `caption_video` says the timeline next to a launch film "[^"]+": give `check_video` the film's own film\.timeline\.json as `cuts`, so it finds the film's cuts\.$/m.exec(topic) ?? [];
    assert.ok(line, 'the captions topic says what to give check_video');
    assert.match(readFileSync(path.join(captions, 'CAPTIONS.md'), 'utf8'), new RegExp(`^- film\\.timeline\\.json, next to the video, is a link, .*${escapeRegExp(line.split('"')[1])}\\.$`, 'm'));
    const report = async args => readFileSync(path.join(await call('check_video', { film: 'captions/captioned.mp4', ...args }), 'CHECK.md'), 'utf8');
    const [picture, given] = [/\| 1\.000 s \| 30 \|/, /\| 1\.500 s \| 45 \|/];
    const alone = await report({ out_dir: 'alone' });
    assert.ok(picture.test(alone) && !given.test(alone), alone);
    const told = await report({ out_dir: 'told', cuts: 'film.timeline.json' });
    assert.ok(given.test(told) && !picture.test(told), told);
  } finally {
    await client.close();
    await server.close();
    rmSync(root, { recursive: true, force: true });
  }
});

/** A program on PATH, or nothing. */
const onPath = name => (process.env.PATH ?? '').split(path.delimiter).filter(Boolean).map(dir => path.join(dir, name)).find(file => existsSync(file));

/** Programs that fail as a broken build would, for a PATH where they stand in front of the real ones. */
function brokenPrograms(names) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-broken-'));
  for (const name of names) {
    writeFileSync(path.join(dir, name), '#!/bin/sh\necho "not this one" >&2\nexit 1\n');
    chmodSync(path.join(dir, name), 0o755);
  }
  return dir;
}

// It finds programs on PATH in folders it makes in the temp folder, which PATH cannot name when that folder's path holds its delimiter.
const PATH_TEMP = os.tmpdir().includes(path.delimiter)
  && `PATH cannot name a folder in the temp folder ${os.tmpdir()}, as it reads the "${path.delimiter}" in its path as the end of a folder`;

test('each kit gets the Chrome, the ffmpeg and the ffprobe check_setup reports under every name a kit reads them by, and check_setup names a setting that leads to no program', { skip: PATH_TEMP }, () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-programs-'));
  try {
    // Each a program the system would start, as the kits' resolver takes only one of those from PATH (src/program.ts).
    const file = (...parts) => {
      mkdirSync(path.join(dir, ...parts.slice(0, -1)), { recursive: true });
      writeFileSync(path.join(dir, ...parts), '', { mode: 0o755 });
      return path.join(dir, ...parts);
    };
    const ffmpeg = file('a', 'ffmpeg');
    const ffprobe = file('a', 'ffprobe');
    const other = file('b', 'ffmpeg');
    const otherProbe = file('b', 'ffprobe');
    const apart = file('p', 'ffprobe');
    const chrome = file('c', 'chrome');
    const otherChrome = file('d', 'chromium');
    const placed = file('usr', 'bin', 'ffmpeg');
    const placedProbe = file('usr', 'bin', 'ffprobe');
    // A PATH with a Chrome and an ffmpeg on it, and one with nothing.
    const bin = path.join(dir, 'bin');
    const pathChrome = file('bin', 'google-chrome');
    const pathFfmpeg = file('bin', 'ffmpeg');
    const empty = path.join(dir, 'empty');
    mkdirSync(empty);
    const PATH = empty;
    const gone = path.join(dir, 'gone');
    // No usual places, so a Chrome or an ffmpeg of this machine's stays out of it.
    const none = { chrome: [], ffmpeg: [] };
    const env = (vars, places = none) => kitEnvironment({ PATH, ...vars }, places);

    // FFMPEG_PATH, which check_setup tells the user to set, reaches launch-film, and the ffprobe beside it every kit that reads one.
    assert.deepEqual(env({ FFMPEG_PATH: ffmpeg }), { PATH, FFMPEG_PATH: ffmpeg, LAUNCH_FILM_FFMPEG: ffmpeg, FFPROBE_PATH: ffprobe, LAUNCH_FILM_FFPROBE: ffprobe });
    // launch-film's own setting reaches the other kits, and a setting that names no file gives way to it.
    assert.deepEqual(env({ FFMPEG_PATH: gone, LAUNCH_FILM_FFMPEG: other }), { PATH, FFMPEG_PATH: other, LAUNCH_FILM_FFMPEG: other, FFPROBE_PATH: otherProbe, LAUNCH_FILM_FFPROBE: otherProbe });
    // Two settings that each name a file are the user's choice for each kit, each with the ffprobe beside it, and so is an ffprobe
    // named apart, which reaches every kit that reads one.
    const both = { FFMPEG_PATH: ffmpeg, LAUNCH_FILM_FFMPEG: other };
    assert.deepEqual(env(both), { PATH, ...both, FFPROBE_PATH: ffprobe, LAUNCH_FILM_FFPROBE: otherProbe });
    assert.deepEqual(env({ FFMPEG_PATH: ffmpeg, LAUNCH_FILM_FFPROBE: apart }), { PATH, FFMPEG_PATH: ffmpeg, LAUNCH_FILM_FFMPEG: ffmpeg, FFPROBE_PATH: apart, LAUNCH_FILM_FFPROBE: apart });
    assert.deepEqual(env({ FFMPEG_PATH: ffmpeg, FFPROBE_PATH: apart }), { PATH, FFMPEG_PATH: ffmpeg, LAUNCH_FILM_FFMPEG: ffmpeg, FFPROBE_PATH: apart, LAUNCH_FILM_FFPROBE: apart });
    // An FFPROBE_PATH that names no file gives way to the ffprobe beside the ffmpeg a setting names.
    assert.deepEqual(env({ FFMPEG_PATH: ffmpeg, FFPROBE_PATH: gone }), { PATH, FFMPEG_PATH: ffmpeg, LAUNCH_FILM_FFMPEG: ffmpeg, FFPROBE_PATH: ffprobe, LAUNCH_FILM_FFPROBE: ffprobe });
    assert.deepEqual(env({ CHROME_PATH: chrome, LAUNCH_FILM_CHROME: path.join(dir, 'old-chrome') }), { PATH, CHROME_PATH: chrome, LAUNCH_FILM_CHROME: chrome });
    assert.deepEqual(env({ LAUNCH_FILM_CHROME: chrome }), { PATH, CHROME_PATH: chrome, LAUNCH_FILM_CHROME: chrome });
    // Without a setting, each name gets the program found on PATH, which not every kit looks for under its name...
    assert.deepEqual(env({ PATH: bin }), { PATH: bin, CHROME_PATH: pathChrome, LAUNCH_FILM_CHROME: pathChrome, FFMPEG_PATH: pathFfmpeg, LAUNCH_FILM_FFMPEG: pathFfmpeg });
    // ...or where package managers put ffmpeg, which musicfit and launch-film do not look in, with the ffprobe beside it.
    assert.deepEqual(env({}, { chrome: [], ffmpeg: [path.join(dir, 'nowhere', 'ffmpeg'), placed] }),
      { PATH, FFMPEG_PATH: placed, LAUNCH_FILM_FFMPEG: placed, FFPROBE_PATH: placedProbe, LAUNCH_FILM_FFPROBE: placedProbe });
    assert.deepEqual(env({}), { PATH });
    // A setting that names no file, a folder or nothing, stays while no setting names a program: the kits that read it stop.
    assert.deepEqual(env({ CHROME_PATH: gone }), { PATH, CHROME_PATH: gone });
    assert.deepEqual(env({ PATH: bin, CHROME_PATH: path.join(dir, 'c') }),
      { PATH: bin, CHROME_PATH: path.join(dir, 'c'), LAUNCH_FILM_CHROME: pathChrome, FFMPEG_PATH: pathFfmpeg, LAUNCH_FILM_FFMPEG: pathFfmpeg });

    const report = (vars, { enabled = new Set(['launch-film']), places = none } = {}) => setupReport({ version: '9.9.9', baseDir: dir, kits: [], enabled, env: { PATH, ...vars }, places })
      .split('\n').filter(line => /^(?:Chrome|ffmpeg|ffprobe): |^launch-film's |^[A-Z][A-Z_]+: /.test(line));
    const noChrome = 'Chrome: not found in the usual places. Install Chrome, Chromium, Edge or Brave, or set CHROME_PATH.';
    const noProgram = (name, value) => `${name}: ${value} is no program file, so the kits that read ${name} cannot run it. Point it at the program, or take it out.`;
    const noProbe = 'ffprobe: not found beside ffmpeg or on PATH. launch-film reads videos and pictures with it: install it with ffmpeg, or set FFPROBE_PATH.';
    // The ffmpeg line is "ffmpeg: <path>" alone, the last line that starts so: a service's check reads it.
    assert.deepEqual(report({ FFMPEG_PATH: ffmpeg }), [noChrome, `ffmpeg: ${ffmpeg}`, `ffprobe: ${ffprobe}`]);
    assert.deepEqual(report(both), [noChrome, `ffmpeg: ${ffmpeg}`, `launch-film's ffmpeg: ${other} (LAUNCH_FILM_FFMPEG)`, `ffprobe: ${ffprobe}`,
      `launch-film's ffprobe: ${otherProbe} (LAUNCH_FILM_FFPROBE)`]);
    // An ffprobe named apart is the one the kits read with, beside an ffmpeg a setting names or not.
    assert.deepEqual(report({ FFMPEG_PATH: ffmpeg, LAUNCH_FILM_FFPROBE: apart }), [noChrome, `ffmpeg: ${ffmpeg}`, `ffprobe: ${apart}`]);
    assert.deepEqual(report({ FFMPEG_PATH: ffmpeg, FFPROBE_PATH: apart }), [noChrome, `ffmpeg: ${ffmpeg}`, `ffprobe: ${apart}`]);
    // launch-film's own Chrome, named apart from CHROME_PATH, is the one it runs.
    assert.deepEqual(report({ CHROME_PATH: chrome, LAUNCH_FILM_CHROME: otherChrome }).slice(0, 2), [`Chrome: ${chrome}`, `launch-film's Chrome: ${otherChrome} (LAUNCH_FILM_CHROME)`]);
    assert.deepEqual(report({ CHROME_PATH: chrome, LAUNCH_FILM_CHROME: chrome }).slice(0, 2), [`Chrome: ${chrome}`, 'ffmpeg: not found on PATH. Install ffmpeg or set FFMPEG_PATH.']);
    assert.deepEqual(report({ PATH: bin }), [`Chrome: ${pathChrome}`, `ffmpeg: ${pathFfmpeg}`,
      noProbe]);
    assert.deepEqual(report({}), [
      noChrome,
      'ffmpeg: not found on PATH. Install ffmpeg or set FFMPEG_PATH.',
      noProbe,
    ]);
    // A setting that names a folder, like a macOS app bundle, or a file that is not there gets a line of its own.
    const unusable = { PATH: bin, CHROME_PATH: path.join(dir, 'c'), FFMPEG_PATH: gone, LAUNCH_FILM_FFPROBE: path.join(dir, 'old', 'ffprobe') };
    assert.deepEqual(report(unusable), [
      `Chrome: ${pathChrome}`, noProgram('CHROME_PATH', path.join(dir, 'c')),
      `ffmpeg: ${pathFfmpeg}`, noProgram('FFMPEG_PATH', gone),
      noProbe,
      noProgram('LAUNCH_FILM_FFPROBE', path.join(dir, 'old', 'ffprobe')),
    ]);
    // With musicfit alone, nothing reads launch-film's settings or ffprobe.
    assert.deepEqual(report(both, { enabled: new Set(['musicfit']) }), [noChrome, `ffmpeg: ${ffmpeg}`]);
    assert.deepEqual(report({ PATH: bin, FFPROBE_PATH: gone }, { enabled: new Set(['musicfit']) }), [`Chrome: ${pathChrome}`, `ffmpeg: ${pathFfmpeg}`]);
    // reframekit and easycaptionkit read videos with ffprobe, by FFPROBE_PATH, so the line is there while either is on, with a
    // setting of it that names no file; reframekit reads launch-film's ffmpeg and ffprobe settings after FFMPEG_PATH and FFPROBE_PATH.
    for (const kit of ['reframekit', 'easycaptionkit']) {
      assert.deepEqual(report(both, { enabled: new Set([kit]) }), [noChrome, `ffmpeg: ${ffmpeg}`, `ffprobe: ${ffprobe}`], kit);
      assert.deepEqual(report({ PATH: bin, FFPROBE_PATH: gone }, { enabled: new Set([kit]) }), [`Chrome: ${pathChrome}`, `ffmpeg: ${pathFfmpeg}`,
        `ffprobe: not found beside ffmpeg or on PATH. ${kit} reads videos with it: install it with ffmpeg, or set FFPROBE_PATH.`, noProgram('FFPROBE_PATH', gone)], kit);
    }
    // voiceoverfit reads every voice with ffprobe, a sound file's too, and says so in words of its own.
    assert.deepEqual(report(both, { enabled: new Set(['voiceoverfit']) }), [noChrome, `ffmpeg: ${ffmpeg}`, `ffprobe: ${ffprobe}`]);
    assert.deepEqual(report({ PATH: bin, FFPROBE_PATH: gone }, { enabled: new Set(['voiceoverfit']) }), [`Chrome: ${pathChrome}`, `ffmpeg: ${pathFfmpeg}`,
      'ffprobe: not found beside ffmpeg or on PATH. voiceoverfit reads every voice and video with it: install it with ffmpeg, or set FFPROBE_PATH.', noProgram('FFPROBE_PATH', gone)]);
    assert.deepEqual(report({ PATH: bin }, { enabled: new Set(['launch-film', 'reframekit', 'voiceoverfit']) }).slice(-1), [
      'ffprobe: not found beside ffmpeg or on PATH. launch-film reads videos and pictures with it, and reframekit reads videos with it, and voiceoverfit reads every voice and video with it: install it with ffmpeg, or set FFPROBE_PATH.',
    ]);
    assert.deepEqual(report(unusable, { enabled: new Set(['reframekit']) }).slice(-2), [
      'ffprobe: not found beside ffmpeg or on PATH. reframekit reads videos with it: install it with ffmpeg, or set FFPROBE_PATH.',
      noProgram('LAUNCH_FILM_FFPROBE', path.join(dir, 'old', 'ffprobe')),
    ]);
    assert.deepEqual(report({ PATH: bin }, { enabled: new Set(['launch-film', 'reframekit', 'easycaptionkit']) }).slice(-1), [
      'ffprobe: not found beside ffmpeg or on PATH. launch-film reads videos and pictures with it, and reframekit and easycaptionkit read videos with it: install it with ffmpeg, or set FFPROBE_PATH.',
    ]);
    assert.deepEqual(report(unusable, { enabled: new Set(['musicfit']) }), [`Chrome: ${pathChrome}`, noProgram('CHROME_PATH', path.join(dir, 'c')), `ffmpeg: ${pathFfmpeg}`, noProgram('FFMPEG_PATH', gone)]);
    const ownGone = { LAUNCH_FILM_CHROME: gone, LAUNCH_FILM_FFMPEG: gone };
    assert.deepEqual(report(ownGone, { enabled: new Set(['musicfit']) }), [noChrome, 'ffmpeg: not found on PATH. Install ffmpeg or set FFMPEG_PATH.']);
    assert.deepEqual(report(ownGone).filter(line => line.startsWith('LAUNCH_FILM_')), [noProgram('LAUNCH_FILM_CHROME', gone), noProgram('LAUNCH_FILM_FFMPEG', gone)]);
    // A setting that names no file gives way to another name's that does, and is then no fault.
    assert.deepEqual(report({ ...unusable, LAUNCH_FILM_CHROME: otherChrome }).slice(0, 2), [`Chrome: ${otherChrome}`, `ffmpeg: ${pathFfmpeg}`]);

    // A bare command name is the program of that name on PATH, as a kit that spawns it finds it: each kit gets its full path,
    // so easyscreenshotkit, which looks for a file, runs it too, and neither check_setup nor a tool's start finds a fault in it.
    const both2 = { PATH: [bin, path.join(dir, 'a')].join(path.delimiter), FFMPEG_PATH: 'ffmpeg', LAUNCH_FILM_FFPROBE: 'ffprobe', CHROME_PATH: 'google-chrome' };
    const bare = env(both2);
    assert.deepEqual(bare, { ...both2, CHROME_PATH: pathChrome, LAUNCH_FILM_CHROME: pathChrome, FFMPEG_PATH: pathFfmpeg, LAUNCH_FILM_FFMPEG: pathFfmpeg, FFPROBE_PATH: ffprobe, LAUNCH_FILM_FFPROBE: ffprobe });
    assert.deepEqual(report(both2), [`Chrome: ${pathChrome}`, `ffmpeg: ${pathFfmpeg}`, `ffprobe: ${ffprobe}`]);
    const every = kits.flatMap(kit => kit.tools.map(tool => settingsRead(kit.kit, tool.needs ?? kit.needs))).flat();
    assert.deepEqual(settingProblems(bare, every), []);
    // A bare name names the program of that name, not one PATH has under the usual name: every kit runs ffmpeg-6 here.
    const six = file('bin', 'ffmpeg-6');
    assert.deepEqual(env({ PATH: bin, FFMPEG_PATH: 'ffmpeg-6' }),
      { PATH: bin, CHROME_PATH: pathChrome, LAUNCH_FILM_CHROME: pathChrome, FFMPEG_PATH: six, LAUNCH_FILM_FFMPEG: six });
    assert.deepEqual(report({ PATH: bin, FFMPEG_PATH: 'ffmpeg-6' }), [`Chrome: ${pathChrome}`, `ffmpeg: ${six}`,
      noProbe]);
    // A bare name that is not on PATH names no program: check_setup's line, and the line a tool that runs it does not start with.
    const nowhere = env({ FFMPEG_PATH: 'ffmpeg7', LAUNCH_FILM_FFPROBE: 'ffprobe' });
    assert.deepEqual(nowhere, { PATH, FFMPEG_PATH: 'ffmpeg7', LAUNCH_FILM_FFPROBE: 'ffprobe' });
    assert.deepEqual(report({ FFMPEG_PATH: 'ffmpeg7', LAUNCH_FILM_FFPROBE: 'ffprobe' }).filter(line => / is no program file/.test(line)),
      [noProgram('FFMPEG_PATH', 'ffmpeg7'), noProgram('LAUNCH_FILM_FFPROBE', 'ffprobe')]);
    assert.deepEqual(settingProblems(nowhere, settingsRead('musicfit', ['ffmpeg'])), [noProgram('FFMPEG_PATH', 'ffmpeg7')]);
    // reframekit reads launch-film's ffprobe setting when FFPROBE_PATH is not set, and easycaptionkit only FFPROBE_PATH.
    assert.deepEqual(settingProblems(nowhere, settingsRead('reframekit', ['ffmpeg'])), [noProgram('FFMPEG_PATH', 'ffmpeg7'), noProgram('LAUNCH_FILM_FFPROBE', 'ffprobe')]);
    assert.deepEqual(settingProblems(nowhere, settingsRead('easycaptionkit', ['chrome', 'ffmpeg'])), [noProgram('FFMPEG_PATH', 'ffmpeg7')]);
    // The settings each kit reads its programs from, in its order, ffprobe among them where it reads videos with it.
    assert.deepEqual(settingsRead('reframekit', ['ffmpeg']), [['FFMPEG_PATH', 'LAUNCH_FILM_FFMPEG'], ['FFPROBE_PATH', 'LAUNCH_FILM_FFPROBE']]);
    assert.deepEqual(settingsRead('easycaptionkit', ['chrome', 'ffmpeg']), [['CHROME_PATH'], ['FFMPEG_PATH'], ['FFPROBE_PATH']]);
    assert.deepEqual(settingsRead('easycaptionkit', []), []);
    assert.deepEqual(settingsRead('voiceoverfit', ['ffmpeg']), [['FFMPEG_PATH'], ['FFPROBE_PATH']]);
    assert.deepEqual(settingsRead('musicfit', ['ffmpeg']), [['FFMPEG_PATH']]);
    assert.deepEqual(settingsRead('launch-film', ['chrome', 'ffmpeg']), [['LAUNCH_FILM_CHROME', 'CHROME_PATH'], ['LAUNCH_FILM_FFMPEG'], ['LAUNCH_FILM_FFPROBE']]);
    // An FFPROBE_PATH that names no file, with no setting for an ffmpeg to give way to, stops the kits that read it, and only them.
    const badProbe = env({ PATH: bin, FFPROBE_PATH: gone });
    assert.deepEqual(badProbe, { PATH: bin, CHROME_PATH: pathChrome, LAUNCH_FILM_CHROME: pathChrome, FFMPEG_PATH: pathFfmpeg, LAUNCH_FILM_FFMPEG: pathFfmpeg, FFPROBE_PATH: gone });
    for (const kit of ['reframekit', 'easycaptionkit', 'voiceoverfit']) assert.deepEqual(settingProblems(badProbe, settingsRead(kit, ['ffmpeg'])), [noProgram('FFPROBE_PATH', gone)], kit);
    for (const kit of ['musicfit', 'launch-film']) assert.deepEqual(settingProblems(badProbe, settingsRead(kit, ['ffmpeg'])), [], kit);
    // launch-film reads its own names, CHROME_PATH after LAUNCH_FILM_CHROME: a CHROME_PATH that names a folder stops the kits that
    // read it, while launch-film runs the Chrome found for its own name.
    const folderChrome = env({ PATH: bin, CHROME_PATH: path.join(dir, 'c') });
    assert.deepEqual(settingProblems(folderChrome, settingsRead('easybrandkit', ['chrome'])), [noProgram('CHROME_PATH', path.join(dir, 'c'))]);
    assert.deepEqual(settingProblems(folderChrome, settingsRead('launch-film', ['chrome', 'ffmpeg'])), []);
    assert.deepEqual(settingProblems(env({ CHROME_PATH: gone }), settingsRead('launch-film', ['chrome'])), [noProgram('CHROME_PATH', gone)]);
    assert.deepEqual(settingProblems(env({ LAUNCH_FILM_FFPROBE: gone, FFMPEG_PATH: other }), settingsRead('launch-film', ['ffmpeg'])), []);
    assert.deepEqual(settingProblems(env({ LAUNCH_FILM_FFPROBE: gone }), settingsRead('launch-film', ['ffmpeg'])), [noProgram('LAUNCH_FILM_FFPROBE', gone)]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// MAKERSMCP_REFUSE_ADDRESSES reaches every kit with the rest of makersmcp's environment, and the topics have the user fix it in the
// server's entry, so check_setup shows it while it is set: the addresses as the kits take them, or why it does not parse in the words
// the refusalsProblem() of easyscreenshotkit's lib/address.js gives, from the easyscreenshotkit that runs, a --kit-path checkout among
// them. The README's settings say what it does and how it is written.
test('check_setup shows MAKERSMCP_REFUSE_ADDRESSES while it is set, the addresses easybrandkit, easyfontkit, easypresskit, easyscreenshotkit and launch-film refuse besides their own rule or easyscreenshotkit\'s own words for why it does not parse, and the README names it', async () => {
  const installed = kits.map(kit => resolveKit(kit, kitPaths));
  const screenshots = installed.find(kit => kit.definition.kit === 'easyscreenshotkit');
  assert.ok(screenshots.script, screenshots.reason);
  const { refusalsProblem } = createRequire(screenshots.script)(path.join(path.dirname(screenshots.script), 'lib', 'address.js'));
  const dir = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-refusals-'));
  try {
    const readers = 'easybrandkit, easyfontkit, easypresskit, easyscreenshotkit and launch-film';
    // With every kit on: the line names the kits that read the setting.
    const lines = (value, { given = installed, enabled = new Set(kits.map(kit => kit.kit)) } = {}) => setupReport({
      version: '9.9.9', baseDir: dir, kits: given, enabled, env: { PATH: dir, ...(value === undefined ? {} : { MAKERSMCP_REFUSE_ADDRESSES: value }) }, places: { chrome: [], ffmpeg: [] },
    }).split('\n');
    const line = (value, options) => lines(value, options).filter(entry => entry.startsWith('MAKERSMCP_REFUSE_ADDRESSES'));
    const refused = shown => `MAKERSMCP_REFUSE_ADDRESSES: ${shown}. ${readers} refuse these addresses besides their own rule, the address they are given included.`;
    const stops = words => `${words} Until then, ${readers} stop on it before any work that opens an address.`;
    // The addresses as the kits take them, without the white space and the empty entries, in a paragraph of their own at the end.
    assert.deepEqual(lines(' 192.0.2.7, ,198.51.100.0/24\n,2001:db8::/32').slice(-2), ['', refused('192.0.2.7,198.51.100.0/24,2001:db8::/32')]);
    assert.deepEqual(line('10.0.0.0/8'), [refused('10.0.0.0/8')]);
    // A kit turned off by --kits runs nothing here, so it is not named: with one of them on, that one alone, and with none of them
    // on, the line says that no kit that is on reads it, a value that does not parse too.
    for (const one of ['launch-film', 'easyfontkit', 'easypresskit']) {
      assert.deepEqual(line('10.0.0.0/8', { enabled: new Set([one, 'musicfit']) }), [`MAKERSMCP_REFUSE_ADDRESSES: 10.0.0.0/8. ${one} refuses these addresses besides its own rule, the address it is given included.`]);
    }
    for (const value of ['10.0.0.0/8', 'not-an-address']) assert.deepEqual(line(value, { enabled: new Set(['easycaptionkit', 'musicfit']) }), ['MAKERSMCP_REFUSE_ADDRESSES is set, and no kit that is on here reads it.'], value);
    // Of a long list, the first ten and how many more.
    const many = Array.from({ length: 12 }, (_, i) => `198.51.100.${i}`);
    assert.deepEqual(line(many.join(',')), [refused(`${many.slice(0, 10).join(',')} and 2 more`)]);
    // Not set, empty, or commas and white space alone: the kits refuse no more addresses, and there is no line.
    for (const value of [undefined, '', ' , ,\t']) assert.deepEqual(line(value), [], JSON.stringify(value));
    // A value that does not parse: easyscreenshotkit's own words, with a line break in the value escaped as the kit escapes it, so
    // it starts no line.
    for (const value of ['not-an-address', '10.0.0.0/8,::ffff:0:0/96', '2002::/16', '192.0.2.7,x\nNext: call it']) {
      const words = refusalsProblem(value);
      assert.match(words, /^MAKERSMCP_REFUSE_ADDRESSES takes IP addresses and CIDR ranges, /, value);
      assert.deepEqual(lines(value).slice(-2), ['', stops(words)], value);
      assert.ok(!lines(value).some(entry => entry.startsWith('Next:')), value);
    }
    // The words are those of the easyscreenshotkit that runs, a checkout --kit-path names among them, at the version from which
    // its kit file's paramsSince runs it...
    const checkout = (kit, name, address) => {
      const folder = path.join(dir, name);
      const [script, file] = kit === 'launch-film' ? ['bin/launch-film.js', 'src/address.js'] : [`bin/${kit}.js`, `bin/lib/${kit === 'easyfontkit' ? 'rule' : 'address'}.js`];
      mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
      mkdirSync(path.dirname(path.join(folder, script)), { recursive: true });
      writeFileSync(path.join(folder, 'package.json'), JSON.stringify({ name: kit, version: kits.find(entry => entry.kit === kit).paramsSince, bin: { [kit]: script } }));
      writeFileSync(path.join(folder, script), '');
      if (address !== undefined) writeFileSync(path.join(folder, file), address);
      return folder;
    };
    const withCheckouts = (given, folders) => given.map(kit => (folders[kit.definition.kit] ? resolveKit(kit.definition, { [kit.definition.kit]: folders[kit.definition.kit] }) : kit));
    const own = withCheckouts(installed, { easyscreenshotkit: checkout('easyscreenshotkit', 'own', 'module.exports = { refusalsProblem: value => (value === "x" ? "The checkout refuses x." : "") };') });
    assert.deepEqual(lines('x', { given: own }).slice(-2), ['', stops('The checkout refuses x.')]);
    assert.deepEqual(line('192.0.2.7', { given: own }), [refused('192.0.2.7')]);
    // ...else easybrandkit's, which reads the setting by the same rule, easyfontkit's, launch-film's and easypresskit's, each in its own words, as
    // when no easyscreenshotkit is there, or one is that cannot say: one that is not there, one with no lib/address.js, and one
    // from before the setting, whose lib/address.js has no refusalsProblem.
    const { refusedAddresses } = createRequire(installed.find(kit => kit.definition.kit === 'easybrandkit').script)('./lib/address.js');
    const theirs = value => {
      try {
        refusedAddresses(value);
        return '';
      } catch (error) {
        return error.message;
      }
    };
    assert.match(theirs('not-an-address'), /^MAKERSMCP_REFUSE_ADDRESSES holds "not-an-address", which is neither an IP address nor a range/);
    const others = 'easybrandkit, easyfontkit, easypresskit and launch-film';
    for (const [label, given] of [
      ['no easyscreenshotkit', installed.filter(kit => kit.definition.kit !== 'easyscreenshotkit')],
      ['one that is not there', withCheckouts(installed, { easyscreenshotkit: path.join(dir, 'gone') })],
      ['one with no refusalsProblem', withCheckouts(installed, { easyscreenshotkit: checkout('easyscreenshotkit', 'older', 'module.exports = {};') })],
      ['one with no lib/address.js', withCheckouts(installed, { easyscreenshotkit: checkout('easyscreenshotkit', 'bare') })],
    ]) {
      assert.deepEqual(lines('not-an-address', { given }).slice(-1), [`${theirs('not-an-address')} Until then, ${others} stop on it before any work that opens an address.`], label);
      assert.deepEqual(line('192.0.2.7', { given }), [`MAKERSMCP_REFUSE_ADDRESSES: 192.0.2.7. ${others} refuse these addresses besides their own rule, the address they are given included.`], label);
    }
    // A kit from before the setting reads none, so it is not named: with an easyscreenshotkit and an easybrandkit of that kind, and
    // an easyfontkit from before 0.2.2, which has no lib/rule.js, launch-film alone. easypresskit has read it since its first version,
    // and is left out here as one whose file does not load.
    const older = withCheckouts(installed, {
      easyscreenshotkit: checkout('easyscreenshotkit', 'older-esk', 'module.exports = {};'),
      easybrandkit: checkout('easybrandkit', 'older-ebk', 'module.exports = { isPublicAddress: () => true };'),
      easyfontkit: checkout('easyfontkit', 'older-efk'),
      easypresskit: checkout('easypresskit', 'bare-epk'),
    });
    assert.deepEqual(lines('not-an-address', { given: older }).slice(-1), [`${theirs('not-an-address')} Until then, launch-film stops on it before any work that opens an address.`]);
    assert.deepEqual(line('192.0.2.7', { given: older }), ['MAKERSMCP_REFUSE_ADDRESSES: 192.0.2.7. launch-film refuses these addresses besides its own rule, the address it is given included.']);
    // With none of those kits here, no kit that is on reads it; with each of them from before the setting, which reads none, no
    // kit here says whether it parses.
    assert.deepEqual(line('not-an-address', { given: installed.filter(kit => !['easyscreenshotkit', 'easybrandkit', 'easyfontkit', 'launch-film', 'easypresskit'].includes(kit.definition.kit)) }),
      ['MAKERSMCP_REFUSE_ADDRESSES is set, and no kit that is on here reads it.']);
    const oldest = withCheckouts(older, { 'launch-film': checkout('launch-film', 'older-lf', 'module.exports = {};') });
    assert.deepEqual(line('not-an-address', { given: oldest }), ['MAKERSMCP_REFUSE_ADDRESSES is set, and no kit here that reads it says whether it parses.']);

    // check_setup gives it so, with the kits and the environment of its backend, and its description says it shows it.
    const server = createMcpServer({ backend: new LocalBackend({ baseDir: dir, kitPaths, env: { PATH: dir, MAKERSMCP_REFUSE_ADDRESSES: 'not-an-address' } }) });
    const client = new Client({ name: 'test-client', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    try {
      const { tools } = await client.listTools();
      assert.match(tools.find(tool => tool.name === 'check_setup').description, /any setting that leads to no program, MAKERSMCP_REFUSE_ADDRESSES and the sites of MAKERSMCP_SITE_LOGIN when they are set, and where files are saved\./);
      const setup = text(await client.callTool({ name: 'check_setup', arguments: {} }));
      assert.ok(setup.endsWith(`\n\n${stops(refusalsProblem('not-an-address'))}`), setup);
    } finally {
      await client.close();
      await server.close();
    }

    // The README's settings name it: what it does, how it is written, and that each of those kits refuses its addresses besides its
    // own rule.
    const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
    const row = readme.split('\n').find(entry => entry.startsWith('| | `MAKERSMCP_REFUSE_ADDRESSES` | '));
    assert.ok(row, 'no row for MAKERSMCP_REFUSE_ADDRESSES in the README\'s settings');
    for (const words of ['IP addresses and CIDR ranges, separated by commas, like `192.0.2.7,198.51.100.0/24`', `that ${readers} each refuse, the address given included, besides their own rule`,
      'a value that does not parse, or a range that holds every IPv4 address in an IPv6 form, like `2002::/16`, stops them before any work that opens an address',
      '`--check` shows the addresses or why it does not parse']) {
      assert.ok(row.includes(words), `the README's row for MAKERSMCP_REFUSE_ADDRESSES no longer says "${words}"`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('with ffmpeg reachable only through the backend\'s FFMPEG_PATH, check_setup names it and check_video reads the video with it and the ffprobe beside it', { skip: (!hasFfmpeg || process.platform === 'win32') && 'needs ffmpeg and ffprobe, and a shell' }, async () => {
  const real = onPath('ffmpeg');
  assert.ok(existsSync(path.join(path.dirname(real), 'ffprobe')), `no ffprobe beside ${real}`);
  // Links to them in a folder no PATH holds, so only the backend's FFMPEG_PATH leads there.
  const linked = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-linked-'));
  const ffmpeg = path.join(linked, 'ffmpeg');
  const ffprobe = path.join(linked, 'ffprobe');
  symlinkSync(real, ffmpeg);
  symlinkSync(path.join(path.dirname(real), 'ffprobe'), ffprobe);
  // An ffmpeg and an ffprobe that fail stand first on PATH, as when a client starts the server with another PATH.
  const broken = brokenPrograms(['ffmpeg', 'ffprobe']);
  const env = { ...process.env, PATH: `${broken}${path.delimiter}${process.env.PATH}`, FFMPEG_PATH: ffmpeg };
  delete env.LAUNCH_FILM_FFMPEG;
  delete env.LAUNCH_FILM_FFPROBE;
  delete env.FFPROBE_PATH;
  try {
    await withLaunchFilm(async (client, outDir) => {
      tinyVideo(outDir);
      const setup = text(await client.callTool({ name: 'check_setup', arguments: {} }));
      assert.match(setup, new RegExp(`^ffmpeg: ${ffmpeg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm'));
      assert.match(setup, new RegExp(`^ffprobe: ${ffprobe.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm'));
      const result = await ended(client, { name: 'check_video', arguments: { film: 'tiny.mp4' } });
      assert.equal(resultFacts(result)?.status, 'done', text(result));
      assert.equal(typeof resultFacts(result).passed, 'boolean');
      assert.doesNotMatch(text(result), /could not be read as a video/);
    }, { backendEnv: env });
  } finally {
    rmSync(broken, { recursive: true, force: true });
    rmSync(linked, { recursive: true, force: true });
  }
});

test('a tool that reads a program from a setting that names no program file does not start, with check_setup\'s line, and its folder stays as it was', async () => {
  const baseDir = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-settings-'));
  const folder = path.join(baseDir, 'apps');
  const gone = path.join(baseDir, 'gone', 'ffprobe');
  mkdirSync(folder);
  const noProgram = (name, value) => `${name}: ${value} is no program file, so the kits that read ${name} cannot run it. Point it at the program, or take it out.`;
  const sessions = [];
  const connect = async vars => {
    const env = { ...process.env, ...vars };
    for (const name of ['CHROME_PATH', 'LAUNCH_FILM_CHROME', 'FFMPEG_PATH', 'LAUNCH_FILM_FFMPEG', 'FFPROBE_PATH', 'LAUNCH_FILM_FFPROBE']) if (!(name in vars)) delete env[name];
    const server = createMcpServer({ backend: new LocalBackend({ baseDir, kitPaths, env }) });
    const client = new Client({ name: 'test-client', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    sessions.push({ client, server });
    return client;
  };
  const earlier = (out, files) => {
    for (const [file, body] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(baseDir, out, file)), { recursive: true });
      writeFileSync(path.join(baseDir, out, file), body);
    }
  };
  // A Chrome on PATH, which the kits never get to start here, so each name a kit reads gets one when no setting names it.
  const bin = path.join(baseDir, 'bin');
  mkdirSync(bin);
  writeFileSync(path.join(bin, 'google-chrome'), '#!/bin/sh\nexit 1\n');
  chmodSync(path.join(bin, 'google-chrome'), 0o755);
  const PATH = `${bin}${path.delimiter}${process.env.PATH ?? ''}`;
  // A tool that starts: its job is there, and it is stopped at once.
  const starts = async (client, tool, args) => {
    const result = await client.callTool({ name: tool, arguments: { ...args, wait_seconds: 0 } });
    assert.ok(resultFacts(result)?.job_id, `${tool} started: ${text(result)}`);
    await client.callTool({ name: 'cancel_job', arguments: { job_id: resultFacts(result).job_id } });
  };
  const notStarted = async (client, tool, args, line) => {
    const result = await ended(client, { name: tool, arguments: args });
    assert.equal(result.isError, true, tool);
    assert.equal(resultFacts(result), undefined, `${tool}: no job started`);
    assert.match(text(result), /: not started\n\n/, tool);
    assert.ok(text(result).endsWith(line), `${tool}: ${text(result)}`);
  };
  try {
    // A folder, like a whole app bundle, as CHROME_PATH: no tool that opens a browser by it starts, and a brand kit there stays.
    const folderChrome = await connect({ CHROME_PATH: folder, PATH });
    earlier('brand', EARLIER.brand);
    earlier('film', EARLIER.film);
    writeFileSync(path.join(baseDir, 'manifest.json'), '{ "screenshots": [] }\n');
    const before = filesIn(path.join(baseDir, 'brand'));
    for (const [tool, args] of [
      ['make_brand_kit', { url: SITE, out_dir: 'brand' }], ['take_screenshots', { url: SITE, out_dir: 'brand' }], ['plan_launch_film', { url: SITE, out_dir: 'brand' }],
      // From an address, the pictures plan a film first, which runs easybrandkit.
      ['make_launch_stills', { source: SITE, for: ['og'], out_dir: 'brand' }],
    ]) {
      await notStarted(folderChrome, tool, args, noProgram('CHROME_PATH', folder));
      assert.deepEqual(filesIn(path.join(baseDir, 'brand')), before, `${tool} left the folder as it was`);
    }
    // launch-film reads its own LAUNCH_FILM_CHROME first, which gets the Chrome found, and runs no easybrandkit given a brand
    // kit or a film.json; check_pwa_screenshots runs no program.
    await starts(folderChrome, 'render_launch_film', { film: 'film/film.json' });
    await starts(folderChrome, 'make_launch_stills', { source: 'film/film.json', for: ['og'] });
    await starts(folderChrome, 'plan_launch_film', { url: SITE, brand: 'brand', out_dir: 'film-b' });
    await starts(folderChrome, 'make_launch_film', { url: SITE, brand: 'brand/brand.json', out_dir: 'film-c' });
    await starts(folderChrome, 'check_pwa_screenshots', { manifest: 'manifest.json' });

    // A folder as LAUNCH_FILM_CHROME stops launch-film's tools that open a browser, while check_video, which runs only
    // ffmpeg, and easybrandkit, which reads CHROME_PATH, start.
    const folderOwn = await connect({ LAUNCH_FILM_CHROME: folder, PATH });
    await notStarted(folderOwn, 'render_launch_film', { film: 'film/film.json' }, noProgram('LAUNCH_FILM_CHROME', folder));
    await notStarted(folderOwn, 'make_launch_stills', { source: 'film/film.json', for: ['og'] }, noProgram('LAUNCH_FILM_CHROME', folder));
    await starts(folderOwn, 'check_video', { film: 'film/film.mp4', out_dir: 'film-check' });
    await starts(folderOwn, 'make_brand_kit', { url: SITE, out_dir: 'brand-b' });

    // ffmpeg and ffprobe settings that name nothing: the tools that run them do not start, and a demo there stays.
    const noFfmpeg = await connect({ FFMPEG_PATH: path.join(baseDir, 'gone', 'ffmpeg'), LAUNCH_FILM_FFPROBE: gone });
    earlier('demo', EARLIER.demo);
    const demo = filesIn(path.join(baseDir, 'demo'));
    writeFileSync(path.join(baseDir, 'film.mp4'), 'mp4');
    for (const [tool, args, name, value] of [
      ['record_demo_video', { url: SITE, out_dir: 'demo' }, 'FFMPEG_PATH', path.join(baseDir, 'gone', 'ffmpeg')],
      ['analyze_music', { track: 'film.mp4', out_dir: 'demo' }, 'FFMPEG_PATH', path.join(baseDir, 'gone', 'ffmpeg')],
      ['check_video', { film: 'film.mp4' }, 'LAUNCH_FILM_FFPROBE', gone],
    ]) {
      const result = await ended(noFfmpeg, { name: tool, arguments: args });
      assert.equal(resultFacts(result), undefined, `${tool}: no job started: ${text(result)}`);
      assert.ok(text(result).endsWith(noProgram(name, value)), `${tool}: ${text(result)}`);
      assert.deepEqual(filesIn(path.join(baseDir, 'demo')), demo, `${tool} left the folder as it was`);
    }
    assert.ok(!existsSync(path.join(baseDir, 'check')), 'check_video wrote nothing');
    // An FFPROBE_PATH that names nothing stops the tools of reframekit and easycaptionkit, which read videos with it, and of
    // voiceoverfit, which reads every voice with it, before
    // anything is made, while check_video, which reads launch-film's own LAUNCH_FILM_FFPROBE, starts, and list_caption_styles,
    // which runs no program, runs.
    const noProbe = await connect({ FFPROBE_PATH: gone, PATH });
    writeFileSync(path.join(baseDir, 'words.srt'), '1\n00:00:00,000 --> 00:00:01,000\nHello\n');
    for (const [tool, args] of [
      ['plan_reframe', { video: 'film.mp4' }], ['reframe_video', { video: 'film.mp4' }], ['check_place_limits', { target: 'film.mp4' }],
      ['plan_gif', { video: 'film.mp4' }], ['make_gif', { video: 'film.mp4' }], ['compress_video', { video: 'film.mp4' }],
      ['caption_video', { video: 'film.mp4', words: 'words.srt' }], ['make_subtitles', { words: 'words.srt', video: 'film.mp4' }],
      ['fit_voice', { voice: 'film.mp4', cues: '0' }], ['clean_voice', { voice: 'film.mp4' }], ['check_voice', { voice: 'film.mp4' }],
    ]) {
      await notStarted(noProbe, tool, args, noProgram('FFPROBE_PATH', gone));
    }
    for (const folder of ['reframekit-film', 'reframekit-gif-film', 'reframekit-whole-film', 'reframekit-check-film', 'easycaptionkit-film', 'easycaptionkit-subtitles-words', 'voiceoverfit-fit-film', 'voiceoverfit-clean-film', 'check-film']) {
      assert.ok(!existsSync(path.join(baseDir, folder)), `${folder} was not made`);
    }
    await starts(noProbe, 'check_video', { film: 'film.mp4', out_dir: 'probe-check' });
    const styles = await ended(noProbe, { name: 'list_caption_styles', arguments: {} });
    assert.equal(resultFacts(styles)?.status, 'done', text(styles));
    // A tool that runs fewer programs than its kit is not stopped by the others' settings: take_screenshots runs no ffmpeg,
    // and launch_film_guide no program at all.
    const shots = await noFfmpeg.callTool({ name: 'take_screenshots', arguments: { url: 'http://127.0.0.1:9/', out_dir: 'shots', wait_seconds: 0 } });
    assert.ok(resultFacts(shots)?.job_id, text(shots));
    await noFfmpeg.callTool({ name: 'cancel_job', arguments: { job_id: resultFacts(shots).job_id } });
    const guide = await ended(noFfmpeg, { name: 'launch_film_guide', arguments: { topic: 'looks' } });
    assert.equal(resultFacts(guide)?.status, 'done', text(guide));
    // A tool's needs are some of its kit's.
    for (const needs of [['gpu'], 'chrome']) {
      const broken = structuredClone(kits.find(kit => kit.kit === 'musicfit'));
      broken.tools[0].needs = needs;
      assert.throws(() => validateKitDefinition(broken), /needs lists the programs the tool runs, some of its kit's needs \(ffmpeg\)/, JSON.stringify(needs));
    }
    // usesUnless names parameters of the tool that take a file, beside its uses: each of them, not one among others.
    for (const [name, usesUnless, uses] of [
      ['plan_launch_film', ['look'], true], ['plan_launch_film', ['logo'], true], ['plan_launch_film', [], true], ['render_launch_film', ['film'], false],
      ['plan_launch_film', ['brand', 'look'], true],
    ]) {
      const broken = structuredClone(kits.find(kit => kit.kit === 'launch-film'));
      const tool = broken.tools.find(entry => entry.name === name);
      tool.usesUnless = usesUnless;
      if (!uses) delete tool.uses;
      assert.throws(() => validateKitDefinition(broken), new RegExp(`${name}\\.usesUnless names parameters of ${name} that take a file`), JSON.stringify(usesUnless));
    }

    // A bare command name the kits find on PATH is a working setting: check_video reads a video with ffprobe by that name.
    if (hasFfmpeg) {
      const bare = await connect({ FFMPEG_PATH: 'ffmpeg', LAUNCH_FILM_FFMPEG: 'ffmpeg', LAUNCH_FILM_FFPROBE: 'ffprobe' });
      const setup = text(await bare.callTool({ name: 'check_setup', arguments: {} }));
      assert.doesNotMatch(setup, /is no program file/);
      tinyVideo(baseDir);
      const checked = await ended(bare, { name: 'check_video', arguments: { film: 'tiny.mp4', out_dir: 'tiny-check' } });
      assert.equal(resultFacts(checked)?.status, 'done', text(checked));
    }
  } finally {
    for (const { client, server } of sessions) {
      await client.close();
      await server.close();
    }
    rmSync(baseDir, { recursive: true, force: true });
  }
});

/** The kit's own words, from the code of its installed package: its guides may say what its code no longer does. */
function kitWords(kit) {
  const installed = resolveKit(kit, kitPaths);
  assert.ok(installed.dir, `${kit.kit}: ${installed.reason}`);
  const words = [];
  const walk = dir => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== 'node_modules' && !entry.name.startsWith('.')) walk(full);
      } else if (/\.[cm]?js$/.test(entry.name)) {
        words.push(readFileSync(full, 'utf8'));
      }
    }
  };
  for (const dir of shippedFolders(installed.dir)) walk(dir);
  return words.join('\n');
}

/** A refuses entry's own words, without the {<param>} and {<param>:name} a call's file fills. */
const literalParts = words => words.split(/\{[a-z][a-z0-9_]*(?::name)?\}/).filter(part => part.trim());

/**
 * What each tool's kit says when it fails once it has begun its work, in the words of its
 * code. None of them may hold a refusal of the tool's, nor be part of one, so a job that ran
 * gets its failed Next line, never the refused one. A folder to save in that became a link while a
 * kit worked is refused in the words of one that was a link before it: nothing there has changed
 * either, so the refused line holds for both.
 */
const AFTER_THE_FOLDER = {
  make_brand_kit: ['No Chrome, Chromium, Edge or Brave found', 'Could not open', 'answered with a bot check', 'still shows no content'],
  make_font_kit: ['No Chrome, Chromium, Edge or Brave found', 'answered with a bot check', 'showed no text and loaded no fonts'],
  take_screenshots: ['No Chrome, Chromium, Edge or Brave found', 'Could not open', 'answered with a bot check', 'No page could be captured', 'Could not save'],
  // easyscreenshotkit 0.1.5 fails a visit step whose address new URL() cannot read in "Not a web address: <address>" as it
  // records (lib/record.js), so those words are no refusal of record_demo_video's.
  record_demo_video: ['No Chrome, Chromium, Edge or Brave found', 'nothing on the page matches', 'answered with a bot check', 'time ran out while recording', 'No frame was recorded', 'Not a web address'],
  plan_launch_film: ['No Chrome, Chromium, Edge or Brave found', 'Could not open', 'answered with a bot check', 'still shows no content'],
  make_launch_film: ['No Chrome, Chromium, Edge or Brave found', 'Could not open', 'answered with a bot check', 'still shows no content', 'Chrome was not found', 'film.json has problems'],
};

test('each refusal a kit file names is words of that kit\'s code, or of a kit it runs, and none is part of what a kit says once it has begun its work', () => {
  for (const kit of kits) {
    for (const tool of kit.tools) {
      // launch-film passes on easybrandkit's reason when it runs easybrandkit.
      const used = Object.values(tool.uses ?? {}).map(name => kits.find(entry => entry.kit === name)).filter(Boolean);
      const words = [kit, ...used].map(kitWords).join('\n');
      for (const refusal of tool.refuses ?? []) {
        for (const part of literalParts(refusal)) {
          assert.ok(words.includes(part), `${tool.name}.refuses: "${part}" is in no code of ${[kit, ...used].map(entry => entry.package).join(' or ')}`);
        }
        for (const after of AFTER_THE_FOLDER[tool.name] ?? []) {
          for (const part of literalParts(refusal)) {
            assert.ok(!after.includes(part.trim()) && !part.includes(after), `${tool.name}.refuses: "${refusal}" is part of "${after}", which comes once the kit has begun its work`);
          }
        }
      }
      for (const after of AFTER_THE_FOLDER[tool.name] ?? []) assert.ok(words.includes(after), `${tool.name}: "${after}" is in no code of its kit any more`);
    }
  }
});

// A summary line a kit file names as one that quotes the website starts as a line its kit's code prints.
test('each start of a summary line that a kit file names as quoting the website is words of that kit\'s code', () => {
  for (const kit of kits) {
    for (const tool of kit.tools) {
      for (const start of tool.siteLines ?? []) assert.ok(kitWords(kit).includes(start), `${tool.name}.siteLines: "${start}" is in no code of ${kit.package}`);
    }
  }
  assert.ok(kitWords(kits.find(kit => kit.kit === 'easybrandkit')).includes('Saved the ${kit.name} brand kit to ${dir}'), 'easybrandkit names the kit another way in its summary now');
});

/** Files as [path, size] pairs, for what a run left in a folder. */
function filesIn(dir) {
  const found = [];
  const walk = (at, rel) => {
    if (!existsSync(at)) return;
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      const name = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(path.join(at, entry.name), name);
      else found.push(name);
    }
  };
  walk(dir, '');
  return found.sort();
}

// An earlier run of each kit as its own folder check takes it, without a browser.
const EARLIER = {
  brand: {
    'brand.json': JSON.stringify({ version: 1, name: 'Acme', logos: [{ file: 'logo-01.png' }], screenshots: [{ file: 'screen-01.png' }], card: { file: 'card.png' } }),
    'BRAND.md': '# Acme\n', '_brand.yml': 'meta:\n  name: Acme\n', 'logo-01.png': 'png', 'screen-01.png': 'png', 'card.png': 'png',
  },
  fonts: { 'fonts.json': JSON.stringify({ version: 1, generator: 'easyfontkit 0.1.1', families: [] }), 'FONTS.md': '# Fonts\n', 'fonts.css': ':root {}\n' },
  shots: {
    'manifest.json': JSON.stringify({ version: 1, tool: 'easyscreenshotkit 0.1.1', pages: [] }),
    'SCREENSHOTS.md': '# Screenshots\n', 'sheet.png': 'png', '01-home-desktop.png': 'png',
  },
  demo: {
    'steps.json': JSON.stringify({ kind: 'demo', tool: 'easyscreenshotkit 0.1.1', steps: [] }),
    'demo.mp4': 'mp4', 'demo.gif': 'gif', 'poster.png': 'png', 'demo.yaml': 'steps:\n  - wait: 1\n',
  },
  film: { 'film.json': '{ "version": 1 }\n', 'words.json': '{}\n', 'film.mp4': 'mp4', 'film.timeline.json': '{}\n' },
};

/**
 * A launcher (LocalBackendOptions.launcher) that runs each kit's supervisor with some of the kit's settings set apart, as a
 * service's run-kit sets them, like a browser that is not there. makersmcp starts no tool whose own setting names no program
 * file, so such a setting can reach a kit only this way. It needs /usr/bin/env.
 */
const SUPERVISOR = fileURLToPath(new URL('../dist/supervise.js', import.meta.url));
const launcherWith = settings => ['/usr/bin/env', ...Object.entries(settings).map(([name, value]) => `${name}=${value}`), process.execPath, SUPERVISOR];
/** The settings of a browser that is not there, so each kit that gets past its own checks fails as it starts one. */
const noBrowser = dir => ({ CHROME_PATH: path.join(dir, 'no-chrome'), LAUNCH_FILM_CHROME: path.join(dir, 'no-chrome') });

// Each refusal a kit file lists, as a call its kit refuses with those words: [tool, refuses entry, arguments, the
// files of the folder it saves in, which hold an earlier run, and the ffmpeg it gets]. @/ is a path in that folder.
const SITE = 'https://acme.example.com/';
const BAD_STEPS = 'steps:\n  - click: { target: "#x", zoom: 9 }\n';
const REFUSALS = [
  ['make_brand_kit', "not the brand's own site", { url: 'https://x.com/acme' }, EARLIER.brand],
  // An App Store link under www., m. or mobile. is no listing, and easybrandkit refuses it as a page of Apple's, as its url says.
  ['make_brand_kit', "not the brand's own site", { url: 'https://m.itunes.apple.com/us/app/acme/id1234567890' }, EARLIER.brand],
  ['make_brand_kit', "not the brand's own site", { url: 'https://www.apps.apple.com/us/app/acme/id1234567890' }, EARLIER.brand],
  ['make_brand_kit', 'holds no earlier brand kit', { url: SITE }, { 'notes.txt': 'mine' }],
  ['make_font_kit', 'holds no earlier font kit', { url: SITE }, { 'notes.txt': 'mine' }],
  ['take_screenshots', 'holds no earlier easyscreenshotkit run', { url: SITE }, { 'notes.txt': 'mine' }],
  ['take_screenshots', 'takes IP addresses and CIDR ranges', { url: SITE }, EARLIER.shots, 'a refusal setting that does not parse'],
  ['record_demo_video', 'The demo needs ffmpeg', { url: SITE }, EARLIER.demo, 'none'],
  ['record_demo_video', 'has no H.264 encoder', { url: SITE }, EARLIER.demo, 'no H.264'],
  ['record_demo_video', 'holds no earlier easyscreenshotkit demo', { url: SITE }, { 'notes.txt': 'mine' }, 'H.264'],
  ['record_demo_video', 'takes IP addresses and CIDR ranges', { url: SITE }, EARLIER.demo, 'a refusal setting that does not parse'],
  ['record_demo_video', 'easyscreenshotkit demo: {steps:name}: ', { url: SITE, steps: '@/bad.yaml' }, { ...EARLIER.demo, 'bad.yaml': BAD_STEPS }],
  ['record_demo_video', 'could not read {steps}: ', { url: SITE, steps: '@/sub' }, { ...EARLIER.demo, 'sub/notes.txt': 'mine' }],
  // easyscreenshotkit 0.2.0 cuts a value an argument's refusal quotes after 100 characters, but writes these two with the steps
  // file's whole path and whole name, which makersmcp's words for them match whole: a path and a name past 100 characters.
  ['record_demo_video', 'easyscreenshotkit demo: {steps:name}: ', { url: SITE, steps: `@/${'steps-with-a-long-name-'.repeat(6)}.yaml` }, { ...EARLIER.demo, [`${'steps-with-a-long-name-'.repeat(6)}.yaml`]: BAD_STEPS }],
  ['record_demo_video', 'could not read {steps}: ', { url: SITE, steps: `@/${'a-folder-with-a-long-name-'.repeat(5)}/sub` }, { ...EARLIER.demo, [`${'a-folder-with-a-long-name-'.repeat(5)}/sub/notes.txt`]: 'mine' }],
  // A folder to save in that is a link out of the folder the kit runs in, or lies below one.
  ...[['make_brand_kit', EARLIER.brand], ['make_font_kit', EARLIER.fonts], ['take_screenshots', EARLIER.shots], ['record_demo_video', EARLIER.demo, 'H.264'], ['make_launch_film', EARLIER.film], ['plan_launch_film', EARLIER.film]].flatMap(([tool, earlier, ffmpeg]) => [
    [tool, 'writes to no folder that is one', { url: SITE }, earlier, ffmpeg, 'a link'],
    [tool, ', on its way, ', { url: SITE }, earlier, ffmpeg, 'below a link'],
  ]),
  ['make_launch_film', 'no brand.json at', { url: SITE, brand: 'kitless' }, EARLIER.film],
  ['make_launch_film', 'holds no earlier brand kit', { url: SITE }, { ...EARLIER.film, 'brand/notes.txt': 'mine' }],
  ['plan_launch_film', 'no brand.json at', { url: SITE, brand: 'kitless' }, EARLIER.film],
  ['plan_launch_film', 'holds no earlier brand kit', { url: SITE }, { ...EARLIER.film, 'brand/notes.txt': 'mine' }],
];
// The refusals a kit file lists that the kit's build makes, so the installed kit judges each before any job (src/judge.ts): the
// call is refused as it comes, in the kit's words, and the folder stays as it was.
const REFUSED_HERE = [
  ['make_brand_kit', 'Not a web address', { url: 'https://[bad]/' }, EARLIER.brand],
  ['make_font_kit', 'Not a web address', { url: 'https://[bad]/' }, EARLIER.fonts],
  ['take_screenshots', 'Unknown size: ', { url: SITE, sizes: ['huge'] }, EARLIER.shots],
  ['take_screenshots', 'a scale goes from', { url: SITE, sizes: ['desktop@9'] }, EARLIER.shots],
  ['take_screenshots', 'width and height go from', { url: SITE, sizes: ['100x100'] }, EARLIER.shots],
  ['take_screenshots', 'is given twice in --sizes', { url: SITE, sizes: ['desktop', 'desktop'] }, EARLIER.shots],
  ['take_screenshots', 'needs at least one size', { url: SITE, sizes: [' '] }, EARLIER.shots],
  ['take_screenshots', 'Not a web address', { url: 'https://[bad]/' }, EARLIER.shots],
  ['take_screenshots', 'is not a page of', { url: SITE, page: ['https://other.example.com/x'] }, EARLIER.shots],
  ['record_demo_video', '--background takes a colour', { url: SITE, background: '@/backdrop.bmp' }, { ...EARLIER.demo, 'backdrop.bmp': 'BM' }],
  ['record_demo_video', '--background takes a colour', { url: SITE, background: '@/pictures' }, { ...EARLIER.demo, 'pictures/backdrop.png': 'png' }],
  ['take_screenshots', '--hide takes a CSS selector', { url: SITE, hide: ['x-none /*'] }, EARLIER.shots],
  ['record_demo_video', '--hide takes a CSS selector', { url: SITE, hide: ['x-none /*'] }, EARLIER.demo],
  ['make_launch_film', 'is not a command or an address', { url: 'http://localhost:9/' }, EARLIER.film],
  ['plan_launch_film', "give the site's address", { url: 'http://localhost:9/' }, EARLIER.film],
];
// launch-film tries the stand-ins its Chrome gets before easybrandkit reads an address (ready, in its bin/launch-film.js), so
// it says easybrandkit's refusal of a social profile only from a temp folder it starts Chrome from (LAUNCH_FILM_TEMP). launch-film
// 0.3 also looks at the Chrome a film renders with before that, so make_launch_film's row gets a script there.
const LAUNCH_FILM_CHROME_REFUSALS = [
  ['make_launch_film', "not the brand's own site", { url: 'https://x.com/acme' }, EARLIER.film, 'a Chrome script'],
  ['plan_launch_film', "not the brand's own site", { url: 'https://x.com/acme' }, EARLIER.film],
];

// voiceoverfit's refusals, each a call it refuses with those words, by exit code 2, while the folder it saves in holds an earlier
// voiceoverfit run that the test makes with ffmpeg first: [tool, refuses entry, arguments, the folder's files from the earlier
// runs (VOICE_EARLIER), the setting]. A take of each kind voiceoverfit 0.2.0 refuses before any work: a list of other files under a
// media name, a file of no format of its table, an MP4 behind an ID3 tag, an MP3 with other bytes before too few of its frames, and
// a folder of more line files than the kit may keep open beside its work, under a lower limit of open files.
const HLS = '#EXTM3U\n#EXT-X-VERSION:3\nsegment.ts\n';
const NOT_MEDIA = 'This is a note, not a recording.\n';
/** An MP4's first box after an ID3v2 tag of 10 bytes of its own, which ffmpeg 9 reads none of and ffmpeg 8 and 4.4 misread. */
const TAGGED_MP4 = Buffer.concat([Buffer.from('ID3'), Buffer.from([4, 0, 0, 0, 0, 0, 10]), Buffer.alloc(10),
  Buffer.from([0, 0, 0, 24]), Buffer.from('ftypmp42'), Buffer.alloc(4), Buffer.from('mp42isom'), Buffer.alloc(100)]);
/** Five frames of an MPEG-1 Layer III stream at 128 kb/s and 44.1 kHz, 417 bytes each, with other bytes before and after them. */
const FEW_FRAMES = Buffer.concat([Buffer.from('JUNK'.repeat(30)), ...Array.from({ length: 5 }, () => Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0x00]), Buffer.alloc(413, 0x11)])), Buffer.from('TAIL'.repeat(30))]);
/** A WAV of half a second of 48 kHz mono silence, as a line file whose first bytes voiceoverfit tells. */
function shortWav() {
  const samples = 24000;
  const head = Buffer.alloc(44);
  head.write('RIFF', 0);
  head.writeUInt32LE(36 + samples * 2, 4);
  head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(48000, 24);
  head.writeUInt32LE(96000, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write('data', 36);
  head.writeUInt32LE(samples * 2, 40);
  return Buffer.concat([head, Buffer.alloc(samples * 2)]);
}
const LINE_FILES = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`lines/${String(i + 1).padStart(2, '0')}.wav`, shortWav()]));
const FORTY_CUES = Array.from({ length: 40 }, (_, i) => String(i * 2)).join(',');
const UNREAD = [
  ['a list of other files or streams for ffmpeg to open', 'list.wav', HLS],
  ['and its first bytes are those of none of them', 'note.wav', NOT_MEDIA],
  ["which counts where its samples lie from the file's first byte", 'tagged.mp4', TAGGED_MP4],
  ['frames of one kind follow it in a row', 'cut.mp3', FEW_FRAMES],
];
const VOICE_REFUSALS = [
  ...UNREAD.map(([words, name, body]) => ['fit_voice', words, { voice: `@/${name}`, cues: '0,2,4' }, earlier => ({ ...earlier.fit, [name]: body })]),
  ['fit_voice', 'voiceoverfit keeps each open from the look that tells it to the end of the run', { voice: '@/lines', cues: FORTY_CUES }, earlier => ({ ...earlier.fit, ...LINE_FILES }), 'few open files'],
  ['fit_voice', 'which this run would write over', { voice: '@/take.wav', cues: '0,2,4' }, earlier => ({ 'voice.wav': 'mine', 'take.wav': earlier.take })],
  ...UNREAD.map(([words, name, body]) => ['clean_voice', words, { voice: `@/${name}` }, earlier => ({ ...earlier.fit, [name]: body })]),
  ['clean_voice', 'which this run would write over', { voice: '@/take.wav' }, earlier => ({ 'voice.wav': 'mine', 'take.wav': earlier.take })],
  ...UNREAD.map(([words, name, body]) => ['check_voice', words, { voice: `@/${name}` }, earlier => ({ ...earlier.check, [name]: body })]),
  // A check given a fit's folder as out_dir, which would replace the fit's wave.png.
  ['check_voice', 'would replace its wave.png with its own', { voice: '@/take.wav' }, earlier => ({ ...earlier.fit, 'take.wav': earlier.take })],
];
// The run's hidden folder swapped for another while it works, which voiceoverfit 0.2.0 refuses with exit code 2, leaving the folder
// as it was: the test below makes the swap, as no call can.
const VOICE_SWAPS = [
  ['fit_voice', "another folder came in the place of the run's hidden folder"],
  ['clean_voice', "another folder came in the place of the run's hidden folder"],
];

test('every refusal a kit file lists has a call here that the kit refuses with it', () => {
  const tools = new Map(kits.flatMap(kit => kit.tools.map(tool => [tool.name, tool])));
  const rows = [...REFUSALS, ...REFUSED_HERE, ...LAUNCH_FILM_CHROME_REFUSALS, ...VOICE_REFUSALS, ...VOICE_SWAPS];
  for (const [name, tool] of tools) {
    for (const words of tool.refuses ?? []) {
      assert.ok(rows.some(([which, entry]) => which === name && entry === words), `${name}.refuses: "${words}" has no call in REFUSALS or LAUNCH_FILM_CHROME_REFUSALS of tests/kits.mjs`);
    }
  }
  for (const [name, words] of rows) assert.ok(tools.get(name)?.refuses?.includes(words), `REFUSALS: "${words}" is not in ${name}.refuses`);
});

/**
 * Folders that hold an earlier run, and calls in them through a LocalBackend whose launcher gives the kits no browser and the
 * ffmpeg a row names. run(tool, args, earlier, ffmpeg, link) gives the result, the call with each @/ path in its folder, the folder's
 * files before and after it, its Next line and the folder, which with `link` is a link out of the base folder, or lies below one;
 * close() ends the sessions and removes the folders. Each judgement of a call may take what `judgement` says.
 */
async function refusalBench(judgement = NO_HURRY) {
  const baseDir = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-refused-'));
  const away = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-refused-away-'));
  // No browser for the kits, which the launcher sets: each kit that gets past its own checks fails as it starts one.
  const env = { ...process.env };
  for (const name of ['CHROME_PATH', 'LAUNCH_FILM_CHROME', 'FFMPEG_PATH', 'LAUNCH_FILM_FFMPEG']) delete env[name];
  // An ffmpeg that lists its encoders, with H.264 or without, for the checks the demo makes before its folder.
  const fake = (name, encoders) => {
    const file = path.join(baseDir, name);
    // It says its version when asked, as easyscreenshotkit asks before anything else, and lists its encoders otherwise.
    writeFileSync(file, `#!/bin/sh\ncase " $* " in *" -version "*) echo 'ffmpeg version 6.1.1 Copyright (c) 2000-2023 the FFmpeg developers' ;; *) printf '%s\\n' '${encoders}' ;; esac\n`);
    chmodSync(file, 0o755);
    return file;
  };
  const ffmpegs = {
    none: path.join(baseDir, 'no-ffmpeg'),
    'no H.264': fake('ffmpeg-without-h264', ' V....D mjpeg  Motion JPEG'),
    'H.264': fake('ffmpeg-with-h264', ' V....D libx264  libx264 H.264'),
  };
  mkdirSync(path.join(baseDir, 'kitless'));
  writeFileSync(path.join(baseDir, 'kitless', 'notes.txt'), 'no brand.json here');
  const sessions = new Map();
  const clientFor = async ffmpeg => {
    if (!sessions.has(ffmpeg)) {
      // A script in launch-film's Chrome's place, which launch-film takes without asking it, as it takes Google Chrome's own launcher.
      const chrome = ffmpeg === 'a Chrome script' ? { LAUNCH_FILM_CHROME: fake('chrome-script', '') } : {};
      const program = ffmpeg && ffmpeg !== 'a Chrome script' && ffmpegs[ffmpeg] ? { FFMPEG_PATH: ffmpegs[ffmpeg] } : {};
      // A MAKERSMCP_REFUSE_ADDRESSES that does not parse, which easyscreenshotkit refuses before any work.
      const refusals = ffmpeg === 'a refusal setting that does not parse' ? { MAKERSMCP_REFUSE_ADDRESSES: 'not-an-address' } : {};
      // Fewer open files than voiceoverfit needs to keep a folder's 40 line files open beside its work, by a shell's ulimit.
      const few = ffmpeg === 'few open files' ? ['/bin/sh', '-c', 'ulimit -n 48 && exec "$@"', 'sh'] : [];
      const backend = judging(new LocalBackend({ baseDir, kitPaths, env, launcher: [...few, ...launcherWith({ ...noBrowser(baseDir), ...chrome, ...program, ...refusals })] }), judgement);
      const server = createMcpServer({ backend });
      const client = new Client({ name: 'test-client', version: '1.0.0' });
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      await server.connect(serverTransport);
      await client.connect(clientTransport);
      sessions.set(ffmpeg, { client, server });
    }
    return sessions.get(ffmpeg).client;
  };
  let n = 0;
  const run = async (tool, args, earlier, ffmpeg, link) => {
    let out = `case-${++n}`;
    if (link) {
      mkdirSync(path.join(away, out));
      symlinkSync(path.join(away, out), path.join(baseDir, out));
      if (link === 'below a link') out += '/run';
    }
    const folder = path.join(baseDir, out);
    for (const [file, body] of Object.entries(earlier)) {
      mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
      writeFileSync(path.join(folder, file), body);
    }
    mkdirSync(folder, { recursive: true });
    const call = Object.fromEntries(Object.entries(args).map(([key, value]) => [key, typeof value === 'string' && value.startsWith('@/') ? `${out}/${value.slice(2)}` : value]));
    const before = filesIn(folder);
    const client = await clientFor(ffmpeg);
    const result = await ended(client, { name: tool, arguments: { ...call, out_dir: out } });
    return { result, call, before, after: filesIn(folder), next: resultFacts(result)?.next ?? '', folder };
  };
  const close = async () => {
    for (const { client, server } of sessions.values()) {
      await client.close();
      await server.close();
    }
    for (const dir of [baseDir, away]) rmSync(dir, { recursive: true, force: true });
  };
  return { baseDir, run, close };
}

/** Each row's call is refused with the row's words and leaves its folder as it was, and its Next line says nothing was deleted. */
async function refusedAsListed({ baseDir, run }, rows) {
  for (const [tool, words, args, earlier, ffmpeg, link] of rows) {
    const { result, call, before, after, next } = await run(tool, args, earlier, ffmpeg, link);
    const label = `${tool} ${JSON.stringify(args)}${link ? `, its folder ${link}` : ''}`;
    assert.equal(resultFacts(result)?.status, 'failed', `${label}: ${text(result)}`);
    // The words as the kit wrote them, with the file the call gave in their place, and its flags as the result writes them.
    const kit = kits.find(entry => entry.tools.some(item => item.name === tool));
    const filled = words.replace(/\{([a-z_]+)(:name)?\}/g, (_, param, name) => (name ? path.basename(call[param]) : path.join(baseDir, call[param])));
    const shown = inParameterWords(filled, flagWords(kit, kit.tools.find(item => item.name === tool)));
    assert.ok(text(result).includes(shown), `${label} is not refused with "${shown}": ${text(result)}`);
    assert.deepEqual(after, before, `${label} left the folder as it was`);
    assert.doesNotMatch(next, /gone|deleted|emptied/, label);
    assert.match(next, /lists this tool's errors and their fixes\.$/, label);
  }
}

test('a call a kit refuses, or a run that fails, leaves an earlier run in its folder as it was, and its Next line says nothing was deleted', { skip: process.platform === 'win32' && 'its launcher needs /usr/bin/env' }, async () => {
  const bench = await refusalBench();
  const { run } = bench;
  try {
    await refusedAsListed(bench, REFUSALS);
    // The installed kit judges each of these before any job, in its own words, and the folder stays as it was.
    for (const [toolName, words, args, earlier] of REFUSED_HERE) {
      const { result, before, after } = await run(toolName, args, earlier);
      const label = `${toolName} ${JSON.stringify(args)}`;
      const kit = kits.find(entry => entry.tools.some(item => item.name === toolName));
      const tool = kit.tools.find(item => item.name === toolName);
      assert.equal(result.isError, true, label);
      assert.ok(text(result).startsWith(`## ${tool.title}: not started\n\n`), `${label}: ${text(result)}`);
      assert.ok(text(result).includes(shownRefusal(inParameterWords(words, flagWords(kit, tool)))), `${label}: ${text(result)}`);
      assert.deepEqual(after, before, `${label} left the folder as it was`);
    }

    const failures = [
      ['make_brand_kit', { url: SITE }, EARLIER.brand],
      ['make_font_kit', { url: SITE }, EARLIER.fonts],
      ['take_screenshots', { url: SITE }, EARLIER.shots],
    ];
    if (hasFfmpeg) failures.push(['record_demo_video', { url: SITE, pages: 1 }, EARLIER.demo]);
    // Each kit makes a run's files apart and puts them in place only once the run has ended well, so one that fails after it
    // began its work leaves the earlier run as it was too, as its Next line says, naming the folder whatever its path holds.
    for (const [tool, args, earlier] of failures) {
      const { result, before, after, next, folder } = await run(tool, args, earlier);
      const label = `${tool} ${JSON.stringify(args)}`;
      assert.equal(resultFacts(result)?.status, 'failed', `${label}: ${text(result)}`);
      assert.match(text(result), /No Chrome, Chromium, Edge or Brave found/, label);
      assert.deepEqual(after, before, `${label} left the folder as it was`);
      assert.doesNotMatch(next, /gone|deleted|emptied/, label);
      assert.match(next, new RegExp(` leaves ${escapeRegExp(folder)} as it was, [\\w' ]+ there too\\.$`), label);
    }
  } finally {
    await bench.close();
  }
});

// A judgement that ran out of its time lets the call go on to its job, so what the judgement would have refused is refused by the
// kit's own run, which asks the same build before it touches its folder: each refusal a kit file lists that the judgement makes, and
// a value of each kit's. Each judgement gets 1 ms here, in which no worker starts, let alone answers.
test('each kit refuses a call itself where its judgement ran out of its time, and leaves an earlier run in its folder as it was', { skip: process.platform === 'win32' && 'its launcher needs /usr/bin/env' }, async () => {
  const bench = await refusalBench({ ms: 1 });
  try {
    await refusedAsListed(bench, REFUSED_HERE);
    for (const [name, [toolName, param, value]] of Object.entries(QUOTED)) {
      const kit = kits.find(entry => entry.kit === name);
      const tool = kit.tools.find(entry => entry.name === toolName);
      const installed = resolveKit(kit, kitPaths);
      const { result, before, after } = await bench.run(toolName, { ...requiredArguments(tool, bench.baseDir), [param]: value }, { 'notes.txt': 'an earlier run' });
      const label = `${toolName}.${param} ${JSON.stringify(value)}`;
      assert.equal(resultFacts(result)?.status, 'failed', `${label}: ${text(result)}`);
      const line = checkedCall(tool, { [param]: value }, bench.baseDir, new Map([...USED_KITS, [name, installed]]));
      const words = inParameterWords(kitsOwn(installed, line), flagWords(kit, tool));
      assert.ok(text(result).includes(words), `${label} is not refused with "${words}": ${text(result)}`);
      assert.deepEqual(after, before, `${label} left the folder as it was`);
    }
  } finally {
    await bench.close();
  }
});

/** A take of seven seconds that voiceoverfit reads as three lines of speech with a pause after each, made with ffmpeg. */
function voiceTake(file) {
  const tone = '(sin(2*PI*180*t)+0.5*sin(2*PI*360*t)+0.3*sin(2*PI*720*t))*0.3*lt(mod(t,2),1.2)*(0.6+0.4*sin(2*PI*4*t))';
  const made = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `aevalsrc='${tone}':s=48000:d=7`, '-ac', '1', file], { timeout: 60_000 });
  assert.equal(made.status, 0, String(made.stderr));
}

/**
 * The files of an earlier fit of that take on three cues and of a check of its voice.wav, made by the installed voiceoverfit in
 * `dir`, by name, for a test to lay in a folder as an earlier run the kit takes for its own: { take, fit, check }.
 */
function voiceEarlier(dir) {
  const voice = resolveKit(kits.find(kit => kit.kit === 'voiceoverfit'), kitPaths);
  const take = path.join(dir, 'take.wav');
  voiceTake(take);
  const run = object => spawnSync(process.execPath, [voice.script, '--params', '-'], { cwd: dir, input: JSON.stringify(object), encoding: 'utf8', timeout: 120_000 });
  const fit = run({ voice: take, cues: '0,2,4', script: 'One line here.\nTwo lines here.\nThree lines here.\n', out: path.join(dir, 'fit') });
  assert.equal(fit.status, 0, fit.stderr);
  const check = run({ command: 'check', voice: path.join(dir, 'fit', 'voice.wav'), out: path.join(dir, 'check') });
  assert.ok(check.status === 0 || check.status === 1, check.stderr);
  const filesOf = folder => Object.fromEntries(filesIn(folder).map(name => [name, readFileSync(path.join(folder, name))]));
  return { take: readFileSync(take), fit: filesOf(path.join(dir, 'fit')), check: filesOf(path.join(dir, 'check')) };
}

test('voiceoverfit refuses each call its kit file lists before any work, leaving an earlier run in its folder as it was, and its Next line says nothing was deleted', { skip: (process.platform === 'win32' && 'its launcher needs /usr/bin/env and a shell') || (!hasFfmpeg && 'ffmpeg is not installed') }, async () => {
  const bench = await refusalBench();
  const made = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-voice-'));
  try {
    const earlier = voiceEarlier(made);
    await refusedAsListed(bench, VOICE_REFUSALS.map(([tool, words, args, files, setting]) => [tool, words, args, files(earlier), setting]));
  } finally {
    await bench.close();
    rmSync(made, { recursive: true, force: true });
  }
});

// voiceoverfit 0.2.0 holds its hidden folder by a descriptor on Linux and, where the folder it makes is not there yet, stops with
// exit code 2 when another folder took the hidden folder's place in the folder above while it worked, as another user could put
// one. No call makes that happen, so the test swaps the folder for another while the run waits for it: a preload the kit's process
// loads through NODE_OPTIONS (tests/fixtures/voiceoverfit-swap-gate.cjs) holds the run once the folder is its own, opened and held
// with its .work made in it, until the test has made the swap, so the swap comes after the run holds the folder and before its work
// on any machine. Swapped as soon as inotify told the folder was made, it could come before the run opened it, which then took the
// test's folder for its own and ended well, as on GitHub's runners.
test('voiceoverfit stops a fit or a clean whose hidden folder another folder took the place of while it worked, as a refusal, and the folder above it is as it was', { skip: (process.platform !== 'linux' && 'voiceoverfit holds the folder by a descriptor on Linux alone') || (!hasFfmpeg && 'ffmpeg is not installed') }, async () => {
  const baseDir = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-swap-'));
  const gate = path.join(baseDir, 'gate');
  const preload = fileURLToPath(new URL('./fixtures/voiceoverfit-swap-gate.cjs', import.meta.url));
  let server;
  let client;
  try {
    const made = path.join(baseDir, 'made');
    mkdirSync(made);
    const env = { ...process.env, NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --require ${JSON.stringify(preload)}`.trim(), VOICEOVERFIT_SWAP_GATE: gate };
    server = createMcpServer({ backend: new LocalBackend({ baseDir, kitPaths, env }) });
    client = new Client({ name: 'test-client', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    const earlier = voiceEarlier(made);
    writeFileSync(path.join(baseDir, 'take.wav'), earlier.take);
    for (const [tool, args] of [['fit_voice', { cues: '0,2,4', script: 'One line here.\nTwo lines here.\nThree lines here.\n' }], ['clean_voice', {}]]) {
      const folder = path.join(baseDir, `swap-${tool}`);
      for (const [file, body] of Object.entries(earlier.fit)) {
        mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
        writeFileSync(path.join(folder, file), body);
      }
      const before = filesIn(folder);
      rmSync(`${gate}.ready`, { force: true });
      rmSync(`${gate}.go`, { force: true });
      const started = await client.callTool({ name: tool, arguments: { voice: 'take.wav', ...args, out_dir: `swap-${tool}/out`, wait_seconds: 0 } });
      const id = resultFacts(started)?.job_id;
      assert.ok(id, text(started));
      // The run waits at the gate once its hidden folder in the folder above is its own; a job that ended first never got there.
      let ready = false;
      let job = resultFacts(started);
      for (let looks = 0; looks < 6000 && !ready && job?.status === 'running'; looks++) {
        ready = existsSync(`${gate}.ready`);
        if (!ready) job = resultFacts(await client.callTool({ name: 'wait_for_job', arguments: { job_id: id, wait_seconds: 0 } }));
        if (!ready) await new Promise(resolve => setTimeout(resolve, 20));
      }
      assert.ok(ready, `${tool} never held its hidden folder: ${JSON.stringify(job)}`);
      const hidden = readdirSync(folder).filter(name => /^\.voiceoverfit-/.test(name));
      assert.equal(hidden.length, 1, `${tool}: ${hidden.join(', ')}`);
      fs.renameSync(path.join(folder, hidden[0]), path.join(baseDir, `moved-${tool}`));
      mkdirSync(path.join(folder, hidden[0]));
      writeFileSync(`${gate}.go`, '');
      const result = await ended(client, { name: 'wait_for_job', arguments: { job_id: id } });
      assert.equal(resultFacts(result)?.status, 'failed', text(result));
      assert.match(text(result), /another folder came in the place of the run's hidden folder/, tool);
      assert.equal(existsSync(path.join(folder, 'out')), false, `${tool} made no folder`);
      assert.deepEqual(filesIn(folder), before, `${tool} left the folder above as it was`);
      assert.doesNotMatch(resultFacts(result).next, /gone|deleted|emptied/, tool);
      assert.match(resultFacts(result).next, /lists this tool's errors and their fixes\.$/, tool);
    }
  } finally {
    await client?.close();
    await server?.close();
    rmSync(baseDir, { recursive: true, force: true });
  }
});

// Loaded in each node process of a job through NODE_OPTIONS, as the canary test writes it to a file: each program started through
// any of child_process's ways, as a line in the file CANARY_SPAWNS names, with its program, its arguments when they are the kit's own
// start, and whether its arguments, but for a whole path given to ffmpeg or ffprobe, or its environment hold the canary in the
// file CANARY_WORDS names, and whether such a path does. It sees every program the supervisor and the kit start, where /proc read
// every 50 ms can miss one that ends sooner, as fc-match (voiceoverfit's test/musicfit.test.js canarySpawns). launch-film hands
// ffmpeg a picture past 1023 bytes as ./name in the picture's own folder, ffmpeg started there by its own whole path (its
// src/ffmpeg.js PICTURE_PATH_MOST), as ffmpeg 4.4 to 8 cut a longer path; no path of the calls here is that long, which the test
// holds, so such a name is still noted.
function canarySpawns() {
  const fs = require('node:fs');
  const path = require('node:path');
  const cp = require('node:child_process');
  const canary = fs.readFileSync(process.env.CANARY_WORDS, 'utf8');
  for (const name of ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'exec', 'execSync', 'fork']) {
    const original = cp[name];
    cp[name] = function (file, ...rest) {
      const args = Array.isArray(rest[0]) ? rest[0] : [];
      const options = (Array.isArray(rest[0]) ? rest[1] : rest[0]) || {};
      const program = path.basename(String(file));
      const held = [file, ...args].map(String).filter(arg => arg.includes(canary));
      const whole = held.length > 0 && /^ff(?:mpeg|probe)$/.test(program) && held.every(arg => path.isAbsolute(arg.replace(/^file:/, '')));
      const argv = held.length > 0 && !whole;
      const env = Object.entries(options.env || process.env).some(([key, value]) => `${key}=${value}`.includes(canary));
      const node = program === path.basename(process.execPath) ? args.map(String) : undefined;
      fs.appendFileSync(process.env.CANARY_SPAWNS, `${JSON.stringify({ pid: process.pid, name, program, argv, whole, env, ...(node && !held.length ? { node } : {}) })}\n`);
      return original.call(this, file, ...rest);
    };
  }
}

/**
 * The calls of the canary test, one or more for each tool that runs here, each with the canary `c` in every value from outside it
 * gives: a file's and a folder's name, an address, a text and the texts of the files it reads. Each is [tool, arguments, what it
 * needs: ffmpeg alone, or Chrome too (run with MAKERSMCP_SLOW=1 and a local site, as the facts tests run theirs), a job may also
 * fail where the kit refuses]. `dir` is the base folder, where the files are laid out; `site` the local site's address.
 */
// The tools the canary runs only with MAKERSMCP_SLOW, as each starts Chrome on a page: every other tool runs without it.
/** The tools no canary call can reach: easypresskit's check reads a page on the public internet alone, and no test asks for one. */
const CANARY_NOWHERE = new Set(['check_press_page']);
const CANARY_CHROME_TOOLS = new Set(['make_brand_kit', 'make_font_kit', 'take_screenshots', 'record_demo_video', 'make_launch_film', 'make_launch_stills', 'render_launch_film', 'make_carousel', 'make_press_kit']);

function canaryCalls(c, dir, site, named) {
  const put = (file, body) => {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), body);
  };
  const ffmpeg = (...args) => assert.equal(spawnSync('ffmpeg', ['-v', 'error', '-y', ...args], { timeout: 120_000 }).status, 0, args.join(' '));
  // A track, a take, a video of two shots with sound, its words, a brand kit and a page's words, a film of two clips, a manifest
  // with a screenshot beside it: each named with the canary, and each text that comes from outside holding it.
  ffmpeg('-f', 'lavfi', '-i', 'sine=frequency=440:duration=12', '-ac', '2', path.join(dir, `music-${c}.wav`));
  voiceTake(path.join(dir, `take-${c}.wav`));
  mkdirSync(path.join(dir, `films-${c}`));
  ffmpeg('-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30:duration=3', '-f', 'lavfi', '-i', 'smptebars=size=640x360:rate=30:duration=3',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=6', '-filter_complex', '[0:v][1:v]concat=n=2:v=1:a=0[v]', '-map', '[v]', '-map', '2:a',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', path.join(dir, `films-${c}`, `clip-${c}.mp4`));
  put(`words-${c}.srt`, `1\n00:00:00,500 --> 00:00:02,000\n${c} keeps every plant alive\n\n2\n00:00:02,500 --> 00:00:04,500\nAcme ${c} tells you which one needs water\n`);
  put(`kit-${c}/brand.json`, JSON.stringify({ ...ACME_KIT, name: `Acme ${c}`, url: `https://${c}.example.com` }));
  put(`page-${c}.json`, JSON.stringify({ ...ACME_WORDS, title: `Acme ${c} widgets`, description: `${c} makes widgets for teams.` }));
  put(`manifest-${c}.json`, JSON.stringify({ name: `Acme ${c}`, short_name: c, start_url: '/', display: 'standalone', icons: [], screenshots: [{ src: `shot-${c}.png`, sizes: '1280x800', type: 'image/png', form_factor: 'wide', label: `${c} home` }] }));
  ffmpeg('-f', 'lavfi', '-i', 'color=c=blue:size=1280x800', '-frames:v', '1', path.join(dir, `shot-${c}.png`));
  const film = `films-${c}/clip-${c}.mp4`;
  const calls = [
    ['fit_music', { track: `music-${c}.wav`, length: '6', out_dir: `fit-${c}` }, 'ffmpeg'],
    ['analyze_music', { track: `music-${c}.wav`, out_dir: `analysis-${c}` }, 'ffmpeg'],
    ['fit_voice', { voice: `take-${c}.wav`, cues: '0,2.137931,4.271828', script: `${c} opens the board.\nTwo lines here.\nThree lines here.\n`, out_dir: `vo-${c}` }, 'ffmpeg'],
    ['clean_voice', { voice: `take-${c}.wav`, out_dir: `clean-${c}` }, 'ffmpeg'],
    ['check_voice', { voice: `take-${c}.wav`, out_dir: `voicecheck-${c}` }, 'ffmpeg'],
    ['plan_reframe', { video: film, for: ['square'] }, 'ffmpeg'],
    ['reframe_video', { video: film, for: ['square'], seconds: '3' }, 'ffmpeg'],
    ['check_place_limits', { target: `films-${c}/reframekit-clip-${c}` }, 'ffmpeg'],
    ['plan_gif', { video: film, area: '0,0 320x180' }, 'ffmpeg'],
    ['make_gif', { video: film, mb: 1, to: '2' }, 'ffmpeg'],
    ['compress_video', { video: film, mb: 1 }, 'ffmpeg'],
    ['plan_sound_effects', { video: film }, 'ffmpeg'],
    ['add_sound_effects', { video: film, add: ['1.2 click', '3 whoosh-in'] }, 'ffmpeg'],
    ['make_subtitles', { words: `words-${c}.srt`, video: film, for: ['youtube'] }, 'ffmpeg'],
    ['caption_video', { video: film, words: `words-${c}.srt`, libass: true, font: `${c}Sans`, out_dir: `captions-${c}` }, 'ffmpeg'],
    ['check_video', { film, expect: '640x360', cuts: '3' }, 'ffmpeg'],
    ['plan_launch_film', { url: `https://${c}.example.com/`, brand: `kit-${c}`, words: `page-${c}.json`, out_dir: `film-${c}` }, 'ffmpeg'],
    ['list_caption_styles', {}, null],
    ['launch_film_guide', { topic: 'looks' }, null],
    ['check_pwa_screenshots', { manifest: `manifest-${c}.json` }, 'ffmpeg'],
  ];
  if (site) {
    put(`press-${c}.md`, `# Acme ${c}\n\nA can that waters ${c} plants.\n\n## Press contact\n\nAda ${c}, press@${c}.example.com\n\n## Facts\n\n- Price: 31 euros\n\n## Pictures\n\n![${c} on a table](shot-${c}.png)\n`);
    put(`slides-${c}.md`, `# Acme ${c}\n\n# 31 widgets\nfor ${c} teams\n`);
    put(`demo-${c}.yaml`, `url: "${site}${c}/"\nsteps:\n  - visit: "${site}${c}/"\n  - wait: 1\n  - scroll: 300\n  - wait: 1\n`);
    // A film of two clips whose words hold the canary, as the facts tests render one.
    put(`render-${c}/film.json`, JSON.stringify({ version: 1, look: 'launch', aspect: '16:9', lang: 'en', clips: [
      { kind: 'scene', seconds: 10, scene: { type: 'opener', title: `Acme ${c}`, text: 'Widgets for every team' } },
      { kind: 'scene', seconds: 10, scene: { type: 'headline', title: `Setup in *one* minute, ${c}` } },
    ] }));
    calls.push(
      ['make_brand_kit', { url: `${site}${c}/`, stores: false, out_dir: `brand-${c}` }, 'chrome'],
      ['make_font_kit', { url: `${site}${c}/`, files: false, out_dir: `fonts-${c}` }, 'chrome'],
      ['take_screenshots', { url: `${site}${c}/`, pages: 1, sizes: ['desktop'], page: [`/${c}/more`], out_dir: `shots-${c}` }, 'chrome'],
      ['record_demo_video', { url: `${site}${c}/`, steps: `demo-${c}.yaml`, out_dir: `demo-${c}` }, 'chrome'],
      ['make_launch_stills', { source: `film-${c}/film.json`, for: ['og'] }, 'chrome'],
      // launch-film runs easybrandkit on the site, handing it the address on its stdin, for a plan, and for the film in one go.
      ['plan_launch_film', { url: `${site}${c}/`, out_dir: `site-film-${c}` }, 'chrome'],
      ['make_launch_film', { url: `${site}${c}/`, seconds: 20, out_dir: `whole-film-${c}` }, 'chrome'],
      ['render_launch_film', { film: `render-${c}/film.json` }, 'chrome'],
      ['make_carousel', { outline: `slides-${c}.md`, brand: `kit-${c}`, sign: `@${c}`, out_dir: `slides-${c}` }, 'chrome'],
      ['make_press_kit', { press: `press-${c}.md`, release: `# Acme ${c} is here\n\nIt waters ${c} plants.\n`, files: [`shot-${c}.png`], brand: `kit-${c}`, lang: 'en', page: `https://${c}.example.com/press`, out_dir: `press-${c}` }, 'chrome'],
      ['make_carousel', { outline: `# ${c} widgets\n\n# For every team\n${c} and more`, out_dir: `words-${c}` }, 'chrome'],
      // A demo given no out_dir saves in a folder named from the host, here a name under localhost that holds the canary, which
      // reached ffmpeg as part of the whole path of each file it wrote there up to easyscreenshotkit 0.2.0.
      ['record_demo_video', { url: `${named}${c}/`, pages: 1, gif: false }, 'chrome'],
      ['caption_video', { video: film, words: `words-${c}.srt`, out_dir: `drawn-${c}` }, 'chrome'],
    );
  }
  return calls;
}

/**
 * The kits no whole path of whose files stands on a command line. easyscreenshotkit starts ffmpeg in the folder a demo's files are
 * made in and names each file alone, since 0.2.1 (its scripts/lib/ffmpeg.js nameFor).
 */
const NO_WHOLE_PATHS = new Set(['easyscreenshotkit']);

/** The page every address of the local site gives, for the calls of canaryCalls that start Chrome. */
const canaryPage = c => (request, response) => {
  response.writeHead(200, { 'content-type': 'text/html' });
  response.end(`<!doctype html><title>Acme ${c}</title><body style="font:24px sans-serif"><h1>${c} widgets</h1><p>For every team.</p><div style="height:2400px"></div><a href="/${c}/more">Features</a></body>`);
};

// The injection plan's I9 for every tool that runs here: a canary in every value from outside a call gives, a file's and a folder's
// name, an address, a text and the texts of the files it reads, never stands in the command line or the environment of any process
// while its job runs, read from /proc every 50 ms, nor in the arguments or the environment of a program a node process of the job
// starts, as the preload notes each start, a short one too: the supervisor, the kit and each program it starts, through a launcher
// and confined as a service runs a job, every kit started as `node <script> --params -` alone. Each kit's exception is spelled out:
// the whole paths of the files it reads and writes on ffmpeg's and ffprobe's command lines (I3), its output folder's among them,
// whose name holds the canary where the call gives it. The kits of NO_WHOLE_PATHS have no such exception: neither the folder a call
// gives nor the one a demo is named from its host stands there. Chrome's profile is under TMPDIR, which holds no canary, and no
// page's address reaches Chrome's command line. launch-film's exception holds whole paths, or ./name in the picture's own folder
// for a picture past 1023 bytes, which it hands ffmpeg started in that folder, as ffmpeg 4.4 to 8 cut a longer path (its
// src/ffmpeg.js); no path of the calls here comes near that length, which the test holds, so it takes whole paths alone. The
// Chrome tools run with MAKERSMCP_SLOW=1, against a local site.
test('no value from outside a call stands on any command line or in any environment while a job of any tool runs, but whole paths on ffmpeg\'s and ffprobe\'s, or ./name in a picture\'s own folder for a picture past 1023 bytes', { skip: (process.platform !== 'linux' && 'it reads /proc') || (!hasFfmpeg && 'ffmpeg is not installed') }, async t => {
  const c = `zq${process.pid}cn`;
  const baseDir = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-canary-'));
  const helper = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-spawns-'));
  const preload = path.join(helper, 'spawns.cjs');
  const spawns = path.join(helper, 'spawns.log');
  writeFileSync(preload, `'use strict';\n(${canarySpawns})();\n`);
  writeFileSync(path.join(helper, 'canary.txt'), c);
  writeFileSync(spawns, '');
  const scripts = new Map(kits.map(kit => [kit.kit, resolveKit(kit, kitPaths).script]));
  let site;
  // The same site on ::1, where a name under localhost leads here.
  let loopback;
  if (process.env.MAKERSMCP_SLOW === '1') {
    site = http.createServer(canaryPage(c));
    await new Promise(resolve => site.listen(0, '127.0.0.1', resolve));
    loopback = http.createServer(canaryPage(c));
    await new Promise(resolve => loopback.listen(site.address().port, '::1', resolve));
  }
  const wrong = new Set();
  const seen = { looks: 0, ffmpeg: 0, tolerated: 0, longest: 0 };
  // Whether the kit whose job runs may name its files to ffmpeg and ffprobe by whole paths.
  let paths = true;
  const look = () => {
    seen.looks += 1;
    for (const pid of readdirSync('/proc').filter(name => /^\d+$/.test(name))) {
      let argv;
      let environment = [];
      try {
        argv = readFileSync(`/proc/${pid}/cmdline`, 'latin1').split('\0').filter(Boolean);
      } catch {
        continue;
      }
      try {
        environment = readFileSync(`/proc/${pid}/environ`, 'latin1').split('\0');
      } catch {
        // Another user's.
      }
      const program = path.basename(argv[0] ?? '');
      if (/^ff(?:mpeg|probe)$/.test(program)) seen.ffmpeg += 1;
      for (const value of environment) if (value.includes(c)) wrong.add(`${pid} (${program}) has the canary in its environment, ${value.split('=')[0]}`);
      for (const [at, word] of argv.entries()) {
        if (!word.includes(c)) continue;
        if (paths && /^ff(?:mpeg|probe)$/.test(program) && path.isAbsolute(word.replace(/^file:/, ''))) {
          seen.tolerated += 1;
          // Read as latin1, a character for each byte.
          seen.longest = Math.max(seen.longest, word.replace(/^file:/, '').length);
          continue;
        }
        wrong.add(`${pid} (${program}) has the canary in argument ${at}: ${word.slice(0, 120)}`);
      }
    }
  };
  let server;
  let client;
  let sampler;
  try {
    // A control: the look finds a process with the canary on its command line, and the preload notes a program a node process
    // starts with it, so a pass below is no blind one.
    const held = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)', `control-${c}`], { stdio: 'ignore' });
    try {
      for (let tries = 0; tries < 200 && ![...wrong].some(entry => entry.startsWith(`${held.pid} `)); tries++) {
        look();
        await new Promise(resolve => setTimeout(resolve, 10));
      }
    } finally {
      held.kill();
    }
    assert.ok([...wrong].some(entry => entry.startsWith(`${held.pid} `)), 'the look found no process with the canary on its command line');
    wrong.clear();
    const started = spawnSync(process.execPath, ['-e', `require('node:child_process').spawnSync('true', ['control-' + require('node:fs').readFileSync(process.env.CANARY_WORDS, 'utf8')])`], {
      env: { ...process.env, NODE_OPTIONS: `--require ${preload}`, CANARY_WORDS: path.join(helper, 'canary.txt'), CANARY_SPAWNS: spawns },
    });
    assert.equal(started.status, 0, String(started.stderr));
    assert.deepEqual(readFileSync(spawns, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)).filter(entry => entry.argv).map(entry => entry.program), ['true']);
    writeFileSync(spawns, '');
    const calls = canaryCalls(c, baseDir, site && `http://127.0.0.1:${site.address().port}/`, site && `http://${c}.localhost:${site.address().port}/`);
    const backend = new LocalBackend({ baseDir, kitPaths, confine: true, launcher: launcherWith({ NODE_OPTIONS: `--require ${preload}`, CANARY_WORDS: path.join(helper, 'canary.txt'), CANARY_SPAWNS: spawns }) });
    server = createMcpServer({ backend });
    client = new Client({ name: 'test-client', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    sampler = setInterval(look, 50);
    const tools = new Set();
    for (const [name, args] of calls) {
      const kit = kits.find(entry => entry.tools.some(tool => tool.name === name));
      const before = readFileSync(spawns, 'utf8').length;
      paths = !NO_WHOLE_PATHS.has(kit.kit);
      const result = await ended(client, { name, arguments: args });
      look();
      assert.equal(resultFacts(result)?.status, 'done', `${name}: ${text(result)}`);
      // The supervisor started the kit with its script and --params - alone, the call on its stdin.
      const started = readFileSync(spawns, 'utf8').slice(before).split('\n').filter(Boolean).map(line => JSON.parse(line));
      assert.ok(started.some(entry => entry.node && entry.node.join(' ') === `${scripts.get(kit.kit)} --params -`), `${name}: the kit was started as ${scripts.get(kit.kit)} --params - alone: ${JSON.stringify(started.filter(entry => entry.node))}`);
      if (!paths) for (const entry of started.filter(each => each.whole)) wrong.add(`${entry.program}, started for ${name}, holds the canary in a whole path`);
      tools.add(name);
    }
    paths = true;
    clearInterval(sampler);
    look();
    t.diagnostic(`${tools.size} tools, ${seen.looks} looks at /proc, ${seen.ffmpeg} sightings of ffmpeg or ffprobe, ${seen.tolerated} of the canary in a whole path there, the longest ${seen.longest} bytes`);
    const noted = readFileSync(spawns, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
    for (const entry of noted.filter(each => each.argv || each.env)) wrong.add(`${entry.program}, started by ${entry.name} in ${entry.pid}, holds the canary in its ${entry.argv ? 'arguments' : 'environment'}`);
    assert.deepEqual([...wrong], []);
    // The look and the preload saw the work: ffmpeg and ffprobe started and seen, and with Chrome a browser started.
    for (const program of ['ffmpeg', 'ffprobe']) assert.ok(noted.some(entry => entry.program === program), `${program} was started: ${noted.length} programs`);
    assert.ok(seen.ffmpeg > 0, 'an ffmpeg or ffprobe was seen in /proc, so the look ran while the kits worked');
    assert.ok(seen.looks > 20, `${seen.looks} looks at /proc`);
    // The canary reached ffmpeg's and ffprobe's command lines as part of a file's or a folder's whole path, the exception, so the
    // values that hold it went to the kits.
    assert.ok(seen.tolerated > 0, 'no whole path with the canary was seen on ffmpeg\'s or ffprobe\'s command line');
    // None came near the 1023 bytes past which launch-film names a picture ./name in its own folder, so a whole path is the
    // exception here, and a name alone with the canary would be one the kit gave where it should not.
    assert.ok(seen.longest <= 1023, `a whole path of ${seen.longest} bytes with the canary was seen, past which launch-film names a picture ./name in its own folder`);
    if (site) assert.ok(noted.some(entry => /chrom/i.test(entry.program)), 'a Chrome was started');
    // Every tool of every kit runs here, each tool by its own call: with MAKERSMCP_SLOW every one, else every one that needs no
    // browser, so a tool left out of the calls fails the test.
    const everyTool = kits.flatMap(kit => kit.tools.map(tool => tool.name)).filter(name => !CANARY_NOWHERE.has(name)).sort();
    assert.deepEqual([...tools].sort(), everyTool.filter(name => site || !CANARY_CHROME_TOOLS.has(name)));
  } finally {
    clearInterval(sampler);
    await client?.close();
    await server?.close();
    site?.close();
    loopback?.close();
    rmSync(baseDir, { recursive: true, force: true });
    rmSync(helper, { recursive: true, force: true });
  }
});

/** Opens each file the result of a job lists, by the folder it names and the file's name there, each of which lies in `real`, and gives how many. */
function openedIn(result, real, label) {
  assert.equal(resultFacts(result)?.status, 'done', `${label}: ${text(result)}`);
  const { folder, files } = resultFacts(result);
  assert.ok(files.length > 0, `${label}: ${folder} holds no file`);
  for (const file of files) {
    const full = path.join(folder, file.path);
    assert.equal(readFileSync(full).length, file.bytes, `${label}: ${full}`);
    assert.ok(realpathSync(full).startsWith(`${real}${path.sep}`), `${label}: ${full} is ${realpathSync(full)}`);
  }
  return files.length;
}
/** The first call of `calls` for each kit, by a tool that saves files: [tool, arguments, kit]. */
const oneOfEachKit = calls => kits.flatMap(kit => {
  const saves = kit.tools.filter(tool => tool.out).map(tool => tool.name);
  const call = calls.find(([name]) => saves.includes(name));
  return call ? [[call[0], call[1], kit.kit]] : [];
});
/** The kits oneOfEachKit gives a call for, sorted: without a site none that saves files only with Chrome, as easycarouselkit, and as easyscreenshotkit's check of a manifest saves none. */
const kitsSaving = site => kits.map(kit => kit.kit).filter(kit => site || !['easybrandkit', 'easyfontkit', 'easyscreenshotkit', 'easycarouselkit', 'easypresskit'].includes(kit)).sort();

// Where files go can be a link the user made, as ~/makersmcp or MAKERSMCP_OUT to a folder on another disk, or lie below one, and so can
// an out_dir. The kits refuse a link at the folder's own name, and one a project brings that leads out of the folder they run in, and
// none of those, so they save here as in any folder: every tool in a results folder that is a link, by the folder names a call gives
// from it or none, and a tool of each kit in one below a link, with its out_dir below another. A result names the results folder by its
// real path, and an out_dir elsewhere as the call gives it. The files it lists are those in the folder it names, opened by that path,
// and lie where the link leads, which is still the link it was. The tools that start Chrome run with MAKERSMCP_SLOW=1, against a local
// site.
test('a results folder that is a link takes the files of every tool\'s job, and one below a link, with an out_dir below another, those of every kit, which each result lists and which open there', { skip: (process.platform === 'win32' && 'links need rights on Windows') || (!hasFfmpeg && 'ffmpeg is not installed') }, async t => {
  const c = 'acme';
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'makersmcp-links-')));
  const at = (...parts) => path.join(root, ...parts);
  const links = { [at('makersmcp')]: at('disk', 'results'), [at('films')]: at('other-disk', 'films') };
  let site;
  try {
    for (const [link, to] of Object.entries(links)) {
      mkdirSync(to, { recursive: true });
      symlinkSync(to, link);
    }
    if (process.env.MAKERSMCP_SLOW === '1') {
      site = http.createServer(canaryPage(c));
      await new Promise(resolve => site.listen(0, '127.0.0.1', resolve));
    }
    const address = site && `http://127.0.0.1:${site.address().port}/`;
    for (const [setup, baseDir, called] of [
      ['a link', at('makersmcp'), calls => calls],
      ['below a link', at('makersmcp', 'below'), calls => oneOfEachKit(calls).map(([name, args, kit]) => [name, { ...args, out_dir: at('films', kit) }])],
    ]) {
      mkdirSync(baseDir, { recursive: true });
      const calls = called(canaryCalls(c, baseDir, address, address));
      const server = createMcpServer({ backend: judging(new LocalBackend({ baseDir, kitPaths })) });
      const client = new Client({ name: 'test-client', version: '1.0.0' });
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      await server.connect(serverTransport);
      await client.connect(clientTransport);
      const tools = new Set();
      let opened = 0;
      try {
        for (const [name, args] of calls) {
          const label = `${name}, the results folder ${setup}`;
          const result = await ended(client, { name, arguments: args });
          assert.equal(resultFacts(result)?.status, 'done', `${label}: ${text(result)}`);
          tools.add(name);
          if (!kits.flatMap(kit => kit.tools).find(tool => tool.name === name).out) continue;
          const place = baseDir === at('makersmcp') ? [at('disk', 'results'), at('disk', 'results')] : [at('films'), at('other-disk', 'films')];
          assert.ok(resultFacts(result).folder.startsWith(`${place[0]}${path.sep}`), `${label}: ${resultFacts(result).folder}`);
          opened += openedIn(result, place[1], label);
        }
      } finally {
        await client.close();
        await server.close();
      }
      t.diagnostic(`the results folder ${setup}: ${tools.size} tools, ${opened} files opened`);
      if (baseDir === at('makersmcp')) {
        const everyTool = kits.flatMap(kit => kit.tools.map(tool => tool.name)).filter(name => !CANARY_NOWHERE.has(name)).sort();
        assert.deepEqual([...tools].sort(), everyTool.filter(name => site || !CANARY_CHROME_TOOLS.has(name)));
      } else {
        assert.deepEqual(kits.filter(kit => kit.tools.some(tool => tools.has(tool.name))).map(kit => kit.kit).sort(), kitsSaving(site));
      }
    }
    for (const [link, to] of Object.entries(links)) assert.ok(lstatSync(link).isSymbolicLink() && realpathSync(link) === to, link);
  } finally {
    site?.close();
    rmSync(root, { recursive: true, force: true });
  }
});

// makersmcp itself comes to such a folder in three ways, as the program a client starts: by MAKERSMCP_OUT, by ~/makersmcp where it
// cannot save in the folder it was started in, and by that folder, which the system names by its real path, as makersmcp names the
// other two. A tool of each kit saves there, as above.
test('started with MAKERSMCP_OUT a link, with ~/makersmcp one, or in a folder reached through one, makersmcp saves there with every kit', { skip: (process.platform === 'win32' && 'links need rights on Windows') || (!hasFfmpeg && 'ffmpeg is not installed') }, async t => {
  const c = 'acme';
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'makersmcp-links-')));
  const at = (...parts) => path.join(root, ...parts);
  const { MAKERSMCP_OUT, MAKERSMCP_KITS, ...env } = process.env;
  const bin = fileURLToPath(new URL('../dist/index.js', import.meta.url));
  const paths = Object.entries(kitPaths).flatMap(([kit, dir]) => ['--kit-path', `${kit}=${path.resolve(dir)}`]);
  let site;
  try {
    if (process.env.MAKERSMCP_SLOW === '1') {
      site = http.createServer(canaryPage(c));
      await new Promise(resolve => site.listen(0, '127.0.0.1', resolve));
    }
    const address = site && `http://127.0.0.1:${site.address().port}/`;
    mkdirSync(at('home'));
    for (const [setup, link, start, settings] of [
      ['MAKERSMCP_OUT', at('results'), root, { MAKERSMCP_OUT: at('results') }],
      ['~/makersmcp', at('home', 'makersmcp'), path.parse(root).root, { HOME: at('home') }],
      ['the start folder', at('project'), at('project'), {}],
    ]) {
      const real = at('disk', path.basename(link));
      mkdirSync(real, { recursive: true });
      symlinkSync(real, link);
      const calls = oneOfEachKit(canaryCalls(c, link, address, address));
      const client = new Client({ name: 'test-client', version: '1.0.0' });
      try {
        await client.connect(new StdioClientTransport({ command: process.execPath, args: [bin, ...paths], cwd: start, env: { ...env, ...settings }, stderr: 'ignore' }));
        for (const [name, args] of calls) {
          const label = `${name}, ${setup} a link`;
          const result = await ended(client, { name, arguments: args });
          openedIn(result, real, label);
          assert.ok(resultFacts(result).folder.startsWith(`${real}${path.sep}`), `${label}: ${resultFacts(result).folder}`);
        }
      } finally {
        await client.close();
      }
      assert.deepEqual(calls.map(([, , kit]) => kit).sort(), kitsSaving(site), setup);
      assert.ok(lstatSync(link).isSymbolicLink() && realpathSync(link) === real, link);
    }
  } finally {
    site?.close();
    rmSync(root, { recursive: true, force: true });
  }
});

// A kit takes a link on the way to its folder that leads out of a folder one of its files is in for one a project can have brought, and
// writes nothing there. The user's own link to the results folder, as ~/makersmcp to another disk, leads out of the home folder, where
// the user's files can be, so makersmcp gives the kits the results folder by its real path, and names it so in what a person reads. A
// path a call gives through that link, as the user's own words and an earlier version's results have it, is the same path there. A tool
// of each kit that takes a file saves in that folder, given files beside the link, by a folder name and by a path through the link. The
// tool of easyscreenshotkit that does starts Chrome, so it runs with MAKERSMCP_SLOW=1, as above.
test('a results folder that is the user\'s own link takes the files of a job whose inputs are beside that link, for every kit that takes a file', { skip: (process.platform === 'win32' && 'links need rights on Windows') || (!hasFfmpeg && 'ffmpeg is not installed') }, async () => {
  const c = 'acme';
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'makersmcp-links-')));
  const at = (...parts) => path.join(root, ...parts);
  const link = at('home', 'makersmcp');
  const real = at('disk', 'results');
  let site;
  let server;
  let client;
  try {
    mkdirSync(at('home'));
    mkdirSync(real, { recursive: true });
    symlinkSync(real, link);
    if (process.env.MAKERSMCP_SLOW === '1') {
      site = http.createServer(canaryPage(c));
      await new Promise(resolve => site.listen(0, '127.0.0.1', resolve));
    }
    const address = site && `http://127.0.0.1:${site.address().port}/`;
    const beside = value => typeof value === 'string' && existsSync(at('home', value));
    const calls = oneOfEachKit(canaryCalls(c, at('home'), address, address).filter(([, args]) => Object.values(args).some(beside)));
    server = createMcpServer({ backend: judging(new LocalBackend({ baseDir: link, kitPaths })) });
    client = new Client({ name: 'test-client', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    for (const [name, given, kit] of calls) {
      const whole = value => (beside(value) ? at('home', value) : value);
      const args = Object.fromEntries(Object.entries(given).map(([key, value]) => [key, Array.isArray(value) ? value.map(whole) : whole(value)]));
      for (const out_dir of [`new-${kit}`, path.join(link, `through-${kit}`)]) {
        const label = `${name}, saving in ${out_dir}`;
        const result = await ended(client, { name, arguments: { ...args, out_dir } });
        openedIn(result, real, label);
        assert.equal(resultFacts(result).folder, path.join(real, path.basename(out_dir)), label);
        assert.ok(!text(result).includes(link), `${label}: ${text(result)}`);
      }
    }
    assert.deepEqual(calls.map(([, , kit]) => kit).sort(), kitsSaving(site).filter(kit => !['easybrandkit', 'easyfontkit'].includes(kit)));
  } finally {
    await client?.close();
    await server?.close();
    site?.close();
    rmSync(root, { recursive: true, force: true });
  }
});

// A link in the results folder that leads out of it is another thing, as a project or an archive can bring one and a run would write,
// and replace files, wherever it leads. Every kit refuses such an out_dir, one below it, one below a link of the user's
// own to it, and one below a link beside a file it is given that leads out of that file's folder, before it writes anything, in words
// that name out_dir. The refusal comes before any work, but that reframekit reads the video of a crop first: the video given to musicfit
// has no sound, the take given to voiceoverfit is silent, the words given to easycaptionkit and the sound given to easysfxkit start
// after the video ends and the check of limits is given a sound file, which each finds as it reads the files, the brand, font and screenshot kits find no browser, and each
// says so where the folder is no such link, a check of the take or of the film and a look at the video as one that ends well. Nothing is made where the link
// leads, and the topic the result sends to says what to give instead.
const REFUSE_LINKS_OUT = new Map([
  ['fit_music', [{ track: 'no-sound.mp4', length: '6' }, 'ffmpeg finds no sound stream in ']],
  ['analyze_music', [{ track: 'no-sound.mp4' }, 'ffmpeg finds no sound stream in ']],
  ['fit_voice', [{ voice: 'silent.wav', cues: '0,4' }, ' holds no voice: it is silent']],
  ['clean_voice', [{ voice: 'silent.wav' }, ' holds no voice: it is silent']],
  ['check_voice', [{ voice: 'silent.wav' }, 'No voice was found', 'done']],
  ['caption_video', [{ video: 'no-sound.mp4', words: 'late.srt', libass: true }, 'Every word starts after the video ends']],
  ['make_subtitles', [{ video: 'no-sound.mp4', words: 'late.srt' }, 'Every word starts after the video ends']],
  ['reframe_video', [{ video: 'no-sound.mp4', for: ['square'] }]],
  ['plan_reframe', [{ video: 'no-sound.mp4', for: ['square'] }]],
  ['make_gif', [{ video: 'no-sound.mp4' }]],
  ['plan_gif', [{ video: 'no-sound.mp4' }]],
  ['compress_video', [{ video: 'no-sound.mp4', mb: 5 }, 'whole-cover.jpg', 'done']],
  ['check_place_limits', [{ target: 'silent.wav' }, 'it is not a kind of video reframekit reads']],
  ['add_sound_effects', [{ video: 'no-sound.mp4', add: ['9 click'] }, 'is at 9 s, and the video ends at 2 s']],
  ['plan_sound_effects', [{ video: 'no-sound.mp4' }, 'SOUNDS.md', 'done']],
  ['make_brand_kit', [{ url: SITE }, 'No Chrome, Chromium, Edge or Brave found']],
  ['make_font_kit', [{ url: SITE }, 'No Chrome, Chromium, Edge or Brave found']],
  ['take_screenshots', [{ url: SITE }, 'No Chrome, Chromium, Edge or Brave found']],
  ['record_demo_video', [{ url: SITE }, 'No Chrome, Chromium, Edge or Brave found']],
  ['make_launch_film', [{ url: SITE }, 'launch-film needs Chrome']],
  ['plan_launch_film', [{ url: SITE }, 'No Chrome, Chromium, Edge or Brave found']],
  ['make_launch_stills', [{ source: SITE }, 'launch-film needs Chrome']],
  ['make_carousel', [{ outline: '# Find the leak' }, 'easycarouselkit needs Chrome']],
  ['make_press_kit', [{ press: '# One\n\nA light.\n\n## Facts\n\n- Price: 89 euros', lang: 'en' }, 'easypresskit needs Chrome']],
  // No page is opened here: the folder is judged first, and a check in a folder of its own would go to the network.
  ['check_press_page', [{ url: SITE }]],
  ['check_video', [{ film: 'no-sound.mp4' }, 'CHECK.md', 'done']],
]);
test('an out_dir that is a link in the results folder which leads out of it, or lies below one, is refused by every kit before it writes anything, in words that name out_dir, and so is a folder next to a file behind that link', { skip: (process.platform === 'win32' && 'links need rights on Windows, and its launcher /usr/bin/env') || (!hasFfmpeg && 'ffmpeg is not installed') }, async () => {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'makersmcp-links-')));
  const at = (...parts) => path.join(root, ...parts);
  const baseDir = at('project');
  const elsewhere = at('elsewhere');
  const shared = at('project', 'shared');
  // The user's own link to that one, outside the results folder, and a link beside a file there.
  const mine = at('mine');
  const beside = at('files', 'away');
  for (const dir of [baseDir, elsewhere, at('files')]) mkdirSync(dir);
  for (const [to, link] of [[elsewhere, shared], [shared, mine], [elsewhere, beside]]) symlinkSync(to, link);
  const tools = kits.flatMap(kit => kit.tools.filter(tool => tool.out).map(tool => [tool.name, kit.kit]));
  // render_launch_film takes no out_dir: it saves next to its film.json, and is called below.
  assert.deepEqual([...REFUSE_LINKS_OUT.keys(), 'render_launch_film'].sort(), tools.map(([name]) => name).sort());
  let server;
  let client;
  try {
    for (const args of [
      ['-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=10:duration=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', at('files', 'no-sound.mp4')],
      ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono:d=8', at('files', 'silent.wav')],
    ]) {
      const made = spawnSync('ffmpeg', ['-v', 'error', ...args], { timeout: 120_000 });
      assert.equal(made.status, 0, String(made.stderr));
    }
    writeFileSync(at('files', 'late.srt'), '1\n00:00:07,000 --> 00:00:08,000\nHello there\n');
    for (const name of ['no-sound.mp4', 'silent.wav', 'late.srt']) fs.copyFileSync(at('files', name), path.join(baseDir, name));
    server = createMcpServer({ backend: judging(new LocalBackend({ baseDir, kitPaths, launcher: launcherWith(noBrowser(root)) })) });
    client = new Client({ name: 'test-client', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    // Each way to such a folder for the first tool of a kit, and one below the link for the others.
    const met = new Set();
    for (const [name, [args, heard, ends = 'failed']] of REFUSE_LINKS_OUT) {
      const kit = tools.find(([tool]) => tool === name)[1];
      const file = Object.values(args).find(value => typeof value === 'string' && existsSync(at('files', value)));
      const given = Object.fromEntries(Object.entries(args).map(([key, value]) => [key, typeof value === 'string' && existsSync(at('files', value)) ? at('files', value) : value]));
      const real = 'give the folder by its real path as out_dir';
      const ways = [
        ['shared/new', args, `${path.join(shared, 'new')}: ${shared}, on its way, is a link that leads out of the folder ${kit} runs in: ${real}`],
        ['shared', args, `${shared}: it is a link, and ${kit} writes to no folder that is one: give the folder it leads to as out_dir`],
        [path.join(mine, 'new'), args, `${path.join(mine, 'new')}: ${mine}, on its way, leads through a link that leads out of the folder ${kit} runs in: ${real}`],
        ...(file ? [[path.join(beside, 'new'), given, `${path.join(beside, 'new')}: ${beside}, on its way, is a link that leads out of the folder ${at('files', file)} is in: ${real}`]] : []),
      ];
      for (const [out_dir, call, words] of met.has(kit) ? ways.slice(0, 1) : ways) {
        const result = await ended(client, { name, arguments: { ...call, out_dir } });
        assert.equal(resultFacts(result)?.status, 'failed', `${name}, ${out_dir}: ${text(result)}`);
        assert.ok(text(result).includes(words), `${name}, ${out_dir}: ${text(result)}`);
        assert.deepEqual(readdirSync(elsewhere), [], `${name}, ${out_dir}`);
        // The Next line sends to the topic, and says nothing that holds only of a run that began its work.
        const [, topic] = /(?:makersmcp_playbook (\S+)|The (\S+) playbook \(makersmcp_playbook\)) lists this tool's errors and their fixes\.$/.exec(resultFacts(result).next)?.filter(Boolean) ?? [];
        assert.ok(topic, `${name}, ${out_dir}: ${resultFacts(result).next}`);
        assert.match(text(await client.callTool({ name: 'makersmcp_playbook', arguments: { topics: [topic] } })), /, of a link: give another `out_dir`, or the folder it leads to if the user means that one; never remove it\./, topic);
      }
      met.add(kit);
      if (heard === undefined) continue;
      const own = await ended(client, { name, arguments: { ...args, out_dir: `own-${name}` } });
      assert.equal(resultFacts(own)?.status, ends, `${name}: ${text(own)}`);
      assert.ok(text(own).includes(heard), `${name}: ${text(own)}`);
    }
    // With no out_dir, a tool that saves next to the file it is given gets the same answer where that file lies behind the link, and
    // the jobs-and-files topic, which says what folder such a call saves in, says so.
    const files = ['no-sound.mp4', 'silent.wav', 'late.srt'];
    for (const name of files) fs.copyFileSync(at('files', name), path.join(elsewhere, name));
    writeFileSync(path.join(elsewhere, 'film.json'), '{}');
    const before = readdirSync(elsewhere).sort();
    const nextTo = kits.flatMap(kit => kit.tools.filter(tool => tool.out?.flag && tool.out.name.startsWith('{dir:')).map(tool => [tool.name, kit.kit]));
    assert.ok(nextTo.some(([, kit]) => kit === 'launch-film') && nextTo.some(([, kit]) => kit !== 'launch-film'));
    for (const [name, kit] of nextTo) {
      const behind = Object.fromEntries(Object.entries(REFUSE_LINKS_OUT.get(name)[0]).map(([key, value]) => [key, files.includes(value) ? `shared/${value}` : value]));
      const result = await ended(client, { name, arguments: behind });
      assert.equal(resultFacts(result)?.status, 'failed', `${name}, no out_dir: ${text(result)}`);
      assert.ok(text(result).includes(`: ${shared}, on its way, is a link that leads out of the folder ${kit} runs in: give the folder by its real path as out_dir`), `${name}, no out_dir: ${text(result)}`);
      assert.ok(!text(result).includes('--out'), `${name}, no out_dir: ${text(result)}`);
      assert.deepEqual(readdirSync(elsewhere).sort(), before, `${name}, no out_dir`);
    }
    // A render and the stills of a film.json save next to that film.json, wherever it lies, and no out_dir moves them.
    for (const [name, param] of [['render_launch_film', 'film'], ['make_launch_stills', 'source']]) {
      const result = await ended(client, { name, arguments: { [param]: 'shared/film.json' } });
      assert.equal(resultFacts(result)?.status, 'failed', `${name}: ${text(result)}`);
      assert.ok(text(result).includes(`: ${shared}, on its way, is a link that leads out of the folder launch-film runs in: give the film.json by its real path`), `${name}: ${text(result)}`);
      assert.deepEqual(readdirSync(elsewhere).sort(), before, name);
    }
    const jobs = text(await client.callTool({ name: 'makersmcp_playbook', arguments: { topics: ['jobs-and-files'] } }));
    assert.ok(jobs.includes(`each kit refuses one next to a file given through a link in ${baseDir} that leads out of it: give another \`out_dir\`, or the folder the link leads to if the user means that one.`), 'the jobs-and-files topic');
  } finally {
    await client?.close();
    await server?.close();
    rmSync(root, { recursive: true, force: true });
  }
});

// A call that gives no out_dir leaves the folder to makersmcp, which picks it by the site, or beside the file given, and hands it to the
// kit as one given. A project or an archive from someone else can bring a link by that name, as check/ beside its film, and a run
// would write, and replace files of the same names, wherever the link leads, in a folder nobody named. So makersmcp refuses the call,
// for every tool that saves in a folder of its own choice, whether the link leads to a folder or nowhere, and takes the same folder
// from a call that gives it as out_dir, where the kit's own rule on links holds.
test('a folder a tool saves in by default that is a link refuses the call before any job, for every tool, and out_dir gives that folder or another', { skip: process.platform === 'win32' && 'links need rights on Windows' }, async () => {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'makersmcp-links-')));
  const baseDir = path.join(root, 'project');
  const elsewhere = path.join(root, 'elsewhere');
  for (const dir of [baseDir, path.join(baseDir, 'films'), elsewhere]) mkdirSync(dir);
  for (const file of ['film.mp4', 'track.wav', 'take.wav', 'words.srt']) writeFileSync(path.join(baseDir, 'films', file), file);
  const site = { url: 'https://acme.com' };
  const video = { video: 'films/film.mp4' };
  const calls = {
    make_brand_kit: site, make_font_kit: site, take_screenshots: site, record_demo_video: site, make_launch_film: site, plan_launch_film: site,
    make_launch_stills: { source: site.url }, check_video: { film: video.video },
    fit_music: { track: 'films/track.wav', length: '6' }, analyze_music: { track: 'films/track.wav' },
    reframe_video: { ...video, for: ['square'] }, plan_reframe: { ...video, for: ['square'] }, check_place_limits: { target: video.video },
    make_gif: video, plan_gif: video, compress_video: video,
    add_sound_effects: video, plan_sound_effects: video,
    fit_voice: { voice: 'films/take.wav', cues: '0,2' }, clean_voice: { voice: 'films/take.wav' }, check_voice: { voice: 'films/take.wav' },
    caption_video: { ...video, words: 'films/words.srt' }, make_subtitles: { words: 'films/words.srt' }, make_carousel: { outline: '# Find the leak' },
    make_press_kit: { press: '# One\n\nA light.\n\n## Facts\n\n- Price: 89 euros' }, check_press_page: site,
  };
  const tools = kits.flatMap(kit => kit.tools).filter(tool => tool.out?.flag);
  assert.deepEqual(tools.map(tool => tool.name).sort(), Object.keys(calls).sort());
  const context = { baseDir, installed: USED_KITS };
  let server;
  let client;
  try {
    for (const tool of tools) {
      const call = calls[tool.name];
      const { folder } = buildCommand(tool, call, context);
      const refused = { message: `out_dir: the folder ${tool.name} saves in here, ${folder}, is a link: give out_dir another folder, or the one the link leads to if the user means that one.` };
      for (const to of [elsewhere, path.join(root, 'nowhere')]) {
        symlinkSync(to, folder);
        // A tool that saves only in a new or an empty folder goes on to the next free name, past the link, which stays.
        if (tool.out.free) assert.equal(buildCommand(tool, call, context).folder, `${folder}-2`, `${tool.name}, ${to}`);
        else assert.throws(() => buildCommand(tool, call, context), refused, `${tool.name}, ${to}`);
        assert.equal(buildCommand(tool, { ...call, out_dir: folder }, context).folder, folder, tool.name);
        assert.equal(buildCommand(tool, { ...call, out_dir: elsewhere }, context).folder, elsewhere, tool.name);
        fs.unlinkSync(folder);
      }
    }
    const words = 'A call that gives no `out_dir` starts nothing where the folder its tool would save in is a link, as a project from someone else can hold one that leads into a folder of yours: give `out_dir` another folder, or the one the link leads to if you mean that one. No kit saves in a folder that is a link either, nor below one that leads out of the folder all of them go in or out of the folder of a file you give, as next to a video in a folder that is a link to another disk: there too, give `out_dir` another folder, or the one the link leads to if you mean that one. The folder all of them go in can be a link, as to one on another disk: makersmcp gives the kits the folder it leads to, and names that one in its answers.';
    assert.ok(readFileSync(new URL('../README.md', import.meta.url), 'utf8').includes(words));
    // As a client meets it, with a report of the user's own where the link leads.
    writeFileSync(path.join(elsewhere, 'CHECK.md'), 'mine');
    symlinkSync(elsewhere, path.join(baseDir, 'films', 'check'));
    server = createMcpServer({ backend: new LocalBackend({ baseDir, kitPaths }) });
    client = new Client({ name: 'test-client', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    const result = await client.callTool({ name: 'check_video', arguments: calls.check_video });
    assert.equal(result.isError, true);
    assert.match(text(result), /^## Check a video: not started\n/);
    assert.ok(text(result).includes(`out_dir: the folder check_video saves in here, ${path.join(baseDir, 'films', 'check')}, is a link: give out_dir another folder, or the one the link leads to if the user means that one.`), text(result));
    assert.equal(readFileSync(path.join(elsewhere, 'CHECK.md'), 'utf8'), 'mine');
  } finally {
    await client?.close();
    await server?.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('launch-film, from a temp folder it starts Chrome from, refuses a social profile with easybrandkit\'s words, and a film it planned but could not render leaves the earlier plan and film as they were', { skip: (process.platform === 'win32' && 'its launcher needs /usr/bin/env') || LAUNCH_FILM_TEMP }, async () => {
  const bench = await refusalBench();
  const { baseDir, run } = bench;
  try {
    await refusedAsListed(bench, LAUNCH_FILM_CHROME_REFUSALS);

    // Given a brand kit and the page's words, make_launch_film plans without a browser and fails at the render: the plan stays
    // in the run's own folder, and the earlier plan and film are as they were, as the Next line says.
    mkdirSync(path.join(baseDir, 'kit'));
    writeFileSync(path.join(baseDir, 'kit', 'brand.json'), JSON.stringify({ version: 1, name: 'Acme', url: SITE, colors: [{ hex: '#1f6f4a', role: 'button' }, { hex: '#f4efe6', role: 'surface' }], logos: [], screenshots: [] }));
    writeFileSync(path.join(baseDir, 'page-words.json'), JSON.stringify({ lang: 'en', title: 'Acme: plants, remembered', description: 'Acme tells you which plant needs water today.', siteName: 'Acme',
      headings: [{ level: 1, text: 'Keep every plant alive', after: 'Acme tells you which plant needs water today.' }, { level: 2, text: 'Every pot, every window', after: 'It learns from each one.' }], ctas: ['Start for free'], paragraphs: [], jsonld: [] }));
    // A script in Chrome's place passes launch-film's look before any work and renders nothing.
    const planned = await run('make_launch_film', { url: SITE, brand: 'kit', words: 'page-words.json' }, EARLIER.film, 'a Chrome script');
    const { folder } = planned;
    assert.equal(resultFacts(planned.result)?.status, 'failed', text(planned.result));
    assert.match(text(planned.result), /Planned \d+ clips in the \w+ look/);
    assert.deepEqual(planned.after, planned.before, 'the failed film left its folder as it was');
    for (const file of ['film.json', 'words.json', 'film.mp4', 'film.timeline.json']) assert.equal(readFileSync(path.join(folder, file), 'utf8'), EARLIER.film[file], file);
    assert.ok(planned.next.includes(`Unless its reason says otherwise, a run that fails leaves ${folder} as it was: an earlier plan, brand/ and film there are as they were.`), planned.next);
  } finally {
    await bench.close();
  }
});

test('a file the call gives that a demo run writes over in its folder, like a steps file saved as its steps.json, stops the call before the job starts', async () => {
  const baseDir = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-runfiles-'));
  // No browser for the kit, which the launcher sets: a call that starts fails as the kit starts one.
  const posix = process.platform !== 'win32';
  const env = { ...process.env };
  for (const name of ['CHROME_PATH', 'LAUNCH_FILM_CHROME']) delete env[name];
  const server = createMcpServer({ backend: new LocalBackend({ baseDir, kitPaths, env, ...(posix ? { launcher: launcherWith(noBrowser(baseDir)) } : {}) }) });
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  const steps = `${JSON.stringify({ url: SITE, steps: [{ visit: SITE }, { wait: 1 }] })}\n`;
  const write = (file, body) => {
    mkdirSync(path.dirname(path.join(baseDir, file)), { recursive: true });
    writeFileSync(path.join(baseDir, file), body);
  };
  const call = args => ended(client, { name: 'record_demo_video', arguments: { url: SITE, ...args } });
  try {
    const earlierIn = folder => Object.fromEntries(Object.entries(EARLIER.demo).map(([name, body]) => [`${folder}/${name}`, body]));
    // The folder the demo saves in without out_dir.
    const own = 'easyscreenshotkit-demo-acme.example.com';
    const refused = [
      // The user's steps file, saved in the demo's folder as steps.json.
      [{ steps: 'one/steps.json', out_dir: 'one' }, { 'one/steps.json': steps }, 'steps', 'steps.json', 'one'],
      // An earlier demo's poster as the backdrop, which the run deletes before it records.
      [{ background: 'two/poster.png', out_dir: 'two' }, earlierIn('two'), 'background', 'poster.png', 'two'],
      // Its GIF, a picture the backdrop takes too.
      [{ background: 'five/demo.gif', out_dir: 'five' }, earlierIn('five'), 'background', 'demo.gif', 'five'],
      // A steps file saved as steps.json in the folder the demo saves in by default, with no out_dir.
      [{ steps: `${own}/steps.json` }, { [`${own}/steps.json`]: steps }, 'steps', 'steps.json', own],
    ];
    if (posix) refused.push([{ steps: 'mine.json', out_dir: 'three' }, { 'mine.json': steps }, 'steps', 'steps.json', 'three']);
    for (const [args, files, param, name, folder] of refused) {
      for (const [file, body] of Object.entries(files)) write(file, body);
      // The fifth: the folder's steps.json is a link to the steps file the call gives by its own path.
      if (folder === 'three') {
        mkdirSync(path.join(baseDir, 'three'));
        symlinkSync(path.join(baseDir, 'mine.json'), path.join(baseDir, 'three', 'steps.json'));
      }
      const before = filesIn(path.join(baseDir, folder));
      const result = await call(args);
      const label = JSON.stringify(args);
      assert.equal(result.isError, true, label);
      assert.equal(resultFacts(result), undefined, `${label}: no job started`);
      assert.match(text(result), /^## Demo video of a website: not started\n\n/, label);
      const given = path.join(baseDir, args[param]);
      assert.ok(text(result).includes(`${param}: ${given} is the ${name} of ${path.join(baseDir, folder)}, where record_demo_video saves, and a run there writes over that file. Give it another name or folder, or give another out_dir.`), text(result));
      assert.deepEqual(filesIn(path.join(baseDir, folder)), before, `${label} left the folder as it was`);
    }
    // Under any other name the steps file may sit in the demo's folder: the run starts, and fails here for want of a browser, leaving it.
    if (posix) {
      write('four/app.json', steps);
      const started = await call({ steps: 'four/app.json', out_dir: 'four' });
      assert.equal(resultFacts(started)?.status, 'failed', text(started));
      assert.match(text(started), /No Chrome, Chromium, Edge or Brave found/);
      assert.deepEqual(filesIn(path.join(baseDir, 'four')), ['app.json']);
      assert.ok(resultFacts(started).next.endsWith(` leaves ${path.join(baseDir, 'four')} as it was, an earlier demo there too.`), resultFacts(started).next);
    }
    // A kit file whose runFiles names anything but a file in the folder itself is refused when it is read.
    const screenshots = kits.find(kit => kit.kit === 'easyscreenshotkit');
    for (const runFiles of [['frames/demo.mp4'], ['../demo.mp4'], []]) {
      const broken = structuredClone(screenshots);
      broken.tools.find(tool => tool.name === 'record_demo_video').out.runFiles = runFiles;
      assert.throws(() => validateKitDefinition(broken), /record_demo_video: out\.runFiles names the files a run writes in its folder, like demo\.mp4/, JSON.stringify(runFiles));
    }
  } finally {
    await client.close();
    await server.close();
    rmSync(baseDir, { recursive: true, force: true });
  }
});

/** The installed easybrandkit's lib folder, where folder.js reads an earlier kit and facts.js names the fact files. */
const easybrandkitLib = () => path.join(resolveKit(kits.find(kit => kit.kit === 'easybrandkit'), kitPaths).dir, 'skills', 'easybrandkit', 'scripts', 'lib');

// makersmcp takes a file of an earlier brand kit for the kit's own, which a run replaces, by the places each brand kind's lists name
// in its marker (listedIn in src/args.ts) and the names the kind gives (kitMarker), and easybrandkit by its kitFiles in
// lib/folder.js, which takes only the names of LISTED there since 0.5.1. Neither is exported, so both are taken from the file's text
// as they are: a later easybrandkit that reads its kit another way fails here instead of passing. The places are held with every
// name that starts with no dot taken too, as most of the markers name files no kit gives.
test('the names a brand.json lists for makersmcp are those the installed easybrandkit\'s kitFiles takes for an earlier kit\'s', async () => {
  const { listedIn } = await import('../dist/args.js');
  const { ownNames } = await import('../dist/patterns.js');
  const source = readFileSync(path.join(easybrandkitLib(), 'folder.js'), 'utf8');
  const found = /^function kitFiles\(kit\) \{\n[^]*?\n\}$/m.exec(source);
  assert.ok(found, 'kitFiles in easybrandkit\'s lib/folder.js, as a function of its own');
  const names = /^const LISTED = \/(.*)\/;$/m.exec(source);
  assert.ok(names, 'LISTED in easybrandkit\'s lib/folder.js, a pattern on a line of its own');
  const kitFiles = (marker, taken) => new Function('path', 'LISTED', `${found[0]}\nreturn kitFiles;`)(path, taken)(marker).sort();
  const markers = [
    { version: 1, logos: [{ file: 'logo-01.png', svg: 'logo-01.svg' }, { file: 'logo-02.png' }], screenshots: [{ file: 'screen-01.png' }], card: { file: 'card.png' }, stores: [{ type: 'appstore', assets: [{ file: 'appstore-icon.png' }, { file: 'appstore-shot-01.jpg' }] }] },
    { logos: { file: 'logo-01.png', svg: 'logo-01.svg' }, screenshots: { file: 'screen-01.png' }, stores: { assets: { file: 'icon.png' } } },
    { logos: [{ file: 'logo-01.png' }], card: [{ file: 'notes.md' }] },
    [{ version: 1, logos: [{ file: 'logo-01.png' }], card: { file: 'card.png' } }],
    { logos: [[{ file: 'a.png' }], [[{ file: 'b.png' }]]], screenshots: [{ file: ['c.png'] }], stores: [[{ assets: [{ file: 'd.png' }] }], { assets: [[{ file: 'e.png' }]] }] },
    { logos: [{ file: 7 }, { file: null }, { file: { name: 'x.png' } }, { svg: true }, null, 'logo.png', 3], card: { file: [] }, screenshots: [{ file: false }] },
    { logos: [{ file: '.hidden.png' }, { file: 'dir/.x.png' }, { file: './y.png' }, { file: '..' }] },
    { logos: [{ file: 'logo.png/' }, { file: 'a/b/c.png' }, { file: 'a\\b.png' }, { file: '/' }] },
    { logos: [{ file: '' }], card: { file: '' }, stores: [{ assets: [{ file: '' }] }] },
    { logos: null, screenshots: false, card: null, stores: 0 },
    { logos: 'logo.png', card: 'card.png', stores: 'store', screenshots: 5 },
    { card: { file: 'card.png', svg: 'card.svg' }, logos: [{ svg: 'only.svg' }], stores: [{ assets: { file: 'one.png' } }] },
    { logos: [{ file: 'acme.png', svg: 'Logo-01.svg' }, { file: 'logo-1.png' }, { file: 'logo-100.png' }, { file: 'old/logo-02.png' }], stores: [{ assets: [{ file: 'x-shot-1.jpg' }, { file: 'x-shot-01.jpg' }, { file: 'tiktok-icon.png' }] }] },
    'brand.json', 7,
  ];
  for (const definition of kits) {
    for (const tool of definition.tools) {
      for (const [name, kind] of Object.entries(tool.out?.replaces ?? {})) {
        if (kind.marker !== 'brand.json') continue;
        assert.equal(`^(?:${kind.names})$`, names[1], `${tool.name}, ${name}: names is LISTED of easybrandkit`);
        for (const marker of markers) {
          const listed = kind.lists.flatMap(where => listedIn(marker, where)).sort();
          for (const taken of [/^[^.]/, ownNames(kind.names, true)]) {
            assert.deepEqual(listed.filter(file => taken.test(file)), kitFiles(marker, taken), `${tool.name}, ${name}: ${JSON.stringify(marker)}`);
          }
        }
      }
    }
  }
});

// Every brand kit easybrandkit writes holds brand.json, BRAND.md, _brand.yml and its fact files, whatever its brand.json lists
// (KIT_NAMES in its lib/folder.js), and replaces them in an earlier kit, so each brand kind's marker and files hold them all.
test('each brand kind\'s marker and files hold every name the installed easybrandkit writes in every kit', () => {
  const lib = easybrandkitLib();
  const line = 'const KIT_NAMES = ["brand.json", "BRAND.md", "_brand.yml", ...FACT_FILES];';
  assert.ok(readFileSync(path.join(lib, 'folder.js'), 'utf8').split('\n').includes(line), `easybrandkit's lib/folder.js has no line ${line}`);
  const { FACT_FILES } = createRequire(import.meta.url)(path.join(lib, 'facts.js'));
  assert.ok(Array.isArray(FACT_FILES) && FACT_FILES.length, 'facts.js exports FACT_FILES');
  const written = ['brand.json', 'BRAND.md', '_brand.yml', ...FACT_FILES];
  let kinds = 0;
  for (const definition of kits) {
    for (const tool of definition.tools) {
      for (const [name, kind] of Object.entries(tool.out?.replaces ?? {})) {
        if (kind.marker !== 'brand.json') continue;
        kinds += 1;
        const own = new Set([kind.marker, ...(kind.files ?? [])]);
        assert.deepEqual(written.filter(file => !own.has(file)), [], `${tool.name}, ${name}`);
      }
    }
  }
  assert.ok(kinds >= 3, `${kinds} brand kinds`);
});

// makersmcp names the folder of {host} as launch-film's folderFor in its bin/launch-film.js names its own, for the hosts launch-film
// takes and for those it refuses before it names a folder, which its own judgement of the call refuses (src/judge.ts). folderFor is
// not exported, so it is taken from the file's text as it is: a later launch-film that names its folder another way fails here.
test('the folder makersmcp names for a launch-film address is the one the installed launch-film\'s folderFor names', () => {
  const film = kits.find(kit => kit.kit === 'launch-film');
  const source = readFileSync(path.join(resolveKit(film, kitPaths).dir, 'bin', 'launch-film.js'), 'utf8');
  const found = /^function folderFor\(url, flags\) \{\n[^]*?\n\}$/m.exec(source);
  assert.ok(found, 'folderFor in launch-film\'s bin/launch-film.js, as a function of its own');
  const folderFor = new Function('path', `${found[0]}\nreturn folderFor;`)(path);
  const tools = film.tools.filter(entry => entry.out?.name.includes('{host}'));
  assert.deepEqual(tools.map(entry => entry.name), ['make_launch_film', 'plan_launch_film', 'make_launch_stills']);
  const urls = [
    'https://linear.app', 'https://www.linear.app/pricing', 'HTTPS://WWW.Linear.APP:8443/x', 'https://www.', 'https://acme.com.', 'https://www.www.acme.com',
    'https://wwwx.acme.com', 'https://../', 'https://a_b.com', 'https://a~b.com/', 'https://a%5Fb.com', 'https://[2001:db8::1]:8443/', 'https://b\u00fccher.de',
  ];
  const baseDir = fs.realpathSync(mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kit-')));
  try {
    for (const url of urls) {
      const own = path.basename(folderFor(url, {}));
      for (const entry of tools) {
        const key = Object.keys(entry.params).find(name => entry.params[name].type === 'url' || entry.params[name].type === 'url_or_path');
        assert.equal(path.basename(buildCommand(entry, { [key]: url }, { baseDir, installed: USED_KITS }).folder), own, `${entry.name} ${url}`);
      }
    }
  } finally {
    rmSync(baseDir, { recursive: true, force: true });
  }
});

// A brand kind's lists mark with [] each step easybrandkit reads as a list or one value, never the place itself, which names a
// file only as a text; a parameter's reads keep their own form, where a list on the way is read item by item, with no mark.
test('a kit file takes [] after a step of a list in a marker, not at its place, and no [] in reads', () => {
  const film = kits.find(kit => kit.kit === 'launch-film');
  validateKitDefinition(film);
  const plan = kit => kit.tools.find(entry => entry.name === 'plan_launch_film');
  for (const lists of [['logos[].file[]'], ['logos.[].file'], ['[].file'], ['logos[]']]) {
    const broken = structuredClone(film);
    plan(broken).out.replaces.brand.lists = lists;
    assert.throws(() => validateKitDefinition(broken), /lists are places in the marker, like logos\[\]\.file/, JSON.stringify(lists));
  }
  const reads = structuredClone(film);
  reads.tools.find(entry => entry.name === 'render_launch_film').params.film.reads = ['clips[].image'];
  assert.throws(() => validateKitDefinition(reads), /reads lists places in the file, like brand or clips\.image/);
});

// A call of a name every JavaScript object has, one of Object.prototype's, is answered as one of a tool the server does not
// have (src/unknown-tool.ts), so a kit's tool may not take such a name: constructor is the only one that is snake_case.
test('a kit tool named like a name every JavaScript object has is refused, as no call could reach it', () => {
  const broken = structuredClone(kits.find(kit => kit.kit === 'musicfit'));
  broken.tools[0].name = 'constructor';
  assert.throws(() => validateKitDefinition(broken), /tool name "constructor" is a name every JavaScript object has, which no tool may take/);
  for (const kit of kits) for (const tool of kit.tools) assert.equal(Object.hasOwn(Object.prototype, tool.name), false, tool.name);
});

// A kit whose input is params gets its call as one JSON object on its stdin: a tool of it with args would put values on a command
// line, a positional parameter needs a member of stdin, and each member comes once, so no value of the call is lost, the member a
// kit of uses gets its script by among them, which no parameter's flag, stdin or out may give too.
test('a kit file whose input is params is held to it as it loads: stdin in place of args, each positional parameter in stdin and each member once, a used kit\'s too', () => {
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/paramskit.json', import.meta.url), 'utf8'));
  assert.doesNotThrow(() => validateKitDefinition(fixture));
  const broken = (change, at = 0) => {
    const copy = structuredClone(fixture);
    change(copy, copy.tools[at]);
    return () => validateKitDefinition(copy);
  };
  assert.throws(broken((kit, tool) => { tool.args = ['{source}']; }), /params_make: a kit whose input is params takes no args/);
  assert.doesNotThrow(broken((kit, tool) => { tool.uses = { '--with': 'otherkit' }; }));
  // A parameter's flag, out's, a member of stdin: each gives a member before the used kit's.
  for (const flag of ['--deep', '--out', '--command', '--sizes']) {
    assert.throws(broken((kit, tool) => { tool.uses = { [flag]: 'otherkit' }; }), new RegExp(`params_make: the member "${flag.slice(2)}" is given twice, by uses' flag ${flag} and before it`), flag);
  }
  assert.throws(broken((kit, tool) => { tool.params.brand.flag = '--fakekit'; }, 1), /params_plan: the member "fakekit" is given twice, by uses' flag --fakekit and before it/);
  for (const uses of [['otherkit'], {}, { with: 'otherkit' }, { '--with': 1 }, { '--with': '' }, null]) {
    assert.throws(broken((kit, tool) => { tool.uses = uses; }), /params_make\.uses names, by each flag that takes another kit's script, that kit/, JSON.stringify(uses));
  }
  // usesUnless goes with uses, in a params kit as in any other.
  assert.throws(broken((kit, tool) => { delete tool.uses; }, 1), /params_plan\.usesUnless names parameters of params_plan that take a file/);
  assert.throws(broken((kit, tool) => { delete tool.stdin; }), /params_make: stdin is an object of the members the kit reads/);
  assert.throws(broken((kit, tool) => { delete tool.stdin.source; }), /params_make\.source: needs a flag or a place in stdin/);
  assert.throws(broken((kit, tool) => { tool.stdin.source = '{sauce}'; }), /params_make: stdin\.source uses \{sauce\}, which is not a parameter/);
  assert.throws(broken((kit, tool) => { tool.stdin.source = 'from {source}'; }), /params_make: stdin\.source is a text without braces, or \{<param>\} alone/);
  assert.throws(broken((kit, tool) => { tool.stdin.deep = 'yes'; }), /params_make: the member "deep" is given twice, by deep's flag --deep and before it/);
  assert.throws(broken((kit, tool) => { tool.stdin.out = 'here'; }), /params_make: the member "out" is given twice, by out\.flag --out and before it/);
  assert.throws(broken((kit, tool) => { tool.params.count.flag = '--deep'; }), /params_make: the member "deep" is given twice, by count's flag --deep and before it/);
  assert.throws(broken((kit, tool) => { tool.stdin.Command = 'make'; }), /params_make: stdin\.Command gives the member "Command"/);
  assert.throws(broken((kit, tool) => { tool.params.words.required = false; tool.stdin.words = '{words}'; delete tool.params.words.flag; }), /params_make\.words: a positional parameter must be required/);
  assert.throws(broken(kit => { kit.input = 'stdin'; }), /input is "params"/);
  // A command line kit, as the fixture fakekit is, has args and no stdin.
  const fakekit = JSON.parse(readFileSync(new URL('./fixtures/fakekit.json', import.meta.url), 'utf8'));
  assert.doesNotThrow(() => validateKitDefinition(fakekit));
  fakekit.tools[0].stdin = { url: '{url}' };
  assert.throws(() => validateKitDefinition(fakekit), /fake_make: stdin is for a kit whose input is params/);
  delete fakekit.tools[0].stdin;
  delete fakekit.tools[0].args;
  assert.throws(() => validateKitDefinition(fakekit), /fake_make: args is a list of the kit's positional arguments/);
});

// A switch a tool always gives, as analyze_music gives musicfit's --analyze and plan_reframe reframekit's --plan, is a member of
// its stdin set to true, which the kit reads as that switch given: buildCommand writes it as true, never as the text "true". Only
// true: a fixed false would give the kit nothing a switch left out does not, and a number, null, a list or an object is no
// member a template gives. The member counts once, as any other does.
test('a params kit\'s stdin takes true for a switch its tool always gives, which the kit gets as true, and no other value but a text', () => {
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/paramskit.json', import.meta.url), 'utf8'));
  const switched = change => {
    const copy = structuredClone(fixture);
    change(copy.tools[0]);
    return copy;
  };
  const planned = switched(tool => { tool.stdin.plan = true; });
  assert.doesNotThrow(() => validateKitDefinition(planned));
  for (const value of [false, 0, 1, null, [], ['true'], {}]) {
    assert.throws(() => validateKitDefinition(switched(tool => { tool.stdin.plan = value; })), /params_make: stdin\.plan is a text, \{<param>\} for a parameter's value, or true for a switch the tool always gives/, JSON.stringify(value));
  }
  // A switch's flag gives nothing but the true that is there, so it stands beside no true of the same member.
  assert.throws(() => validateKitDefinition(switched(tool => { tool.stdin.deep = true; })), /params_make: the member "deep" is given twice, by deep's flag --deep and before it/);
  const baseDir = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-params-'));
  try {
    writeFileSync(path.join(baseDir, 'take.wav'), 'RIFF');
    const [tool] = planned.tools;
    const command = buildCommand(tool, { source: 'take.wav' }, { baseDir, installed: USED_KITS });
    assert.deepEqual(command.args, ['--params', '-']);
    assert.deepEqual(JSON.parse(command.stdin), { command: 'make', source: path.join(baseDir, 'take.wav'), plan: true, out: path.join(baseDir, 'paramskit-take') });
    assert.ok(command.stdin.includes('"plan":true'), command.stdin);
  } finally {
    rmSync(baseDir, { recursive: true, force: true });
  }
});

// easysfxkit looks at a whole video with "look": true and at stretches of it with their times in the same member, so plan_sound_effects
// gives it true and has a parameter look beside it: the call's value stands in place of true, and true where the call has none. Any
// other member two places give is still refused as the kit file loads, as one of the two values would be lost.
test('a member of stdin that is true gives way to the value of one parameter of the same member, and stays where the call has none', () => {
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/paramskit.json', import.meta.url), 'utf8'));
  const changed = change => {
    const copy = structuredClone(fixture);
    change(copy.tools[0]);
    return copy;
  };
  const baseDir = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-params-'));
  try {
    writeFileSync(path.join(baseDir, 'take.wav'), 'RIFF');
    const lineFor = (definition, input) => JSON.parse(buildCommand(definition.tools[0], { source: 'take.wav', ...input }, { baseDir, installed: USED_KITS }).stdin);
    // Each kind of parameter but a switch, by the member its flag names, with what it writes there and what leaves the true: no
    // value, and a list or a repeat with nothing in it.
    for (const [member, given, written, nothing] of [
      ['count', { count: 5 }, 5, [{}]],
      ['sizes', { sizes: ['a', 'b'] }, 'a,b', [{}, { sizes: [] }]],
      ['page', { page: ['a', 'b'] }, ['a', 'b'], [{}, { page: [] }]],
      ['words', { words: 'a\nb' }, 'a\nb', [{}]],
    ]) {
      const definition = changed(tool => { tool.stdin[member] = true; });
      assert.doesNotThrow(() => validateKitDefinition(definition), member);
      assert.deepEqual(lineFor(definition, given)[member], written, member);
      for (const input of nothing) assert.equal(lineFor(definition, input)[member], true, `${member} ${JSON.stringify(input)}`);
    }
    // The member and not the parameter's name says which it is.
    const other = changed(tool => { tool.stdin.look = true; tool.params.count.flag = '--look'; });
    assert.doesNotThrow(() => validateKitDefinition(other));
    assert.equal(lineFor(other, { count: 2 }).look, 2);
    assert.equal(lineFor(other, {}).look, true);
  } finally {
    rmSync(baseDir, { recursive: true, force: true });
  }
  const twice = (change, words) => assert.throws(() => validateKitDefinition(changed(change)), words);
  twice(tool => { tool.stdin.count = '5'; }, /the member "count" is given twice, by count's flag --count and before it/);
  twice(tool => { tool.stdin.count = '{source}'; }, /the member "count" is given twice, by count's flag --count and before it/);
  twice(tool => { tool.stdin.count = true; tool.params.sizes.flag = '--count'; }, /the member "count" is given twice, by count's flag --count and before it/);
  twice(tool => { tool.stdin.out = true; }, /the member "out" is given twice, by out\.flag --out and before it/);
  twice(tool => { tool.stdin.with = true; tool.uses = { '--with': 'otherkit' }; }, /the member "with" is given twice, by uses' flag --with and before it/);
});

test('buildCommand makes a params kit\'s call one line of JSON after the checks it makes of any call, and --params - its arguments', () => {
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/paramskit.json', import.meta.url), 'utf8'));
  const [tool] = fixture.tools;
  const baseDir = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-params-'));
  try {
    writeFileSync(path.join(baseDir, 'take.wav'), 'RIFF');
    const command = buildCommand(tool, { source: 'take.wav', words: 'a\n"b"\u2028c', deep: false, plain: false, page: [], sizes: [], count: 5 }, { baseDir, installed: USED_KITS });
    assert.deepEqual(command.args, ['--params', '-']);
    assert.doesNotMatch(command.stdin, /\n/);
    const folder = path.join(baseDir, 'paramskit-take');
    assert.deepEqual(JSON.parse(command.stdin), { command: 'make', source: path.join(baseDir, 'take.wav'), words: 'a\n"b"\u2028c', 'no-plain': true, count: 5, out: folder });
    assert.equal(command.folder, folder);
    assert.deepEqual(command.inputs, { source: path.join(baseDir, 'take.wav') });
    // The checks of any call hold: a file that is not there, a required value left out, and a path outside under confine.
    assert.throws(() => buildCommand(tool, { source: 'none.wav' }, { baseDir, installed: USED_KITS }), /source: there is nothing at /);
    assert.throws(() => buildCommand(tool, { source: '' }, { baseDir, installed: USED_KITS }), /source/);
    assert.throws(() => buildCommand(tool, { source: '/etc/hostname' }, { baseDir, installed: USED_KITS, confine: true }), /source: .*outside/);
  } finally {
    rmSync(baseDir, { recursive: true, force: true });
  }
});

// A number or integer parameter of a params kit reaches the kit as a JSON number, the one the call gave, which such a kit takes as
// that number and holds to its flag's bounds: a number under a millionth stays that number, where String writes it as the text 1e-7,
// which musicfit 0.2.3's reader of --duck refuses. Any other value a backend called without the handler gives there goes in as the
// text its flag would get, as it would on a command line: a text as it is, and a number that is not finite as String writes it, as
// JSON would write it as null. A positional number of stdin goes in as its number too.
test('buildCommand writes a params kit\'s number or integer as a JSON number, and any other value there as the text its flag would get', () => {
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/paramskit.json', import.meta.url), 'utf8'));
  const [tool] = fixture.tools;
  tool.params.speed = { type: 'number', flag: '--speed', min: 0, max: 2, description: 'A number.' };
  assert.doesNotThrow(() => validateKitDefinition(fixture));
  const baseDir = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-params-'));
  try {
    writeFileSync(path.join(baseDir, 'take.wav'), 'RIFF');
    const built = (input, which = tool) => buildCommand(which, { source: 'take.wav', ...input }, { baseDir, installed: USED_KITS }).stdin;
    const line = built({ count: 5, speed: 1e-7 });
    assert.equal(JSON.parse(line).count, 5);
    assert.equal(JSON.parse(line).speed, 1e-7);
    assert.ok(line.includes('"count":5') && line.includes('"speed":1e-7'), line);
    assert.equal(JSON.parse(built({ speed: 0 })).speed, 0);
    for (const [given, sent] of [['4', '4'], [' 4 ', ' 4 '], [NaN, 'NaN'], [Infinity, 'Infinity'], [-Infinity, '-Infinity']]) {
      assert.equal(JSON.parse(built({ count: given })).count, sent, String(given));
    }
    const placedCount = structuredClone(fixture);
    const [positional] = placedCount.tools;
    positional.stdin.count = '{count}';
    delete positional.params.count.flag;
    positional.params.count.required = true;
    assert.doesNotThrow(() => validateKitDefinition(placedCount));
    assert.equal(JSON.parse(built({ count: 3 }, positional)).count, 3);
    assert.equal(JSON.parse(built({ count: '3' }, positional)).count, '3');
  } finally {
    rmSync(baseDir, { recursive: true, force: true });
  }
});

// voiceoverfit 0.2.1 takes a finite JSON number for each of its numbers and reads it as its flag's value is read: readObject takes
// a text or a finite number and keeps the number as JavaScript writes it, which the reader of its flags' numbers takes in exponent
// form too, and parseFps as a plain number, as every frame rate it takes is written; its own params tests hold the same ("A number as
// JSON writes one", test/params.test.js). So fit_voice's numbers reach it as the numbers the call gave, a lead under a millionth
// among them, and its dry run reads each as that number.
test('fit_voice\'s numbers reach voiceoverfit as JSON numbers, which its dry run reads as the numbers the call gave', { skip: !hasFfmpeg && 'its dry run needs ffmpeg' }, () => {
  const kit = kits.find(entry => entry.kit === 'voiceoverfit');
  const installed = resolveKit(kit, kitPaths);
  assert.ok(installed.script, `voiceoverfit cannot run here: ${installed.reason}`);
  const code = readFileSync(installed.script, 'utf8');
  for (const line of [
    'if (!list && !(typeof value === "string" || (kind !== "skip" && typeof value === "number" && Number.isFinite(value)))) throw new Error(',
    'r.raw.set(name, typeof value === "number" ? String(value) : list ? [...value] : value);',
    'if (!/^-?(\\d+(\\.\\d*)?|\\.\\d+)(e[-+]?\\d+)?$/i.test(String(value).trim()) || !(n >= min && n <= max)) throw new Error(',
    'const m = /^(\\d+(?:\\.\\d+)?)(?:\\/(\\d+(?:\\.\\d+)?))?$/.exec(String(value).trim());',
  ]) assert.ok(code.includes(line), `voiceoverfit reads its numbers another way now: ${line}`);
  const tool = kit.tools.find(entry => entry.name === 'fit_voice');
  const numbers = { lufs: -14, lead: 1e-7, gap: 0.25, max_speed: 1.25, fps: 29.97 };
  for (const name of Object.keys(numbers)) assert.equal(tool.params[name].type, 'number', name);
  const baseDir = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-params-'));
  try {
    const take = path.join(baseDir, 'take.wav');
    writeFileSync(take, '');
    const command = buildCommand(tool, { voice: 'take.wav', cues: '0,4', ...numbers }, { baseDir, installed: new Map([[kit.kit, installed]]) });
    // The take is gone again before the kit starts, as a dry run takes a file that is not there yet.
    rmSync(take);
    const object = JSON.parse(command.stdin);
    assert.deepEqual([object.lufs, object.lead, object.gap, object['max-speed'], object.fps], [-14, 1e-7, 0.25, 1.25, 29.97]);
    assert.ok(command.stdin.includes('"lead":1e-7'), command.stdin);
    const run = spawnSync(process.execPath, [installed.script, ...command.args], {
      cwd: baseDir, encoding: 'utf8', timeout: 60_000, input: `${JSON.stringify({ ...object, 'dry-run': true, json: true })}\n`,
    });
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(JSON.parse(run.stdout).settings, { cues: '0,4', fps: 29.97, lufs: -14, lead: 1e-7, gap: 0.25, maxSpeed: 1.25 });
  } finally {
    rmSync(baseDir, { recursive: true, force: true });
  }
});

// A definition no load checked, as one a service hands LocalBackend itself, may give stdin any value: buildCommand writes a member
// only as true or as a text, as a kit file gives one, and any other value, an object among them, starts nothing, so no object reaches
// the kit nested in its line.
test('buildCommand writes a member of stdin only as true or a text, and a definition that gives any other value starts nothing', async () => {
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/paramskit.json', import.meta.url), 'utf8'));
  const paramsDir = fileURLToPath(new URL('./fixtures/paramskit', import.meta.url));
  const baseDir = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-params-'));
  const words = 'params_make: stdin.injected is neither a text nor true, as a kit file gives each member of stdin, so nothing was started.';
  const injected = value => {
    const copy = structuredClone(fixture);
    copy.tools[0].stdin.injected = value;
    return copy;
  };
  try {
    writeFileSync(path.join(baseDir, 'take.wav'), 'RIFF');
    for (const value of [{ nested: true }, ['x'], 5, null, false]) {
      assert.throws(() => buildCommand(injected(value).tools[0], { source: 'take.wav' }, { baseDir, installed: new Map() }), { message: words }, JSON.stringify(value));
    }
    const definition = injected({ nested: true });
    const backend = new LocalBackend({ baseDir, kitPaths: { paramskit: paramsDir } });
    const [kit] = backend.available([definition]);
    assert.ok(kit.script, kit.reason);
    await assert.rejects(backend.start({ kit, tool: definition.tools[0], input: { source: 'take.wav' } }), { message: words });
    assert.equal(existsSync(path.join(baseDir, 'paramskit-take')), false, 'the kit was started');
  } finally {
    rmSync(baseDir, { recursive: true, force: true });
  }
});

// A params kit's file says since which version the kit takes its call as one JSON object on its stdin (paramsSince), as three whole
// numbers with dots between them, which resolveKit holds an installed kit to; only such a kit's file says it.
test('a params kit\'s file says since which version the kit takes its call on its stdin, as three whole numbers, and no other kit\'s file says it', () => {
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/paramskit.json', import.meta.url), 'utf8'));
  assert.doesNotThrow(() => validateKitDefinition(fixture));
  // Every kit of makersmcp takes its call so, each since the release its kit file names.
  assert.deepEqual(Object.fromEntries(kits.map(kit => [kit.kit, kit.paramsSince])), {
    easybrandkit: '0.5.0', easycaptionkit: '0.2.0', easyfontkit: '0.2.0', easyscreenshotkit: '0.2.0', 'launch-film': '0.4.0', musicfit: '0.3.0', reframekit: '0.2.0', voiceoverfit: '0.2.0', easysfxkit: '0.1.0', easycarouselkit: '0.1.0', easypresskit: '0.1.0',
  });
  for (const since of [undefined, '', '2', '2.0', '2.0.0.0', 'v2.0.0', '02.0.0', '2.00.0', '2.0.0-rc.1', ' 2.0.0', '2.0.0\n', '1234567890.0.0', 2, null, ['2.0.0']]) {
    const copy = structuredClone(fixture);
    if (since === undefined) delete copy.paramsSince;
    else copy.paramsSince = since;
    assert.throws(() => validateKitDefinition(copy), /^Error: paramskit: paramsSince is the first version of the kit that takes its call as one JSON object on its stdin, like "0\.2\.0": three whole numbers with dots between them, for a kit whose input is params$/, JSON.stringify(since));
  }
  const fakekit = JSON.parse(readFileSync(new URL('./fixtures/fakekit.json', import.meta.url), 'utf8'));
  fakekit.paramsSince = '1.2.3';
  assert.throws(() => validateKitDefinition(fakekit), /fakekit: paramsSince is for a kit whose input is params/);
});

// An installed params kit older than its kit file's paramsSince would refuse --params - in its usage, and makersmcp never hands it its
// call on a command line instead, so it is not run: resolveKit gives the reason, in words that name the kit, its folder, its version
// and the version it needs, check_setup shows them, and the kit's tools are not listed. A prerelease of that version is older, as
// semver orders them, and a version makersmcp cannot read is not taken either. Versions are compared as numbers, so 2.10.0 is newer
// than 2.9.0. A checkout a kit path names is the one to change, as the words say; voiceoverfit as installed runs.
test('an installed params kit older than its paramsSince is not run, and check_setup says why, with its folder, its version and the one it needs', async () => {
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/paramskit.json', import.meta.url), 'utf8'));
  const root = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-since-'));
  let client;
  let server;
  try {
    const checkout = (name, pkg) => {
      const dir = path.join(root, name);
      mkdirSync(dir);
      writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ private: true, ...pkg }));
      writeFileSync(path.join(dir, 'kit.js'), '');
      return dir;
    };
    const kit = (name, version) => checkout(name, { name: 'paramskit', bin: { paramskit: 'kit.js' }, ...(version === undefined ? {} : { version }) });
    for (const version of ['2.0.0', '2.0.1', '2.10.0', '10.0.0', '3.0.0-rc.1', '2.0.0+build.5']) {
      const dir = kit(`new-${version}`, version);
      assert.deepEqual(resolveKit(fixture, { paramskit: dir }), { definition: fixture, dir, script: path.join(dir, 'kit.js'), version }, version);
    }
    const how = 'takes its call as one JSON object on its stdin (--params -), the only way makersmcp hands it one';
    const fix = 'use paramskit 2.0.0 or later in that folder, or leave paramskit out of the kit paths to run the one that comes with makersmcp';
    for (const version of ['1.9.9', '0.10.0', '1.99.99', '2.0.0-rc.1']) {
      const dir = kit(`old-${version}`, version);
      assert.deepEqual(resolveKit(fixture, { paramskit: dir }), { definition: fixture, reason: `paramskit ${version} in ${dir} is older than 2.0.0, the first paramskit that ${how}: ${fix}` }, version);
    }
    // A number with a leading zero, in the release or in a prerelease's, is no version, as semver and npm read one.
    for (const [name, version, said] of [['none', undefined, 'no version'], ['word', 'two', 'its version as "two"'], ['v', 'v2.0.0', 'its version as "v2.0.0"'], ['number', 2, 'a version that is no text'],
      ['zero-major', '02.0.0', 'its version as "02.0.0"'], ['zero-minor', '2.00.0', 'its version as "2.00.0"'], ['zero-patch', '2.0.00', 'its version as "2.0.00"'], ['zero-pre', '10.0.0-01', 'its version as "10.0.0-01"']]) {
      const dir = kit(name, version);
      assert.deepEqual(resolveKit(fixture, { paramskit: dir }), { definition: fixture, reason: `paramskit in ${dir} gives ${said}, so makersmcp cannot tell whether it ${how}, as paramskit does since 2.0.0: ${fix}` }, name);
    }
    // An empty kit path names no folder, so the kit that comes with makersmcp is the one run, and the words say what to do then.
    const voiceKit = kits.find(entry => entry.kit === 'voiceoverfit');
    const own = resolveKit(voiceKit, {});
    const later = { ...voiceKit, paramsSince: '9.0.0' };
    assert.deepEqual(resolveKit(later, { voiceoverfit: '' }), { definition: later, reason: `voiceoverfit ${own.version} in ${own.dir} is older than 9.0.0, the first voiceoverfit that ${how}: install makersmcp again, which comes with a newer voiceoverfit` });
    // check_setup's report, as makersmcp --check prints it.
    const old = kit('old', '1.9.9');
    const setup = await describeSetup({ definitions: [fixture], kitPaths: { paramskit: old }, outDir: root });
    assert.ok(setup.includes(`\n- paramskit (test): not available: paramskit 1.9.9 in ${old} is older than 2.0.0, the first paramskit that ${how}: ${fix}.\n`), setup);
    // LocalBackend started on such a kit, as a service may start one, says the same, where it said the kit was not installed.
    const backend = new LocalBackend({ baseDir: root, kitPaths: { paramskit: old } });
    const [held] = backend.available([fixture]);
    await assert.rejects(backend.start({ kit: held, tool: fixture.tools[0], input: { source: 'take.wav' } }), { message: `paramskit cannot run here: paramskit 1.9.9 in ${old} is older than 2.0.0, the first paramskit that ${how}: ${fix}.` });
    // voiceoverfit from an older checkout: none of its tools is listed, and check_setup says why; as installed, it runs.
    const voice = checkout('voiceoverfit-0.1.1', { name: 'voiceoverfit', version: '0.1.1', bin: { voiceoverfit: 'kit.js' } });
    server = createMcpServer({ kitPaths: { voiceoverfit: voice }, outDir: root });
    client = new Client({ name: 'test-client', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    const listed = (await client.listTools()).tools.map(tool => tool.name);
    assert.ok(listed.includes('fit_music') && !listed.some(name => /_voice$/.test(name)), listed.join(', '));
    const report = text(await client.callTool({ name: 'check_setup', arguments: {} }));
    assert.ok(report.includes(`\n- voiceoverfit (sound): not available: voiceoverfit 0.1.1 in ${voice} is older than 0.2.0, the first voiceoverfit that takes its call as one JSON object on its stdin (--params -), the only way makersmcp hands it one: use voiceoverfit 0.2.0 or later in that folder, or leave voiceoverfit out of the kit paths to run the one that comes with makersmcp.\n`), report);
    assert.ok(resolveKit(kits.find(entry => entry.kit === 'voiceoverfit'), kitPaths).script, 'voiceoverfit as installed runs');
  } finally {
    await client?.close();
    await server?.close();
    rmSync(root, { recursive: true, force: true });
  }
});

// A service hands createMcpServer its definitions, as MakersMCP-Server hands each request's server the kits its workers run: each is
// held to what a kit file is held to as it loads, so a tool that would lose or misplace a value of a call never registers, like a
// params tool whose used kit's member a parameter's flag takes too, where the script and the value would go to one member, or one
// with args, which would stand on a command line the kit never reads. A kit given with fewer tools passes, and so does one with
// none, which turns it off, as MakersMCP-Server gives a kit whose workers hold back a set of tools the texts are not written for.
test('createMcpServer holds the definitions a service hands in to what a kit file is held to, and a kit given with no tools is one turned off', async () => {
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/paramskit.json', import.meta.url), 'utf8'));
  const paramsDir = fileURLToPath(new URL('./fixtures/paramskit', import.meta.url));
  const outDir = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-given-'));
  const servers = [];
  try {
    const built = (...given) => () => {
      servers.push(createMcpServer({ definitions: [...loadKitDefinitions(), ...given], outDir, kitPaths: { ...kitPaths, paramskit: paramsDir } }));
      return servers.at(-1);
    };
    assert.doesNotThrow(built(fixture));
    const changed = change => {
      const copy = structuredClone(fixture);
      change(copy);
      return copy;
    };
    assert.throws(built(changed(kit => { kit.tools[1].params.brand.flag = '--fakekit'; })), /^Error: paramskit: params_plan: the member "fakekit" is given twice, by uses' flag --fakekit and before it$/);
    assert.throws(built(changed(kit => { kit.tools[0].args = ['{source}']; })), /^Error: paramskit: params_make: a kit whose input is params takes no args/);
    assert.throws(built(changed(kit => { delete kit.paramsSince; })), /^Error: paramskit: paramsSince is the first version of the kit/);
    assert.throws(built(changed(kit => { kit.kit = ''; })), /^Error: definitions\[11\]: needs kit and package$/);
    assert.throws(built(null), /^TypeError: definitions\[11\] is a kit definition, an object$/);
    // makersmcp reads a list of definitions once, and a server built again from it reads none of them over (tests/playbooks.test.mjs),
    // so each definition is checked once for each object, and a changed one comes as a new object, which is checked: here brand's flag
    // set to the used kit's member, where the call's brand path would have gone. The README says so.
    const same = structuredClone(fixture);
    assert.doesNotThrow(built(same));
    const renamed = structuredClone(same);
    renamed.tools[1].params.brand.flag = '--fakekit';
    assert.throws(built(renamed), /^Error: paramskit: params_plan: the member "fakekit" is given twice, by uses' flag --fakekit and before it$/);
    const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
    assert.ok(readme.includes('makersmcp reads a list of definitions once and keeps the texts made from it for every server built from it again, so give a new list when a definition changes, with the changed definition as a new object: one changed in place after a server took it is neither checked nor read again.'), 'the README says a definition is checked once');
    // launch-film with fewer tools, and with none: the server lists the rest, and none of launch-film's.
    const kits = loadKitDefinitions();
    const film = kits.find(kit => kit.kit === 'launch-film');
    for (const tools of [film.tools.filter(tool => tool.name !== 'check_video'), []]) {
      const server = createMcpServer({ definitions: kits.map(kit => (kit === film ? { ...film, tools } : kit)), outDir, kitPaths });
      servers.push(server);
      const client = new Client({ name: 'test-client', version: '1.0.0' });
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      await server.connect(serverTransport);
      await client.connect(clientTransport);
      const listed = (await client.listTools()).tools.map(tool => tool.name);
      await client.close();
      assert.deepEqual(film.tools.map(tool => tool.name).filter(name => listed.includes(name)), tools.map(tool => tool.name));
      assert.ok(listed.includes('fit_music'), listed.join(', '));
    }
  } finally {
    for (const server of servers) await server.close();
    rmSync(outDir, { recursive: true, force: true });
  }
});

// A params kit's tool that runs another kit, as launch-film's plan runs easybrandkit, gets that kit's script as the member its flag
// names, "fakekit" for the fixture's --fakekit as "easybrandkit" for --easybrandkit, a path makersmcp chose, and --params - alone
// on its command line; with no such kit here the call is refused, as the kit would look for one of its own, unless it gives a file
// by usesUnless, which needs none. A file given by usesUnless with the kit here changes nothing else in the line.
// launch-film's tools run easybrandkit from an address, so buildCommand refuses a call when it has no easybrandkit, as launch-film
// would look for one of its own, in words that name the kit, why and the file that needs none, a source that also takes an address
// by its file form; the reason a backend gives (held) is said as resolveKit gives it. A call given that file builds without it.
test('buildCommand refuses a launch-film call that needs an easybrandkit it was not given, naming the file that needs none, and builds one given that file', () => {
  const baseDir = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-used-'));
  const tool = name => kits.find(kit => kit.kit === 'launch-film').tools.find(entry => entry.name === name);
  const filmOnly = new Map([['launch-film', resolveKit(kits.find(kit => kit.kit === 'launch-film'))]]);
  try {
    writeFileSync(path.join(baseDir, 'film.json'), '{}');
    mkdirSync(path.join(baseDir, 'kit'));
    writeFileSync(path.join(baseDir, 'kit', 'brand.json'), JSON.stringify(ACME_KIT));
    const build = (name, input, held) => buildCommand(tool(name), input, { baseDir, installed: filmOnly, held });
    assert.throws(() => build('plan_launch_film', { url: 'https://acme.com' }), { message: 'plan_launch_film runs easybrandkit, which is not one of the kits here. Given brand, launch-film runs no easybrandkit.' });
    assert.throws(() => build('make_launch_film', { url: 'https://acme.com' }), { message: 'make_launch_film runs easybrandkit, which is not one of the kits here. Given brand, launch-film runs no easybrandkit.' });
    assert.throws(() => build('make_launch_stills', { source: 'https://acme.com' }), { message: 'make_launch_stills runs easybrandkit, which is not one of the kits here. Given a file as source, launch-film runs no easybrandkit.' });
    assert.throws(() => build('plan_launch_film', { url: 'https://acme.com' }, kit => (kit === 'easybrandkit' ? 'easybrandkit 0.4.5 in /x is older than 0.5.0' : undefined)), { message: 'plan_launch_film runs easybrandkit, which cannot run here: easybrandkit 0.4.5 in /x is older than 0.5.0. Given brand, launch-film runs no easybrandkit.' });
    // Given the file, the call needs no easybrandkit and gets none.
    assert.equal(lineOf(build('make_launch_stills', { source: 'film.json' })).easybrandkit, undefined);
    assert.equal(lineOf(build('plan_launch_film', { url: 'https://acme.com', brand: 'kit', out_dir: 'film' })).easybrandkit, undefined);
    // With it, every such call gets its script.
    const both = new Map([...filmOnly, ['easybrandkit', resolveKit(kits.find(kit => kit.kit === 'easybrandkit'))]]);
    assert.equal(lineOf(buildCommand(tool('make_launch_stills'), { source: 'https://acme.com' }, { baseDir, installed: both })).easybrandkit, both.get('easybrandkit').script);
  } finally {
    rmSync(baseDir, { recursive: true, force: true });
  }
});

test('buildCommand gives a params kit the script of a kit its tool uses as the member its flag names, and nothing on the command line', () => {
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/paramskit.json', import.meta.url), 'utf8'));
  const tool = fixture.tools.find(entry => entry.name === 'params_plan');
  const baseDir = mkdtempSync(path.join(os.tmpdir(), 'makersmcp-params-'));
  try {
    writeFileSync(path.join(baseDir, 'take.wav'), 'RIFF');
    mkdirSync(path.join(baseDir, 'kit'));
    const script = path.join(baseDir, 'fakekit', 'fake.js');
    const installed = new Map([['fakekit', { definition: { kit: 'fakekit', tools: [] }, dir: path.dirname(script), script, version: '1.2.3' }]]);
    const folder = path.join(baseDir, 'paramskit-plan-take');
    const source = path.join(baseDir, 'take.wav');
    for (const [input, extra] of [[{ source: 'take.wav' }, {}], [{ source: 'take.wav', brand: 'kit' }, { brand: path.join(baseDir, 'kit') }]]) {
      const command = buildCommand(tool, input, { baseDir, installed });
      assert.deepEqual(command.args, ['--params', '-'], JSON.stringify(input));
      assert.deepEqual(JSON.parse(command.stdin), { command: 'plan', source, draft: true, ...extra, out: folder, fakekit: script }, JSON.stringify(input));
    }
    // With no such kit here, buildCommand refuses the call, as the kit would look for one of its own, in words that name the kit and
    // the file that needs none; given that file, brand by usesUnless, the call needs none and builds without it.
    assert.throws(() => buildCommand(tool, { source: 'take.wav' }, { baseDir, installed: new Map() }), { message: 'params_plan runs fakekit, which is not one of the kits here. Given brand, the kit runs no fakekit.' });
    assert.deepEqual(JSON.parse(buildCommand(tool, { source: 'take.wav', brand: 'kit' }, { baseDir, installed: new Map() }).stdin), { command: 'plan', source, draft: true, brand: path.join(baseDir, 'kit'), out: folder });
  } finally {
    rmSync(baseDir, { recursive: true, force: true });
  }
});

// A kit whose input is params takes no flag on any command line, so a result writes each flag its messages name as the parameter
// it stands for on a hosted server too, a local parameter's among them, like voiceoverfit's --music, which fit_voice takes only on
// the user's own machine: the hosted topic answers it. A command line kit's local flags stay as the kit wrote them there.
test('a params kit\'s local flags read as their parameters on a hosted server too, and a command line kit\'s stay as written', () => {
  const voice = kits.find(kit => kit.kit === 'voiceoverfit');
  const hosted = flagWords(voice, undefined, 'hosted');
  assert.equal(hosted.get('--music'), 'music');
  assert.equal(hosted.get('--hit'), 'hit');
  assert.equal(hosted.get('--no-clean'), 'clean false');
  assert.equal(hosted.has('--out'), false);
  assert.equal(inParameterWords('fit the voice alone, and give the music with --music', hosted), 'fit the voice alone, and give the music with music');
  assert.equal(flagWords(voice).get('--out'), 'out_dir');
  // Every kit of makersmcp takes its call so: on a hosted server the flag of each local parameter reads as that parameter, as
  // launch-film's --jobs as jobs, reframekit's --crop as crop and easycaptionkit's --libass as libass true, and out_dir is no
  // parameter there.
  const local = {};
  for (const kit of kits) {
    assert.equal(kit.input, 'params', kit.kit);
    const words = flagWords(kit, undefined, 'hosted');
    assert.equal(words.has('--out'), false, kit.kit);
    for (const [name, param] of kit.tools.flatMap(tool => Object.entries(tool.params))) {
      if (param.where !== 'local' || !param.flag) continue;
      local[param.flag] = words.get(param.flag);
      assert.equal(words.get(param.flag), param.type === 'boolean' ? `${name} ${param.when === false ? 'false' : 'true'}` : name, `${kit.kit} ${param.flag}`);
    }
  }
  assert.deepEqual(local, { '--libass': 'libass true', '--jobs': 'jobs', '--keep': 'keep true', '--crop': 'crop', '--timeout': 'timeout_seconds', '--music': 'music', '--hit': 'hit', '--page-zip': 'page_zip true' });
  // A command line kit's hosted tools leave a local parameter out, so its flag stays as the kit wrote it there.
  const fakekit = JSON.parse(readFileSync(new URL('./fixtures/fakekit.json', import.meta.url), 'utf8'));
  fakekit.tools[0].params.count.where = 'local';
  assert.equal(flagWords(fakekit, undefined, 'hosted').has('--count'), false);
  assert.equal(flagWords(fakekit).get('--count'), 'count');
});

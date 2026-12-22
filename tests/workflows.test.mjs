// The workflows that test makersmcp on every push and before every release, held to what they are for: Node.js 22, the
// lowest package.json's engines take, and 24 on every push, the same with the slow part before a release, ffmpeg installed
// and its version printed before the tests, and a publish that waits for every test job, alone holds the token npm and the
// MCP Registry take, runs the npm it pins and checks it, and in its own step does not publish a version npm has already, so
// a rerun can still bring the registry up to date; no step or job of either runs on a condition or goes on past a failure, and
// each job, and the step that installs ffmpeg, has a limit of minutes. And npm test, which both run, starts every part of the
// kits' tests (tests/kits.mjs).
// Read as text: Node comes with no YAML parser. No test read them before, so an edit that dropped a Node.js, the slow part,
// ffmpeg or the wait for the tests would have shown only at a release.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

const read = name => readFileSync(new URL(`../.github/workflows/${name}`, import.meta.url), 'utf8');

/** A job of a workflow, from its name's line to the next job's or the end. */
function job(text, name) {
  const found = new RegExp(`\\n {2}${name}:\\n([\\s\\S]*?)(?=\\n {2}[\\w-]+:\\n|$)`).exec(text);
  assert.ok(found, `no job ${name}`);
  return found[1];
}

/** The jobs of a workflow, by name, in their order. */
const jobs = text => [...text.slice(text.indexOf('\njobs:\n')).matchAll(/\n {2}([\w-]+):\n/g)].map(match => match[1]);

/** A step of a job by its name, from its line to the next step's or the job's end. */
function step(text, name) {
  const found = new RegExp(`\\n {6}- name: ${name}\\n([\\s\\S]*?)(?=\\n {6}- |$)`).exec(`\n${text}`);
  assert.ok(found, `no step ${name}`);
  return found[1];
}

/** The Node.js versions of a job's matrix, none of which stops the others when it fails. */
function nodes(text) {
  const found = /\n {4}strategy:\n {6}fail-fast: false\n {6}matrix:\n {8}node: \[([^\]\n]*)\]\n/.exec(`\n${text}`);
  assert.ok(found, 'no matrix of Node.js versions with fail-fast off');
  assert.match(text, /\n {10}node-version: \$\{\{ matrix\.node \}\}\n/, 'the matrix\'s Node.js is not the one set up');
  return found[1].split(', ');
}

/** The minutes a job may take before GitHub stops it, which without the line is 6 hours. */
const minutes = text => Number(/^ {4}timeout-minutes: (\d+)$/m.exec(text)?.[1]);

// The step that installs ffmpeg, which the runner does not have and the kits' refusals and checks run, and prints its version, in
// 30 minutes at most: Ubuntu's servers give it in half a minute as a rule, but once took all but 17 seconds of the 30, and it ended well.
const FFMPEG = '      - name: Install ffmpeg\n        timeout-minutes: 30\n        run: sudo apt-get update && sudo apt-get install -y ffmpeg && ffmpeg -version | head -n 1\n';

/** Neither file has a step or a job that runs on a condition, or one that goes on when it fails. */
function noGates(name, text) {
  assert.doesNotMatch(text, /^\s*(?:-\s+)?(?:if|continue-on-error):/m, `${name} has a step or a job that runs on a condition, or goes on when it fails`);
}

test('test.yml tests on Node.js 22, the lowest package.json takes, and 24, on every push to a branch and no tag, with ffmpeg installed and its version printed first', () => {
  const text = read('test.yml');
  assert.match(text, /\non:\n(?: {2}#.*\n)* {2}push:\n {4}branches: \["\*\*"\]\n {2}pull_request:\n/);
  assert.deepEqual(jobs(text), ['test']);
  const tests = job(text, 'test');
  assert.equal(minutes(tests), 45);
  assert.deepEqual(nodes(tests), ['22', '24']);
  assert.equal(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).engines.node, '>=22');
  const ffmpeg = tests.indexOf(FFMPEG);
  const run = tests.indexOf('\n      - run: npm test\n');
  assert.ok(ffmpeg !== -1 && run !== -1 && ffmpeg < run, 'ffmpeg is not installed, with its version printed, before npm test');
  noGates('test.yml', text);
  assert.doesNotMatch(text, /id-token|^permissions:/m, 'test.yml holds a token');
});

test('publish.yml runs the whole suite with its slow part on Node.js 22 and 24, and publishes only after every test job, alone holding the token, with the npm it pins, and never a version npm has', () => {
  const text = read('publish.yml');
  assert.match(text, /\non:\n {2}release:\n {4}types: \[created\]\n/);
  assert.deepEqual(jobs(text), ['test', 'publish']);
  const tests = job(text, 'test');
  const publish = job(text, 'publish');
  assert.deepEqual([minutes(tests), minutes(publish)], [45, 15]);
  assert.deepEqual(nodes(tests), ['22', '24']);
  // The slow part needs ffmpeg and starts Chrome, whose sandbox the step before it lets start.
  const ffmpeg = tests.indexOf(FFMPEG);
  const chrome = tests.indexOf('if [ -e /proc/sys/kernel/apparmor_restrict_unprivileged_userns ]; then sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0; fi');
  const slow = tests.indexOf('run: npm run test:slow');
  assert.ok(ffmpeg !== -1 && slow !== -1 && ffmpeg < slow, 'ffmpeg is not installed, with its version printed, before the slow part');
  assert.ok(chrome !== -1 && chrome < slow, 'the tests do not run the slow part after the step that lets Chrome start');
  // Publish waits for every test job, none of which goes on past a failure, and the token for npm's provenance and the
  // registry is its own alone: a key of its permissions once in the file, and no permissions for the whole workflow.
  assert.match(publish, /^ {4}needs: test\n/);
  noGates('publish.yml', text);
  assert.match(publish, /\n {4}permissions:\n {6}contents: read\n {6}id-token: write\n/);
  assert.equal((text.match(/^\s+id-token:/gm) ?? []).length, 1, 'id-token is given to more than the publish job');
  assert.doesNotMatch(text, /^permissions:/m, 'the whole workflow holds the token');
  assert.doesNotMatch(tests, /id-token/);
  // The npm it runs is the one it pins, checked once installed.
  const version = /\n {6}NPM_VERSION: (\S+)\n/.exec(publish)?.[1];
  assert.match(version ?? '', /^\d+\.\d+\.\d+$/, 'no npm version pinned');
  assert.ok(publish.includes('npm install -g "npm@${NPM_VERSION}"'), 'the pinned npm is not the one installed');
  assert.ok(publish.includes('test "$installed" = "$NPM_VERSION"'), 'the npm installed is not checked against the pin');
  // The tag is checked first, and a version npm has already is not published again, in the step that publishes it, before the
  // MCP Registry; the wait for npm to serve the version, after it, asks npm the same.
  const at = words => publish.indexOf(words);
  assert.ok(at('test "${GITHUB_REF_NAME#v}" = "$version"') !== -1 && at('test "${GITHUB_REF_NAME#v}" = "$version"') < at('npm publish --provenance --access public'));
  const asked = 'if [ "$(npm view "makersmcp@$version" version --prefer-online 2>/dev/null)" = "$version" ]; then';
  const guard = at(asked);
  assert.ok(guard !== -1 && guard < at('npm publish --provenance --access public'), 'a version npm has is published again');
  const publishing = step(publish, 'Publish with provenance');
  assert.ok(publishing.includes(asked) && publishing.indexOf(asked) < publishing.indexOf('npm publish --provenance --access public'), 'the step that publishes does not first ask npm for the version');
  assert.ok(at('npm publish --provenance --access public') < at('"$RUNNER_TEMP/mcp-publisher" publish'), 'the registry is not after npm');
  assert.doesNotMatch(text, /npm@latest/);
});

// tests/kits.mjs deals its tests to parts, and npm test starts the files that match *.test.mjs, so a part with no file of its own would
// run nowhere, and nothing would say so: node:test passes a file with no test, and a test with no function. Loaded as ./kits.mjs?dealt it
// runs no test and has in `dealt` what each part's file hands node:test, so each of those files is held word for word.
test('npm test runs every test of tests/kits.mjs once, in parts side by side, with the two that take the longest in different ones', async () => {
  const { scripts } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.ok(scripts.test.endsWith(' node --test tests/*.test.mjs'), scripts.test);
  const { dealt, PARTS, SECONDS } = await import('./kits.mjs?dealt');
  const parts = Array.from({ length: PARTS }, (_, at) => at + 1);
  const files = readdirSync(new URL('.', import.meta.url)).filter(name => /^kits.*\.test\.mjs$/.test(name)).sort();
  assert.deepEqual(files, parts.map(part => `kits-${part}.test.mjs`));
  for (const [at, file] of files.entries()) {
    const loads = readFileSync(new URL(file, import.meta.url), 'utf8').split('\n').filter(line => line !== '' && !line.startsWith('//'));
    assert.deepEqual(loads, ["import test from 'node:test';", "import { dealt } from './kits.mjs?dealt';", `for (const { part, its } of dealt) if (part === ${at + 1}) test(...its);`], file);
  }
  assert.deepEqual(dealt.filter(({ name, its }) => its[0] !== name || typeof its.at(-1) !== 'function').map(({ name }) => name), []);
  assert.ok(dealt.length > 100, `${dealt.length} tests`);
  assert.deepEqual([...new Set(dealt.map(({ part }) => part))].sort(), parts);
  // Every test with a time of its own is there under that name, or it would count as a second.
  const timed = Object.keys(SECONDS).map(start => dealt.filter(({ name }) => name.startsWith(start)));
  assert.deepEqual(timed.map(found => found.length), timed.map(() => 1));
  const [first, second] = Object.entries(SECONDS).sort((a, b) => b[1] - a[1]).map(([start]) => dealt.find(({ name }) => name.startsWith(start)).part);
  assert.notEqual(first, second);
});

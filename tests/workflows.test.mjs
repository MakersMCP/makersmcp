// The workflows that test makersmcp on every push and before every release, held to what they are for: Node.js 22, the
// lowest package.json's engines take, and 24 on every push, the same with the slow part before a release, and a publish that
// waits for every test job, alone holds the token npm and the MCP Registry take, runs the npm it pins and checks it, and does
// not publish a version npm has already, so a rerun can still bring the registry up to date. Read as text: Node comes with no
// YAML parser. No test read them before, so an edit that dropped a Node.js, the slow part or the wait for the tests would have
// shown only at a release.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = name => readFileSync(new URL(`../.github/workflows/${name}`, import.meta.url), 'utf8');

/** A job of a workflow, from its name's line to the next job's or the end. */
function job(text, name) {
  const found = new RegExp(`\\n {2}${name}:\\n([\\s\\S]*?)(?=\\n {2}[\\w-]+:\\n|$)`).exec(text);
  assert.ok(found, `no job ${name}`);
  return found[1];
}

/** The Node.js versions of a job's matrix, none of which stops the others when it fails. */
function nodes(text) {
  const found = /\n {4}strategy:\n {6}fail-fast: false\n {6}matrix:\n {8}node: \[([^\]\n]*)\]\n/.exec(`\n${text}`);
  assert.ok(found, 'no matrix of Node.js versions with fail-fast off');
  assert.match(text, /\n {10}node-version: \$\{\{ matrix\.node \}\}\n/, 'the matrix\'s Node.js is not the one set up');
  return found[1].split(', ');
}

test('test.yml tests on Node.js 22, the lowest package.json takes, and 24, on every push', () => {
  const text = read('test.yml');
  assert.match(text, /\non:\n {2}push:\n {2}pull_request:\n/);
  assert.deepEqual(nodes(job(text, 'test')), ['22', '24']);
  assert.equal(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).engines.node, '>=22');
  assert.match(job(text, 'test'), /\n {6}- run: npm test\n/);
});

test('publish.yml runs the whole suite with its slow part on Node.js 22 and 24, and publishes only after both, with the npm it pins, and never a version npm has', () => {
  const text = read('publish.yml');
  assert.match(text, /\non:\n {2}release:\n {4}types: \[created\]\n/);
  const tests = job(text, 'test');
  const publish = job(text, 'publish');
  assert.deepEqual(nodes(tests), ['22', '24']);
  // The slow part starts Chrome, whose sandbox the step before it lets start.
  const chrome = tests.indexOf('if [ -e /proc/sys/kernel/apparmor_restrict_unprivileged_userns ]; then sudo sysctl -w kernel.apparmor_restrict_unprivileged_userns=0; fi');
  const slow = tests.indexOf('run: npm run test:slow');
  assert.ok(chrome !== -1 && slow !== -1 && chrome < slow, 'the tests do not run the slow part after the step that lets Chrome start');
  // Publish waits for the tests, and the token for npm's provenance and the registry is its own alone.
  assert.match(publish, /^ {4}needs: test\n/);
  assert.match(publish, /\n {4}permissions:\n {6}contents: read\n {6}id-token: write\n/);
  assert.doesNotMatch(tests, /id-token/);
  // The npm it runs is the one it pins, checked once installed.
  const version = /\n {6}NPM_VERSION: (\S+)\n/.exec(publish)?.[1];
  assert.match(version ?? '', /^\d+\.\d+\.\d+$/, 'no npm version pinned');
  assert.ok(publish.includes('npm install -g "npm@${NPM_VERSION}"'), 'the pinned npm is not the one installed');
  assert.ok(publish.includes('test "$installed" = "$NPM_VERSION"'), 'the npm installed is not checked against the pin');
  // The tag is checked first, and a version npm has already is not published again, before the MCP Registry.
  const at = words => publish.indexOf(words);
  assert.ok(at('test "${GITHUB_REF_NAME#v}" = "$version"') !== -1 && at('test "${GITHUB_REF_NAME#v}" = "$version"') < at('npm publish --provenance --access public'));
  assert.ok(publish.includes('if [ "$(npm view "makersmcp@$version" version --prefer-online 2>/dev/null)" = "$version" ]; then'), 'a version npm has is published again');
  assert.ok(at('npm publish --provenance --access public') < at('"$RUNNER_TEMP/mcp-publisher" publish'), 'the registry is not after npm');
  assert.doesNotMatch(text, /npm@latest/);
});

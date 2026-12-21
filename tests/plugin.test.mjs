// makersmcp started from this repository by a client that follows Agent Plugins v1, as Hermes does, by the root mcp.json
// (agent-plugins.org/specification, 7.2.1 and 9.1): the client fills ${PLUGIN_ROOT} and ${PLUGIN_DATA} in args, in env values
// and in cwd, never in command, makes the data folder before it starts anything, and starts a server whose entry gives no cwd
// in the plugin's own folder. That folder is a checkout of makersmcp, with no dist/ and no node_modules/, and its package.json
// has the name and the version the command asks npx for, so npx takes the folder for that package, asks no registry and runs
// the bin the folder does not hold. The npx here is the one on PATH, and its registry is one on this machine, which serves
// what package.json's files names of this tree, dist/ as npm test has just built it, so nothing goes out to the network.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { accessSync, constants, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const fakekit = path.join(root, 'tests', 'fixtures', 'fakekit');
const { name, version, bin, files } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const text = result => result.content.map(item => item.text).join('\n');

/** The program of that name in the first absolute folder of PATH that holds one. */
function onPath(program) {
  const runs = file => {
    try {
      accessSync(file, constants.X_OK);
      return true;
    } catch {
      return false;
    }
  };
  return (process.env.PATH ?? '').split(path.delimiter).filter(folder => path.isAbsolute(folder)).map(folder => path.join(folder, program)).find(runs);
}

const programs = { node: process.execPath, npx: onPath('npx'), sh: '/bin/sh' };
const skip = process.platform === 'win32' ? 'npx is npx.cmd there, which starts through a shell' : !programs.npx ? 'npx is not on PATH' : false;

/** What such a client starts for a server's entry of mcp.json, with its two folders filled in as the specification says. */
function pluginStart({ command, args = [], env = {}, cwd = '.' }, folders) {
  const filled = value => value.replace(/\$\{(PLUGIN_ROOT|PLUGIN_DATA)\}/g, (_, folder) => folders[folder]);
  return {
    command,
    args: args.map(filled),
    env: Object.fromEntries(Object.entries(env).map(([setting, value]) => [setting, filled(value)])),
    cwd: path.resolve(folders.PLUGIN_ROOT, filled(cwd)),
  };
}

/**
 * A home folder, a client's folder with the plugin's checkout and its data folder in it, and the registry, for `check`, which
 * gets the entry of mcp.json, how the client starts an entry, and the addresses the registry was asked for.
 */
async function withPlugin(check) {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'makersmcp-plugin-')));
  const folder = (...names) => {
    const made = path.join(dir, ...names);
    mkdirSync(made, { recursive: true });
    return made;
  };
  const asked = [];
  let tarball;
  const registry = createServer((request, response) => {
    asked.push(request.url);
    const file = `/${name}/-/${name}-${version}.tgz`;
    if (request.url === file) return response.end(tarball);
    if (request.url !== `/${name}`) return response.writeHead(404, { 'content-type': 'application/json' }).end('{}');
    // The package as npm answers for it, but for its dependencies, which npx would have to ask for one by one: makersmcp finds
    // them in the node_modules/ above npx's cache, a link to this tree's.
    const integrity = `sha512-${createHash('sha512').update(tarball).digest('base64')}`;
    const served = { name, version, bin, dist: { tarball: `http://127.0.0.1:${registry.address().port}${file}`, integrity } };
    return response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ name, 'dist-tags': { latest: version }, versions: { [version]: served } }));
  });
  try {
    // PATH holds these three programs alone, so a makersmcp installed on this machine is not the one that runs.
    const programFolder = folder('bin');
    for (const [program, file] of Object.entries(programs)) symlinkSync(file, path.join(programFolder, program));
    const home = folder('home');
    // npx looks for the project it runs in from its folder up. TMPDIR may be inside this checkout, as .t/ is, so the empty
    // node_modules/ ends that look in the client's folder, as nothing above a client's data folder is a checkout of makersmcp.
    folder('client', 'node_modules');
    const folders = { PLUGIN_ROOT: folder('client', 'plugins', name), PLUGIN_DATA: folder('client', 'data', name) };
    for (const file of ['package.json', 'package-lock.json', 'plugin.json', 'mcp.json']) copyFileSync(path.join(root, file), path.join(folders.PLUGIN_ROOT, file));
    const cache = folder('npm', 'cache');
    symlinkSync(path.join(root, 'node_modules'), path.join(dir, 'npm', 'node_modules'));
    await new Promise(resolve => registry.listen(0, '127.0.0.1', resolve));
    const env = {
      PATH: programFolder,
      HOME: home,
      TMPDIR: dir,
      npm_config_cache: cache,
      npm_config_registry: `http://127.0.0.1:${registry.address().port}/`,
      npm_config_update_notifier: 'false',
      npm_config_audit: 'false',
    };
    // Packed by tar and not by npm pack, which up to npm 10 runs the prepare script even with --ignore-scripts, and so would
    // build dist/ again under the other test files.
    const pack = folder('pack', 'package');
    for (const file of ['package.json', ...files]) cpSync(path.join(root, file), path.join(pack, file), { recursive: true });
    const packed = spawnSync('tar', ['-czf', path.join(dir, 'pack', 'package.tgz'), '-C', path.join(dir, 'pack'), 'package'], { encoding: 'utf8' });
    assert.equal(packed.status, 0, packed.stderr);
    tarball = readFileSync(path.join(dir, 'pack', 'package.tgz'));
    const entry = JSON.parse(readFileSync(path.join(folders.PLUGIN_ROOT, 'mcp.json'), 'utf8')).mcpServers[name];
    const start = given => {
      const started = pluginStart(given, folders);
      return { ...started, env: { ...env, MAKERSMCP_KIT_PATHS: `easybrandkit=${fakekit}`, ...started.env } };
    };
    await check({ entry, start, asked, home, folders });
  } finally {
    registry.closeAllConnections();
    registry.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

const INITIALIZE = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'plugin-test', version: '1' } } };

// Each of the two took 1 to 5 s here with npm 9, 10, 11 and 12 on a loaded machine (2026-12-22). The bound only ends a run
// that hangs, so it is far above that.
const PATIENCE = { timeout: 300_000 };

test('a client that follows Agent Plugins v1 starts makersmcp by mcp.json from a checkout with no dist/, and the kits save in ~/makersmcp, made with the first job', { skip }, async () => {
  await withPlugin(async ({ entry, start, asked, home, folders }) => {
    const { command, args, cwd, env } = start(entry);
    const client = new Client({ name: 'plugin-test', version: '1.0.0' });
    let stderr = '';
    try {
      const transport = new StdioClientTransport({ command, args, cwd, env, stderr: 'pipe' });
      transport.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
      await client.connect(transport, PATIENCE).catch(error => assert.fail(`makersmcp did not answer initialize: ${error.message}\n${stderr}`));
      assert.equal(client.getServerVersion().version, version);
      assert.ok(asked.includes(`/${name}/-/${name}-${version}.tgz`), `npx took the package from somewhere else than the registry, which was asked for ${asked.join(', ') || 'nothing'}`);
      // The client hands ~ on as it stands, and makersmcp reads it as the home folder.
      assert.equal(env.MAKERSMCP_OUT, '~/makersmcp');
      const out = path.join(home, 'makersmcp');
      const setup = text(await client.callTool({ name: 'check_setup', arguments: {} }, undefined, PATIENCE));
      assert.ok(setup.includes(`Files go to ${out} (`), setup);
      assert.ok(!existsSync(out), 'nothing made before the first job');
      const result = await client.callTool({ name: 'make_brand_kit', arguments: { url: 'https://example.com' } }, undefined, PATIENCE);
      assert.equal(result.structuredContent?.status, 'done', text(result));
      assert.equal(result.structuredContent.folder, path.join(out, 'easybrandkit-example.com'));
      assert.ok(existsSync(path.join(out, 'easybrandkit-example.com', 'REPORT.md')));
      // Nothing of a job goes into the client's own folders, no folder named ~ among it.
      assert.deepEqual(readdirSync(folders.PLUGIN_DATA), []);
      assert.deepEqual(readdirSync(folders.PLUGIN_ROOT).sort(), ['mcp.json', 'package-lock.json', 'package.json', 'plugin.json']);
    } finally {
      await client.close();
    }
  });
});

test('with no cwd in mcp.json the same client starts it in the plugin\'s own folder, which npx takes for the package asked for, so it stops with "makersmcp: not found" and answers nothing', { skip }, async () => {
  await withPlugin(async ({ entry, start, asked, folders }) => {
    const { cwd: left, ...without } = entry;
    const { command, args, cwd, env } = start(without);
    assert.equal(cwd, folders.PLUGIN_ROOT);
    const child = spawn(command, args, { cwd, env, stdio: 'pipe', ...PATIENCE, killSignal: 'SIGKILL' });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
    child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
    // The child may be gone before it reads; a server that did start answers this and ends with its stdin.
    child.stdin.on('error', () => {});
    child.stdin.end(`${JSON.stringify(INITIALIZE)}\n`);
    const code = await new Promise((resolve, reject) => child.on('error', reject).on('close', resolve));
    assert.match(stderr, new RegExp(`\\b${name}: (?:command )?not found`));
    assert.equal(code, 127);
    assert.equal(stdout, '');
    assert.deepEqual(asked, [], 'npx asked the registry for nothing');
  });
});

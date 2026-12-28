// makersmcp started from this repository by a client that takes plugins in the Agent Plugins format, by the root mcp.json. A
// client that follows its specification, as Hermes does, starts a server whose entry gives no cwd in the plugin's own folder
// (agent-plugins.org/specification, 7.2.1), and another in the folder the user has open. The plugin's folder is a checkout of
// makersmcp, with no dist/ and no node_modules/, whose package.json has the package's name and version, so npx asked for
// makersmcp there takes the folder for it, asks no registry and runs the bin the folder does not hold. So mcp.json asks for the
// package by an alias, makersmcp-server, which is no folder's name, and npx gets it in either place. It gives no cwd, as Cursor
// and VS Code do not fill ${PLUGIN_DATA}, the folder the format has for one. The npx here is the one on PATH, and its registry
// is one on this machine, which serves what package.json's files names of this tree, dist/ as npm test has just built it, so
// nothing goes out to the network.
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
import { resultFacts } from '../dist/server.js';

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

/**
 * A home folder, a client's folder with the plugin's checkout in it, a folder the user has open, and the registry, for `check`,
 * which gets the entry of mcp.json, how a client starts an entry in a folder, and the addresses the registry was asked for.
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
    // node_modules/ ends that look above the user's folder, as nothing above it is a checkout of makersmcp.
    folder('client', 'node_modules');
    const checkout = folder('client', 'plugins', name);
    const open = folder('client', 'open');
    for (const file of ['package.json', 'package-lock.json', 'plugin.json', 'mcp.json']) copyFileSync(path.join(root, file), path.join(checkout, file));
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
    const entry = JSON.parse(readFileSync(path.join(checkout, 'mcp.json'), 'utf8')).mcpServers[name];
    const start = (given, cwd) => ({ command: given.command, args: given.args, cwd, env: { ...env, MAKERSMCP_KIT_PATHS: `easybrandkit=${fakekit}`, ...given.env } });
    await check({ entry, start, asked, home, checkout, open });
  } finally {
    registry.closeAllConnections();
    registry.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

const INITIALIZE = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'plugin-test', version: '1' } } };

// Each start took 1 to 5 s here with npm 9, 10, 11 and 12 on a loaded machine (2026-12-22). The bound only ends a run that hangs,
// so it is far above that.
const PATIENCE = { timeout: 300_000 };

for (const [place, at] of [['the plugin\'s own folder, a checkout with no dist/', 'checkout'], ['the folder the user has open', 'open']]) test(`a client that takes plugins in the Agent Plugins format starts makersmcp by mcp.json in ${place}, and the kits save in ~/makersmcp, made with the first job`, { skip }, async () => {
  await withPlugin(async ({ entry, start, asked, home, checkout, open }) => {
    // Nothing a client would have to fill in but the user's own variable for a site's sign-in, which this one leaves as it is
    // written, as the format has it, and no folder it would have to make.
    assert.deepEqual(Object.keys(entry).sort(), ['args', 'command', 'env', 'type']);
    assert.deepEqual(JSON.stringify(entry).match(/\$\{[^}]*\}?/g), ['${MAKERSMCP_SITE_LOGIN}']);
    const { command, args, cwd, env } = start(entry, { checkout, open }[at]);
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
      // Kept to that folder and off the local addresses, with no site's sign-in: the variable as it is written is none.
      assert.ok(setup.includes(' No file outside it is read or written (--confine or MAKERSMCP_CONFINE).'), setup);
      assert.ok(setup.includes('\nMAKERSMCP_REFUSE_ADDRESSES: ') && !setup.includes('MAKERSMCP_SITE_LOGIN'), setup);
      const outside = path.join(checkout, 'package.json');
      const refused = text(await client.callTool({ name: 'check_pwa_screenshots', arguments: { manifest: outside } }, undefined, PATIENCE));
      assert.ok(refused.includes(`manifest: ${outside} is outside ${out}, the only folder this server reads from`), refused);
      assert.ok(!existsSync(out), 'nothing made before the first job');
      const result = await client.callTool({ name: 'make_brand_kit', arguments: { url: 'https://example.com' } }, undefined, PATIENCE);
      assert.equal(resultFacts(result)?.status, 'done', text(result));
      assert.equal(resultFacts(result).folder, path.join(out, 'easybrandkit-example.com'));
      assert.ok(existsSync(path.join(out, 'easybrandkit-example.com', 'REPORT.md')));
      // Nothing of a job goes into the plugin's folder or the user's, no folder named ~ among it.
      assert.deepEqual(readdirSync(open), []);
      assert.deepEqual(readdirSync(checkout).sort(), ['mcp.json', 'package-lock.json', 'package.json', 'plugin.json']);
    } finally {
      await client.close();
    }
  });
});

test('asked for makersmcp by its own name in the plugin\'s own folder, npx takes that folder for the package, so it stops with "makersmcp: not found" and answers nothing', { skip }, async () => {
  await withPlugin(async ({ entry, start, asked, checkout }) => {
    const own = entry.args.map(arg => arg.replace(/^makersmcp-server@npm:/, ''));
    assert.deepEqual(own, ['-y', `${name}@${version}`]);
    const { command, args, cwd, env } = start({ ...entry, args: own }, checkout);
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

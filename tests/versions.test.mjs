import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

const read = file => JSON.parse(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'));
const { version, mcpName } = read('package.json');

test('every manifest carries the version in package.json', () => {
  assert.equal(read('plugin.json').version, version);
  assert.equal(read('.claude-plugin/marketplace.json').plugins[0].version, version);
  assert.equal(read('.codex-plugin/plugin.json').version, version);
  assert.equal(read('.antigravity-plugin/plugin.json').version, version);
  // Gemini CLI's extension, which its extension gallery lists from the repository.
  const gemini = read('gemini-extension.json');
  assert.equal(gemini.name, 'makersmcp');
  assert.equal(gemini.version, version);
  assert.equal(gemini.description, read('plugin.json').description);
  const server = read('server.json');
  assert.equal(server.version, version);
  assert.equal(server.packages[0].version, version);
  assert.equal(server.name, mcpName);
});

// A release commit moves the lockfile's root with the other version fields, as npm install writes it from package.json (kit
// lessons 9.5).
test('the lockfile\'s root carries the version in package.json', () => {
  const lock = read('package-lock.json');
  assert.equal(lock.version, version);
  assert.equal(lock.packages[''].version, version);
});

test('the MCP configs and the README run the release in package.json', () => {
  for (const [file, asked] of [['mcp.json', `makersmcp-server@npm:makersmcp@${version}`], ['.mcp.json', `makersmcp@${version}`], ['gemini-extension.json', `makersmcp@${version}`]]) {
    assert.deepEqual(read(file).mcpServers.makersmcp.command, 'npx', file);
    assert.deepEqual(read(file).mcpServers.makersmcp.args, ['-y', asked], file);
  }
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  // The plugin installs name the plugin of this repository's marketplace, makersmcp@makersmcp, which is no version.
  // Each marketplace line has the install line right after it, Codex's as openai/codex rust-v0.177.4 takes it, codex plugin add
  // PLUGIN@MARKETPLACE (codex-rs/cli/src/plugin_cmd.rs).
  const lines = readme.split('\n');
  for (const [add, install] of [['claude plugin marketplace add MakersMCP/makersmcp', 'claude plugin install makersmcp@makersmcp'], ['codex plugin marketplace add MakersMCP/makersmcp', 'codex plugin add makersmcp@makersmcp']]) {
    assert.equal(lines[lines.indexOf(add) + 1], install, add);
  }
  // Each plugin runs the server .mcp.json gives: Claude Code's from the marketplace's root, and Codex's by its mcpServers.
  assert.equal(read('.claude-plugin/marketplace.json').name, 'makersmcp');
  assert.deepEqual(read('.claude-plugin/marketplace.json').plugins.map(plugin => [plugin.name, plugin.source]), [['makersmcp', './']]);
  assert.equal(read('.codex-plugin/plugin.json').mcpServers, './.mcp.json');
  const pinned = [...readme.replaceAll('makersmcp@makersmcp', '').matchAll(/makersmcp@([\w.-]*\w)/g)].map(match => match[1]);
  assert.ok(pinned.length > 0);
  assert.deepEqual([...new Set(pinned)], [version]);
  assert.doesNotMatch(readme, /npx -y makersmcp(?!@)/, 'every npx in the README pins the version');
});

// The marketplace's plugin once more in a folder of its own, for a catalog that copies or scans a plugin's whole folder: with the
// repository's root as the plugin it takes the tests, the topics and the workflows for the plugin's too.
test('plugin/ holds the plugin the marketplace gives and nothing else', () => {
  const plugin = read('.claude-plugin/marketplace.json').plugins[0];
  delete plugin.source;
  assert.deepEqual(read('plugin/.claude-plugin/plugin.json'), plugin);
  assert.deepEqual(read('plugin/.mcp.json'), read('.mcp.json'));
  const text = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
  assert.equal(text('plugin/LICENSE'), text('LICENSE'));
  const files = readdirSync(new URL('../plugin', import.meta.url), { recursive: true, withFileTypes: true }).filter(entry => !entry.isDirectory());
  assert.deepEqual(files.map(entry => entry.name).sort(), ['.mcp.json', 'LICENSE', 'README.md', 'plugin.json']);
});

// A client that takes plugins in the Agent Plugins format, as Hermes, Cursor and VS Code do, reads mcp.json. One that follows its
// specification starts a server whose entry gives no cwd in the plugin's own folder, a checkout of this repository, which npx
// takes for the package asked for by its name, as its package.json has that name and that version, so npx runs the bin the
// checkout does not hold and stops with "makersmcp: not found". So the entry asks for the package by an alias, which npx finds in
// no folder and gets from npm, whichever folder the client starts it in. No cwd does as much: Cursor fills neither ${PLUGIN_ROOT}
// nor ${PLUGIN_DATA}, VS Code the first alone, and a cwd left as it is written stops npx before it starts. What the kits make
// would land in the plugin's folder, out of the user's sight, so the entry has them save in ~/makersmcp: the client hands the ~ on
// as it stands, and makersmcp reads it as the home folder. Such a client starts it with no question to the user on what it may
// reach, so the entry also keeps makersmcp to that folder (MAKERSMCP_CONFINE) and off every address of this computer and of a
// private network (LOCAL), and takes a site's user name and password from the user's own variable, which a client that knows none
// leaves as it is written and makersmcp then reads as none. tests/plugin.test.mjs runs mcp.json so, in both folders.
const LOCAL = [
  // This computer, by any address of it that begins with 0 or 127.
  '0.0.0.0/8', '127.0.0.0/8', '::/128', '::1/128',
  // Private networks, a carrier's or a VPN's behind one address (100.64.0.0/10), and the links a computer gives itself an address on.
  '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '100.64.0.0/10', '169.254.0.0/16', 'fc00::/7', 'fe80::/10',
];
const refuses = entry => entry.env.MAKERSMCP_REFUSE_ADDRESSES.split(',').sort();
test('mcp.json, which a client that takes plugins in the Agent Plugins format reads, asks npx for makersmcp by an alias, gives no folder a client would fill in, has the kits save in ~/makersmcp and keeps them to it and the public web, and the configs of the other clients give none of it', () => {
  assert.deepEqual(refuses(read('mcp.json').mcpServers.makersmcp), [...LOCAL].sort());
  assert.deepEqual(read('mcp.json'), {
    $schema: 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json',
    mcpServers: {
      makersmcp: { type: 'stdio', command: 'npx', args: ['-y', `makersmcp-server@npm:makersmcp@${version}`], env: { MAKERSMCP_OUT: '~/makersmcp', MAKERSMCP_CONFINE: 'on', MAKERSMCP_REFUSE_ADDRESSES: read('mcp.json').mcpServers.makersmcp.env.MAKERSMCP_REFUSE_ADDRESSES, MAKERSMCP_SITE_LOGIN: '${MAKERSMCP_SITE_LOGIN}' } },
    },
  });
  // Hermes asks for the sign-in in the plugin's own settings, as a secret, and hands it on under the name mcp.json takes it by.
  const { site_login: login, ...others } = read('plugin.json').extensions['com.nousresearch.hermes'].config_schema;
  assert.deepEqual([login.type, login.env, Object.keys(others)], ['secret', 'MAKERSMCP_SITE_LOGIN', []]);
  // .mcp.json is Claude Code's and Codex's, and gemini-extension.json Gemini CLI's: neither is of that format.
  for (const file of ['.mcp.json', 'gemini-extension.json']) {
    assert.deepEqual(read(file).mcpServers, { makersmcp: { command: 'npx', args: ['-y', `makersmcp@${version}`] } }, file);
  }
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  assert.ok(readme.includes(' One that takes plugins in the Agent Plugins format can add this repository, whose `mcp.json` runs the same server and has its files go to `~/makersmcp`.'), 'the README says where a plugin\'s files go');
  // The README gives the same settings for an entry of one's own, but the sign-in, which it writes about below them.
  const { MAKERSMCP_SITE_LOGIN, ...kept } = read('mcp.json').mcpServers.makersmcp.env;
  const section = readme.split('\n## Keep it to one folder and the public web\n')[1].split('\n## ')[0];
  assert.deepEqual(JSON.parse(`{${section.split('```json\n')[1].split('```')[0]}}`).env, kept);
  assert.equal(readme.split('](#keep-it-to-one-folder-and-the-public-web)').length - 1, 2, 'the sections on Hermes and on other clients lead there');
  // Hermes' entry holds them itself, so whoever copies it has the plugin's limits without a look at another section.
  const entry = readme.split('\n### Hermes\n')[1].split('```yaml\n')[1].split('```')[0];
  assert.deepEqual(Object.fromEntries([...(entry.split('\n    env:\n')[1] ?? '').matchAll(/^ {6}([A-Z_]+): "([^"]*)"$/gm)].map(([, name, value]) => [name, value])), kept);
});

// Antigravity reads its own manifest before the root's plugin.json, and with it mcp_config.json in place of mcp.json. It may start a
// server in the plugin's own folder too, so the entry is that of mcp.json, but for the sign-in's variable, as it fills in only those
// an entry declares. Its marketplace asks for a description of 120 to 160 characters, a logo and prompts to begin with.
test('Antigravity\'s own manifest holds what its marketplace asks for, with the server and the limits of mcp.json', () => {
  const plugin = read('.antigravity-plugin/plugin.json');
  const { name, author, license, repository } = read('plugin.json');
  assert.deepEqual([plugin.$schema, plugin.name, plugin.author, plugin.license, plugin.repository], ['https://antigravity.google/schemas/v1/plugin.json', name, author, license, repository]);
  assert.ok(plugin.description.length >= 120 && plugin.description.length <= 160, `${plugin.description.length} characters`);
  assert.ok(plugin.suggestedPrompts.length >= 3);
  assert.match(readFileSync(new URL(`../${plugin.logo}`, import.meta.url), 'utf8'), /^<svg /);
  const { args, env: { MAKERSMCP_SITE_LOGIN, ...env } } = read('mcp.json').mcpServers.makersmcp;
  assert.deepEqual(read('mcp_config.json'), { mcpServers: { makersmcp: { command: 'npx', args, env } } });
});

// DeepSeek Harness adds the rows of cordis.patch.yml to a profile, and its own MCP client then starts the copy the plugin command
// put there. The line that finds the copy is worked out as the harness does, with the profile's folder as baseUrl.
test('the rows DeepSeek Harness adds to a profile start the copy of makersmcp installed there', t => {
  assert.deepEqual(read('package.json').dsh, { bundle: { patch: './cordis.patch.yml' } });
  assert.ok(read('package.json').files.includes('cordis.patch.yml'));
  const rows = readFileSync(new URL('../cordis.patch.yml', import.meta.url), 'utf8').replaceAll('\r\n', '\n').split('\n').filter(line => !line.startsWith('#')).join('\n');
  const where = "process.getBuiltinModule('node:module').createRequire(baseUrl + 'package.json').resolve('makersmcp/package.json').replace(/package\\.json$/, 'dist/index.js')";
  assert.equal(rows, `- insert:
    - id: makersmcp
      name: '@deepseek-ai/dsh-mcp-client'
      config:
        serverName: makersmcp
        transport: stdio
        command: node
        args:
          - !!js ${where}
`);
  const profile = realpathSync(mkdtempSync(path.join(tmpdir(), 'makersmcp-profile-')));
  t.after(() => rmSync(profile, { recursive: true, force: true }));
  const copy = path.join(profile, 'node_modules', 'makersmcp');
  mkdirSync(copy, { recursive: true });
  copyFileSync(new URL('../package.json', import.meta.url), path.join(copy, 'package.json'));
  assert.equal(path.normalize(new Function('baseUrl', `return ${where}`)(`${pathToFileURL(profile)}/`)), path.join(copy, 'dist', 'index.js'));
  assert.equal(read('package.json').bin.makersmcp, 'dist/index.js');
});

// A kit stops on a list it cannot read, and one that left out a form of a local address would open it.
test('the kits that open an address take the list of mcp.json, which holds each address of this computer and of a private network, in each of its forms, and none of the public internet', () => {
  const list = read('mcp.json').mcpServers.makersmcp.env.MAKERSMCP_REFUSE_ADDRESSES;
  const require = createRequire(import.meta.url);
  for (const file of ['easybrandkit/skills/easybrandkit/scripts/lib/address.js', 'easyfontkit/skills/easyfontkit/scripts/lib/rule.js', 'easypresskit/skills/easypresskit/scripts/lib/address.js', 'launch-film/src/address.js']) {
    const refused = require(file).refusedAddresses(list);
    assert.equal(refused.size, LOCAL.length, file);
    for (const local of ['127.0.0.1', '127.0.0.53', '127.255.255.254', '0.0.0.0', '::1', '::', '::ffff:127.0.0.1', '::ffff:7f00:1', '10.0.0.1', '10.255.255.255', '172.16.0.1', '172.31.255.254', '192.168.1.1', '100.64.0.1', '100.127.255.254', '169.254.169.254', '::ffff:192.168.1.1', '64:ff9b::a00:1', 'fd00::1', 'fe80::1']) {
      assert.notEqual(refused.match(local), '', `${file} opens ${local}`);
    }
    // 198.18.0.0/15 is where a proxy in fake-ip mode has every site answer, so a list with it would refuse them all.
    for (const open of ['1.1.1.1', '93.184.215.14', '100.63.255.255', '100.128.0.1', '172.15.255.255', '172.32.0.1', '169.253.0.1', '198.18.0.7', '2606:4700::1111', '2001:4860:4860::8888']) assert.equal(refused.match(open), '', `${file} refuses ${open}`);
  }
  assert.equal(require('easyscreenshotkit/skills/easyscreenshotkit/scripts/lib/address.js').refusalsProblem(list), '');
});

// The policy every kit's repository has, said of makersmcp, with the address makersmcp.com gives beside the button, which GitHub
// shows only while the repository takes reports in private. Its commands name the tag latest, which npx asks npm for anew at each
// start, where it runs an older copy it cached for a name alone.
test('SECURITY.md asks for a report in private and says where fixes go, with commands that get this package\'s latest release', () => {
  const policy = readFileSync(new URL('../SECURITY.md', import.meta.url), 'utf8');
  assert.match(policy, /^# Security\n\nPlease report a security problem privately, not in a public issue\. Open the Security tab of this repository and choose "Report a vulnerability", or write to support@makersmcp\.com\.\n\n/);
  const { name, bin } = read('package.json');
  assert.deepEqual([...policy.matchAll(/`([^`]+)`/g)].map(match => match[1]), [`npx -y ${name}@latest`, `npm install -g ${name}@latest`]);
  // npx runs the bin of a package's own name, and a global install gives that command.
  assert.deepEqual(Object.keys(bin), [name]);
  for (const kit of Object.keys(read('package.json').dependencies)) assert.ok(!policy.includes(kit), `it names ${kit}`);
});

test('server.json, which the MCP Registry gets, names only settings makersmcp reads, none secret or needed, and the hosted endpoint', () => {
  const server = read('server.json');
  // The registry takes a description of at most 100 characters.
  assert.ok(server.description.length <= 100, `${server.description.length} characters`);
  const code = ['index.ts', 'setup.ts'].map(file => readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8')).join('\n');
  const settings = server.packages[0].environmentVariables;
  assert.deepEqual(settings.map(setting => setting.name), ['MAKERSMCP_OUT', 'MAKERSMCP_KITS', 'MAKERSMCP_KIT_PATHS', 'MAKERSMCP_PICTURES', 'CHROME_PATH', 'FFMPEG_PATH', 'FFPROBE_PATH']);
  for (const setting of settings) {
    assert.ok(code.includes(`'${setting.name}'`), `makersmcp reads ${setting.name}`);
    assert.equal(setting.isSecret, false, setting.name);
    assert.equal(setting.isRequired, false, setting.name);
  }
  // mcp.makersmcp.com signs in with OAuth, so the remote takes no header.
  assert.deepEqual(server.remotes, [{ type: 'streamable-http', url: 'https://mcp.makersmcp.com/v1' }]);
});

// A kit that comes to makersmcp comes to the texts beside it too: the README's table has its row, with its field, its repository and
// its tools as its kit file has them, the Claude Code plugin names it, and what the stores show of makersmcp stays in the MCP
// Registry's 100 characters.
test('the README\'s table has each kit with its field, its repository and its tools, and the plugin\'s description names each', () => {
  const kits = readdirSync(new URL('../kits/', import.meta.url)).filter(name => name.endsWith('.json')).map(name => read(`kits/${name}`));
  const rows = readFileSync(new URL('../README.md', import.meta.url), 'utf8').split('\n').filter(line => /^\| \w+ \| \[/.test(line)).map(line => {
    const [, field, kit, repository, tools] = /^\| (\w+) \| \[([^\]]+)\]\(([^)]+)\): .+ \| (.+) \|$/.exec(line);
    return { kit, field: field.toLowerCase(), repository, tools: tools.split(', ') };
  });
  const byName = (a, b) => (a.kit < b.kit ? -1 : 1);
  assert.deepEqual(rows.sort(byName), kits.map(({ kit, field, repository, tools }) => ({ kit, field, repository, tools: tools.map(({ name }) => `\`${name}\``) })).sort(byName));
  const plugin = read('.claude-plugin/marketplace.json').plugins[0].description;
  assert.deepEqual(kits.filter(({ kit }) => !new RegExp(`(?<![\\w-])${kit}(?![\\w-])`).test(plugin)).map(({ kit }) => kit), []);
  // The other places say what the kits make: each in one list, in the order of the table.
  const making = /brand kits, fonts, screenshots, carousel slides, press kits, demo videos, launch films, fitted music, a video in each place's shape, burned captions, fitted voiceovers and sound effects/i;
  for (const file of ['package.json', 'plugin.json', 'gemini-extension.json', '.claude-plugin/marketplace.json', '.codex-plugin/plugin.json']) assert.match(read(file).description, making, file);
  assert.ok(read('server.json').description.length <= 100);
});

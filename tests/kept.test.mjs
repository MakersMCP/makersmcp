// What a person keeps from their agent on their own machine: every file outside one folder (--confine, MAKERSMCP_CONFINE), and the
// user name and the password of a site (MAKERSMCP_SITE_LOGIN, src/logins.ts), which the kit that opens the site gets and nothing else
// holds. A service confines each job to a folder it made itself (LocalBackend's confine true), whose words tests/server.test.mjs holds.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { buildCommand } from '../dist/args.js';
import { addLogin, LOGIN_KITS, LOGIN_SETTING, loginsLine, siteLogins } from '../dist/logins.js';
import { isInstalled } from '../dist/kits.js';
import { nextSentences } from '../dist/results.js';
import { createMcpServer, loadKitDefinitions, LocalBackend, resolveKit, resultFacts } from '../dist/server.js';
import { findChrome, kitEnvironment } from '../dist/setup.js';
import { png } from './png.mjs';

const index = fileURLToPath(new URL('../dist/index.js', import.meta.url));
const root = fileURLToPath(new URL('..', import.meta.url));
const kits = loadKitDefinitions();
const toolOf = name => kits.flatMap(kit => kit.tools).find(tool => tool.name === name);
const installed = new Map(kits.map(kit => resolveKit(kit)).filter(isInstalled).map(kit => [kit.definition.kit, kit]));
const text = result => result.content.map(item => item.text ?? '').join('\n');
const links = process.platform === 'win32' && 'Windows makes a link only for a user who may';
const PATIENCE = { timeout: 300_000 };

// A password whose letters need an escape in an address, so each form of it that could be left somewhere is looked for.
const NAME = 'ann';
const PASSWORD = 'Zq7-harbor%lamp/9';
const LOGIN = `${NAME}:${encodeURIComponent(PASSWORD)}`;
const FORMS = [PASSWORD, encodeURIComponent(PASSWORD), Buffer.from(`${NAME}:${PASSWORD}`).toString('base64')];
const holdsPassword = bytes => FORMS.some(form => bytes.includes(form));

/** The page of a small site: a logo in its header, a headline and a few lines, as a kit waits for the rest of a page with less. */
const PAGE = `<!doctype html><html lang="en"><head><title>Lanternfish</title><meta name="viewport" content="width=device-width"></head>
<body style="font-family:sans-serif;background:#fff;color:#123"><header><a href="/"><svg class="logo" aria-label="Lanternfish" width="160" height="40" viewBox="0 0 160 40"><circle cx="20" cy="20" r="16" fill="#143ca0"/><rect x="48" y="12" width="104" height="16" fill="#143ca0"/></svg></a></header>
<h1>Lanternfish keeps your notes in the light</h1><p>Write a note, find it later, on every machine you own.</p><p>Every note is saved on your own disk first and copied to the others when they are near.</p><p><a href="/pricing">See the pricing</a></p></body></html>`;

/** A folder of its own for `run`, by its real path, with a home folder in it. On a Mac a browser that was ended still writes into the temporary folder for a moment, so its removal is tried again. */
async function withFolder(run) {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'makersmcp-kept-')));
  try {
    mkdirSync(path.join(dir, 'home'));
    return await run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

/** `run` with a client of a server with these options, which gives its instructions beside the calls. */
async function withClient(options, run) {
  const server = createMcpServer(options);
  const client = new Client({ name: 'kept-test', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  try {
    return await run((name, input = {}) => client.callTool({ name, arguments: input }, undefined, PATIENCE), client);
  } finally {
    await client.close();
    await server.close();
  }
}

/** Every file below a folder. */
const filesIn = folder => readdirSync(folder, { withFileTypes: true }).flatMap(entry => {
  const at = path.join(folder, entry.name);
  return entry.isDirectory() ? filesIn(at) : entry.isFile() ? [at] : [];
});

test('a value of MAKERSMCP_SITE_LOGIN gives each site its user name and password, and nothing where it names none', () => {
  assert.deepEqual(siteLogins(` https://${LOGIN}@staging.acme.com/any/path?a=1  http://key@127.0.0.1:3000\nhttps://:only@b.example `), [
    { origin: 'https://staging.acme.com', username: NAME, password: encodeURIComponent(PASSWORD) },
    { origin: 'http://127.0.0.1:3000', username: 'key', password: '' },
    { origin: 'https://b.example', username: '', password: 'only' },
  ]);
  // mcp.json hands the user's variable on, which a client of the Agent Plugins format leaves as it is written where it knows none.
  for (const none of [undefined, '', '  ', '${MAKERSMCP_SITE_LOGIN}', ' ${env:MAKERSMCP_SITE_LOGIN} ']) assert.deepEqual(siteLogins(none), [], String(none));
  // An @ in a password with nothing behind the host can be read one way alone.
  assert.deepEqual(siteLogins(`https://${NAME}:lamp@harbor@staging.acme.com/`), [{ origin: 'https://staging.acme.com', username: NAME, password: 'lamp%40harbor' }]);
  // Each a slip a person makes: no user name, no scheme, a password with a blank in it, a comma or a semicolon between two sites or
  // behind one, quotes, another scheme, a page with an @ in its address, and a password with an @ and a / after it, which parses as
  // one of the site harbor.
  for (const wrong of ['https://staging.acme.com', `${LOGIN}@staging.acme.com`, `https://${NAME}:two words@staging.acme.com`, `https://${LOGIN}@a.example, https://b.example`,
    ...[',', ', ', ';', '; '].flatMap(between => [`https://${LOGIN}@a.example${between}https://${LOGIN}@b.example`, `https://${LOGIN}@a.example${between}`]),
    `"https://${LOGIN}@a.example"`, `https://${LOGIN}@a.example"`, `ftp://${LOGIN}@a.example`, '${A} ${B}', `https://${LOGIN}@a.example/@team`,
    ...['/', '?', '#'].map(after => `https://${NAME}:lamp@harbor${after}9@staging.acme.com`)]) {
    assert.throws(() => siteLogins(wrong), error => {
      assert.match(error.message, /^MAKERSMCP_SITE_LOGIN does not parse, so no site is opened: have the user put it right in this server's entry\. It takes the address of a site with a user name and a password in it and nothing after its host and port, like https:\/\/name:password@staging\.acme\.com, .* like %40 for @ and %2F for \/\.$/);
      assert.ok(!holdsPassword(error.message) && !/two words|harbor/.test(error.message), wrong);
      return true;
    }, wrong);
    assert.doesNotMatch(loginsLine(wrong, new Set(['easyfontkit'])), /harbor|a\.example/, wrong);
  }
});

test('an address gets the user name and the password of its own site alone, and one that has its own keeps it', () => {
  const logins = siteLogins(`https://${LOGIN}@staging.acme.com http://${LOGIN}@127.0.0.1:3000`);
  for (const [address, signed] of [
    ['https://staging.acme.com', `https://${LOGIN}@staging.acme.com/`],
    ['https://STAGING.acme.com:443/pricing?a=1#top', `https://${LOGIN}@staging.acme.com/pricing?a=1#top`],
    ['http://127.0.0.1:3000/a', `http://${LOGIN}@127.0.0.1:3000/a`],
    // Another scheme, port, host or domain above it is another site, so a password for https never goes out in the clear.
    ...['http://staging.acme.com/', 'https://staging.acme.com:8443/', 'https://acme.com/', 'https://www.staging.acme.com/', 'https://staging.acme.com.evil.example/', 'http://127.0.0.1/', 'http://localhost:3000/'].map(other => [other, other]),
    ['https://bob:other@staging.acme.com/', 'https://bob:other@staging.acme.com/'],
    ['https://bob@staging.acme.com/', 'https://bob@staging.acme.com/'],
    ['not an address', 'not an address'],
  ]) assert.equal(addLogin(address, logins), signed);
  assert.equal(addLogin('https://staging.acme.com', []), 'https://staging.acme.com');
});

test('the kits that take a site\'s user name and password are those whose tools open one, but easypresskit, and each hands both to its kit on stdin alone', async () => {
  await withFolder(async dir => {
    const opens = tool => Object.entries(tool.params).filter(([, param]) => param.type === 'url' || param.type === 'url_or_path').map(([name]) => name);
    assert.deepEqual([...LOGIN_KITS, 'easypresskit'].sort(), kits.filter(kit => kit.tools.some(tool => opens(tool).length)).map(kit => kit.kit).sort());
    const logins = siteLogins(`https://${LOGIN}@staging.acme.com`);
    const seen = [];
    for (const kit of kits) for (const tool of kit.tools) for (const name of opens(tool)) {
      const input = { [name]: 'https://staging.acme.com/pricing' };
      if (tool.name === 'make_press_kit') {
        writeFileSync(path.join(dir, 'press.md'), '# Tern\n');
        input.press = 'press.md';
      }
      const build = login => buildCommand(tool, input, { baseDir: dir, installed, ...(login ? { login: address => addLogin(address, logins) } : {}) });
      const [plain, signed] = [build(false), build(true)];
      const label = `${tool.name} ${name}`;
      // The same call but for the address in the one line on the kit's stdin.
      assert.equal(signed.stdin, plain.stdin.replace('https://staging.acme.com/pricing', `https://${LOGIN}@staging.acme.com/pricing`), label);
      assert.notEqual(signed.stdin, plain.stdin, label);
      assert.deepEqual([signed.args, signed.folder, signed.inputs, signed.given, signed.reads], [plain.args, plain.folder, plain.inputs, plain.given, plain.reads], label);
      assert.ok(!holdsPassword(JSON.stringify([signed.args, signed.folder, signed.inputs, signed.given, signed.reads])), label);
      seen.push(label);
    }
    assert.deepEqual(seen.filter(label => !/press/.test(label)).sort(), ['check_pwa_screenshots manifest', 'make_brand_kit url', 'make_font_kit url', 'make_launch_film url', 'make_launch_stills source', 'plan_launch_film url', 'record_demo_video url', 'take_screenshots url']);
    // A value that is a file, or no address, is no site: it goes on as it is, and no setting is read for it.
    writeFileSync(path.join(dir, 'manifest.json'), '{}');
    const file = buildCommand(toolOf('check_pwa_screenshots'), { manifest: 'manifest.json' }, { baseDir: dir, installed, login: () => assert.fail('read for a file') });
    assert.equal(JSON.parse(file.stdin)['pwa-check'], path.join(dir, 'manifest.json'));
  });
});

test('no kit, and so no browser or ffmpeg it starts, gets MAKERSMCP_SITE_LOGIN, and launch-film is held to a document\'s own folder where the user keeps makersmcp to one', async () => {
  assert.equal(LOGIN_SETTING in kitEnvironment({ PATH: process.env.PATH, [LOGIN_SETTING]: `https://${LOGIN}@staging.acme.com` }), false);
  // Windows takes a variable by its name in any letter case, and a copy of its environment keeps the letters it was set with.
  assert.ok(!holdsPassword(JSON.stringify(kitEnvironment({ PATH: process.env.PATH, Makersmcp_Site_Login: `https://${LOGIN}@staging.acme.com` }))));
  assert.match(kitEnvironment({ PATH: process.env.PATH, Makersmcp_Refuse_Addresses: '127.0.0.1' }).Makersmcp_Refuse_Addresses, /^127\.0\.0\.1,127\.0\.0\.0\/8,::1/);
  await withFolder(async dir => {
    // A stand-in for easyfontkit that writes down what it was started with.
    const kit = path.join(dir, 'kit');
    mkdirSync(kit);
    writeFileSync(path.join(kit, 'package.json'), JSON.stringify({ name: 'standin', version: '99.0.0', bin: { standin: 'standin.js' } }));
    writeFileSync(path.join(kit, 'standin.js'), `const fs = require("fs"), path = require("path");
const line = fs.readFileSync(0, "utf8"), { out } = JSON.parse(line);
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, "FONTS.md"), "# Fonts\\n");
fs.writeFileSync(${JSON.stringify(path.join(dir, 'started.json'))}, JSON.stringify({ line, argv: process.argv.slice(2), env: process.env }));
`);
    const env = { PATH: process.env.PATH, HOME: path.join(dir, 'home'), TMPDIR: dir, [LOGIN_SETTING]: `https://${LOGIN}@staging.acme.com` };
    for (const confine of [false, 'user', true]) {
      // A folder neither level of which is there yet, as on a first run; a service makes the folder of each job itself.
      const baseDir = path.join(dir, `new-${confine}`, 'makersmcp');
      if (confine === true) mkdirSync(baseDir, { recursive: true });
      const backend = new LocalBackend({ baseDir, kitPaths: { easyfontkit: kit }, env, confine });
      await withClient({ backend, kits: ['easyfontkit'] }, async call => {
        if (confine === 'user') {
          // A call that is refused makes no folder.
          const refused = await call('make_font_kit', { url: 'https://staging.acme.com/docs', out_dir: path.join(dir, 'elsewhere') });
          assert.match(text(refused), /: not started\n\nout_dir: .* is outside /);
          assert.ok(!existsSync(baseDir));
        }
        const answer = await call('make_font_kit', { url: 'https://staging.acme.com/docs' });
        assert.equal(resultFacts(answer)?.status, 'done', text(answer));
        const started = JSON.parse(readFileSync(path.join(dir, 'started.json'), 'utf8'));
        assert.equal(JSON.parse(started.line).url, `https://${LOGIN}@staging.acme.com/docs`);
        assert.deepEqual(started.argv, ['--params', '-']);
        assert.ok(!holdsPassword(JSON.stringify([started.argv, started.env])) && !(LOGIN_SETTING in started.env));
        assert.equal(started.env.LAUNCH_FILM_CONFINE, confine === 'user' ? '1' : undefined, String(confine));
        for (const answers of [answer, await call('list_jobs'), await call('check_setup')]) assert.ok(!holdsPassword(JSON.stringify(answers)));
      });
    }
  });
});

test('check_setup names the sites of MAKERSMCP_SITE_LOGIN and never a name or a password, and one that does not parse stops the tools that open a site alone', async () => {
  const all = new Set(kits.map(kit => kit.kit));
  const readers = 'easybrandkit, easyfontkit, easyscreenshotkit and launch-film';
  const two = `https://${LOGIN}@staging.acme.com http://${LOGIN}@127.0.0.1:3000 https://${LOGIN}@staging.acme.com/again`;
  assert.equal(loginsLine(two, all), `MAKERSMCP_SITE_LOGIN: a user name and a password for https://staging.acme.com and http://127.0.0.1:3000. ${readers} open an address there, of the same scheme, host and port, with them when a call gives it without.`);
  assert.equal(loginsLine(two, new Set(['easyfontkit', 'musicfit'])), 'MAKERSMCP_SITE_LOGIN: a user name and a password for https://staging.acme.com and http://127.0.0.1:3000. easyfontkit opens an address there, of the same scheme, host and port, with them when a call gives it without.');
  for (const value of [two, `${LOGIN}@staging.acme.com`]) assert.equal(loginsLine(value, new Set(['musicfit', 'easypresskit'])), 'MAKERSMCP_SITE_LOGIN is set, and no kit that is on here opens a site with it.');
  for (const none of [undefined, '', '${MAKERSMCP_SITE_LOGIN}']) assert.equal(loginsLine(none, all), undefined);
  const wrong = `${LOGIN}@staging.acme.com`;
  assert.match(loginsLine(wrong, all), new RegExp(`^MAKERSMCP_SITE_LOGIN does not parse, and ${readers} open no site until it does\\. It takes the address of a site with `));

  await withFolder(async dir => {
    const env = { PATH: process.env.PATH, HOME: path.join(dir, 'home'), TMPDIR: dir, [LOGIN_SETTING]: wrong };
    await withClient({ backend: new LocalBackend({ baseDir: dir, env }) }, async (call, client) => {
      const { tools } = await client.listTools();
      assert.match(tools.find(tool => tool.name === 'check_setup').description, /MAKERSMCP_REFUSE_ADDRESSES and the sites of MAKERSMCP_SITE_LOGIN when they are set/);
      const setup = text(await call('check_setup'));
      assert.ok(setup.endsWith(`\n\n${loginsLine(wrong, all)}`), setup);
      for (const [name, input] of [['make_brand_kit', { url: 'https://acme.com' }], ['make_font_kit', { url: 'https://acme.com' }], ['take_screenshots', { url: 'https://acme.com' }], ['record_demo_video', { url: 'https://acme.com' }], ['plan_launch_film', { url: 'https://acme.com' }], ['make_launch_stills', { source: 'https://acme.com' }]]) {
        const answer = await call(name, input);
        assert.equal(answer.isError, true, name);
        assert.match(text(answer), /: not started\n\nMAKERSMCP_SITE_LOGIN does not parse, so no site is opened: have the user put it right in this server's entry\. /, name);
        assert.ok(!holdsPassword(text(answer)), name);
      }
      // A tool that opens no site runs all the same.
      assert.doesNotMatch(text(await call('launch_film_guide', { topic: 'looks' })), /MAKERSMCP_SITE_LOGIN/);
    });
    assert.deepEqual(readdirSync(dir), ['home'], 'nothing was started');
  });
});

/** What Next says first of a site that answers 401. */
const SIGN_IN = "The site wants a sign-in. When a browser asks for a user name and a password there before any page shows, never ask for them or write them into a call: the user writes the site's address with both, like https://name:password@staging.acme.com, into MAKERSMCP_SITE_LOGIN in this server's entry and starts the client again. When check_setup lists the site already, give its address with the scheme, host and port it has there, or have the user check the name and the password. No kit gets past a login page of the site's own: tell the user.";

test('Next speaks of a sign-in for the words a kit has for one, and of a film\'s folder for a file outside it, not for the same words in an address, a page\'s title or what a step looked for', () => {
  const first = (name, failure) => {
    const kit = kits.find(({ tools }) => tools.some(tool => tool.name === name));
    const view = { id: 'job_1', kit: kit.kit, tool: name, status: 'failed', failure, startedAt: 0, endedAt: 1 };
    const on = { where: 'local', place: 'on this machine', baseDir: root, definitions: kits, enabled: new Set(kits.map(one => one.kit)), versions: new Map() };
    return nextSentences(view, { text: on, topics: new Set(), kit, tool: toolOf(name) })[0] ?? '';
  };
  for (const [name, failure] of [
    ['take_screenshots', 'Could not open https://staging.acme.com/: net::ERR_INVALID_AUTH_CREDENTIALS.'],
    ['check_pwa_screenshots', 'Could not read https://staging.acme.com/manifest.json: answered 401.'],
    ['make_brand_kit', 'https://staging.acme.com/ answered 401, so no kit was made.'],
    ['make_brand_kit', 'https://acme.com/ led to https://staging.acme.com/, which answered 401, so no kit was made.'],
    ['make_font_kit', 'https://staging.acme.com/ answered with an error, HTTP 401 Unauthorized, so no kit was made.'],
    ['plan_launch_film', 'easybrandkit failed (exit 1): https://staging.acme.com/ answered 401, so no kit was made.'],
  ]) assert.equal(first(name, failure), SIGN_IN, failure);
  for (const [name, failure] of [
    ['record_demo_video', 'step 1 (click): nothing on the page matches text=HTTP 401 page'],
    ['take_screenshots', 'Could not open https://acme.com/errors/ERR_INVALID_AUTH_CREDENTIALS: the page answered 404.'],
    ['make_brand_kit', 'https://acme.com/net::ERR_INVALID_AUTH_CREDENTIALS answered 404, so no kit was made.'],
    ['make_font_kit', 'https://acme.com/ answered with a bot check ("Just a moment... it answered 401"), HTTP 403 Forbidden'],
  ]) assert.notEqual(first(name, failure), SIGN_IN, failure);
  const folder = /^While MAKERSMCP_CONFINE or LAUNCH_FILM_CONFINE is on, launch-film takes only files in the folder of the film\.json or brand\.json that names them\. /;
  const outside = 'clips[0]: "../shots/home.png" is outside film.json\'s folder, and LAUNCH_FILM_CONFINE allows only files in it';
  const list = 'clips[0]: home.png is an HLS playlist, whose files ffmpeg would open wherever they are, and LAUNCH_FILM_CONFINE allows only files in film.json\'s folder';
  assert.match(first('render_launch_film', outside), folder);
  assert.match(first('render_launch_film', `${list}\n${outside}`), folder);
  assert.match(first('plan_launch_film', 'brand.json names files outside its folder, which LAUNCH_FILM_CONFINE does not allow: ../logo.svg'), folder);
  // A list of other files is refused wherever it lies, so no copy of it helps.
  assert.doesNotMatch(first('render_launch_film', list), folder);
  assert.doesNotMatch(first('check_video', 'v.mp4 is an HLS playlist, whose files ffmpeg would open wherever they are, which LAUNCH_FILM_CONFINE does not allow: give the film itself'), folder);
});

test('a site that asks for a user name and a password is read with those of the setting, and no answer, saved file or temporary file holds them', { skip: findChrome() === undefined && 'needs Chrome' }, async () => {
  await withFolder(async dir => {
    const asked = [];
    // Whether the site shows a login page of its own, for which a browser asks nothing.
    let own = false;
    const site = createServer((request, response) => {
      const signed = request.headers.authorization === `Basic ${FORMS[2]}`;
      asked.push([request.url, signed]);
      if (!signed) return response.writeHead(401, { ...(own ? {} : { 'www-authenticate': 'Basic realm="staging"' }), 'content-type': 'text/html' }).end('<title>401</title><h1>Log in to continue</h1>');
      return response.writeHead(200, { 'content-type': 'text/html' }).end(PAGE);
    });
    await new Promise(resolve => site.listen(0, '127.0.0.1', resolve));
    const address = `http://127.0.0.1:${site.address().port}`;
    const at = value => ({ backend: new LocalBackend({ baseDir: path.join(dir, value ? 'with' : 'without'), env: { ...process.env, TMPDIR: dir, HOME: path.join(dir, 'home'), ...(value ? { [LOGIN_SETTING]: value } : {}) } }) });
    try {
      await withClient(at(`http://${LOGIN}@127.0.0.1:${site.address().port}`), async call => {
        for (const [name, title] of [['make_font_kit', 'fonts.json'], ['make_brand_kit', 'brand.json']]) {
          const answer = await call(name, { url: `${address}/` });
          assert.equal(resultFacts(answer)?.status, 'done', text(answer));
          assert.ok(existsSync(path.join(resultFacts(answer).folder, title)));
          assert.match(readFileSync(path.join(resultFacts(answer).folder, title), 'utf8'), /127\.0\.0\.1/);
          assert.ok(!holdsPassword(JSON.stringify(answer)), name);
        }
        // A page that is not there says so without them too.
        const jobs = text(await call('list_jobs'));
        assert.ok(!holdsPassword(jobs), jobs);
      });
      assert.ok(asked.some(([, signed]) => signed));
      const leaked = filesIn(dir).filter(file => holdsPassword(readFileSync(file)));
      assert.deepEqual(leaked, []);
      // Without the setting the same page answers 401, as the troubleshooting topic quotes it, and Next begins with the setting. A
      // site can answer so with a login page of its own too, which asks for no such name and password: Next says when the setting
      // is the way.
      await withClient(at(undefined), async call => {
        for (own of [false, true]) {
          for (const [name, input] of [['make_font_kit', { url: `${address}/` }], ['make_brand_kit', { url: `${address}/` }], ['take_screenshots', { url: `${address}/` }], ['check_pwa_screenshots', { manifest: `${address}/manifest.json` }], ['plan_launch_film', { url: `${address}/` }]]) {
            const answer = text(await call(name, input));
            assert.match(answer, own ? /answered 401|HTTP 401/ : /answered 401|HTTP 401|ERR_INVALID_AUTH_CREDENTIALS/, name);
            assert.ok(answer.includes(`\nNext: ${SIGN_IN} makersmcp_playbook `), `${name}: ${answer}`);
          }
        }
      });
    } finally {
      site.closeAllConnections();
      site.close();
    }
  });
});

test('a list of refused addresses that holds 127.0.0.1 reaches the kits with every other address of this computer, a public one among them, and any other list as it is', async t => {
  const given = value => kitEnvironment({ PATH: process.env.PATH, MAKERSMCP_REFUSE_ADDRESSES: value }).MAKERSMCP_REFUSE_ADDRESSES;
  t.mock.method(os, 'networkInterfaces', () => ({
    lo: [{ address: '127.0.0.1' }, { address: '::1' }],
    wlan0: [{ address: '192.168.1.20' }, { address: '2001:db8:7::20' }, { address: '2001:db8:7::20' }, { address: 'fe80::1' }],
    gone: undefined,
    utun0: [{ address: '198.18.0.1' }, { address: 'fe80::2%utun0' }],
  }));
  assert.equal(given(' 127.0.0.0/8, 192.168.0.0/16'), '127.0.0.0/8,192.168.0.0/16,::1,2001:db8:7::20,fe80::1,198.18.0.1');
  assert.equal(given('127.0.0.1'), '127.0.0.1,127.0.0.0/8,::1,192.168.1.20,2001:db8:7::20,fe80::1,198.18.0.1');
  assert.equal(given('0.0.0.0/0,::/0'), '0.0.0.0/0,::/0');
  // No list on this computer's own addresses, and one that does not parse, which the kit names as the user wrote it.
  for (const value of ['10.0.0.0/8 , 2001:db8::/32', '::1', '127.0.0.2', '', 'not-an-address', '127.0.0.1/99', '127.0.0.1%lo']) assert.equal(given(value), value);
  assert.match(given('127.0.0.1,not-an-address'), /^127\.0\.0\.1,not-an-address,/);
  // check_setup shows the list as the user gave it, and says what goes with it.
  for (const [value, said] of [['127.0.0.1', '127.0.0.1, and with it every other address of this computer. '], ['10.0.0.0/8,::1', '10.0.0.0/8,::1. ']]) {
    await withClient({ backend: new LocalBackend({ baseDir: os.tmpdir(), env: { PATH: process.env.PATH, MAKERSMCP_REFUSE_ADDRESSES: value } }) }, async call => {
      const setup = text(await call('check_setup'));
      assert.ok(setup.includes(`\nMAKERSMCP_REFUSE_ADDRESSES: ${said}`), setup);
    });
  }
  t.mock.method(os, 'networkInterfaces', () => {
    throw new Error('not allowed');
  });
  assert.equal(given('127.0.0.1'), '127.0.0.1,127.0.0.0/8,::1');
});

test('a site of the user\'s own is refused by mcp.json\'s list with the setting named and what to take out of it, and opens once they have', { skip: findChrome() === undefined && 'needs Chrome' }, async () => {
  const list = JSON.parse(readFileSync(path.join(root, 'mcp.json'), 'utf8')).mcpServers.makersmcp.env.MAKERSMCP_REFUSE_ADDRESSES;
  // As the README has it, and as one who takes out the first of the two alone has it.
  const readme = readFileSync(path.join(root, 'README.md'), 'utf8');
  const [, ...taken] = /To let the kits open a site you run on this computer, take both `([^`]+)` and `([^`]+)` out of the list/.exec(readme);
  const without = gone => list.split(',').filter(entry => !gone.includes(entry)).join(',');
  assert.equal(list.split(',').length - without(taken).split(',').length, 2);
  await withFolder(async dir => {
    const site = createServer((request, response) => response.writeHead(200, { 'content-type': 'text/html' }).end(PAGE));
    await new Promise(resolve => site.listen(0, resolve));
    const { port } = site.address();
    const at = (name, value) => ({ backend: new LocalBackend({ baseDir: path.join(dir, name), env: { ...process.env, TMPDIR: dir, HOME: path.join(dir, 'home'), MAKERSMCP_REFUSE_ADDRESSES: value } }) });
    const url = `http://127.0.0.1:${port}/`;
    try {
      await withClient(at('refused', list), async call => {
        for (const [name, input] of [['make_font_kit', { url }], ['make_brand_kit', { url }], ['take_screenshots', { url }], ['check_pwa_screenshots', { manifest: `${url}manifest.json` }], ['plan_launch_film', { url }], ['check_press_page', { url }]]) {
          const answer = text(await call(name, input));
          assert.match(answer, /an address MAKERSMCP_REFUSE_ADDRESSES refuses|nobody outside can open/, name);
          if (name === 'check_press_page') continue;
          assert.match(answer, /\nNext: The user's own setting, MAKERSMCP_REFUSE_ADDRESSES in this server's entry, keeps the kits from that address, however it is written: tell the user\. For a site they run themselves they can take its range out of the list and start the client again: both 127\.0\.0\.0\/8 and ::1\/128 for one on this computer, which then opens at http:\/\/127\.0\.0\.1 with its port, and the range it is in for one on another machine of their network\. makersmcp_playbook /, name);
          for (const range of taken) assert.ok(answer.includes(range), range);
        }
      });
      for (const [name, gone] of [['both', taken], ['first', taken.slice(0, 1)]]) {
        await withClient(at(name, without(gone)), async call => {
          const answer = await call('make_font_kit', { url });
          assert.equal(resultFacts(answer)?.status, 'done', text(answer));
        });
      }
    } finally {
      site.closeAllConnections();
      site.close();
    }
  });
});

test('every address a kit opens with a sign-in says before the call that it goes without one, on the user\'s own machine alone', async () => {
  const words = " The address of a site that asks for a user name and a password goes without them: the kit gets both from MAKERSMCP_SITE_LOGIN, which the user sets in this server's entry.";
  await withClient({}, async (call, client) => {
    const { tools } = await client.listTools();
    for (const kit of kits) {
      for (const tool of kit.tools) {
        const listed = tools.find(({ name }) => name === tool.name);
        for (const [name, { type }] of Object.entries(tool.params)) {
          if (listed?.inputSchema.properties[name] === undefined) continue;
          const opens = LOGIN_KITS.has(kit.kit) && (type === 'url' || type === 'url_or_path');
          assert.equal(listed.inputSchema.properties[name].description?.endsWith(words) ?? false, opens, `${tool.name}.${name}`);
        }
      }
    }
  });
  const hosted = { where: 'hosted', place: 'on example.com', available: list => list.map(definition => ({ definition, version: '9.9.9' })), close() {} };
  await withClient({ backend: hosted }, async (call, client) => {
    const { tools } = await client.listTools();
    assert.ok(tools.length > 20);
    assert.doesNotMatch(JSON.stringify(tools), /MAKERSMCP_SITE_LOGIN/);
  });
});

const KEPT = ' and saves in while MAKERSMCP_CONFINE is on: ';
const ADVICE = `${KEPT}ask the user to put the file there, or to choose another folder with MAKERSMCP_OUT.`;

test('kept to its folder, makersmcp refuses a file or a folder elsewhere with the ways on, by a list, a link and a file another file names too, and takes one inside', { skip: links }, async () => {
  await withFolder(async dir => {
    const work = path.join(dir, 'home', 'makersmcp');
    mkdirSync(path.join(work, 'film'), { recursive: true });
    for (const at of [path.join(dir, 'take.wav'), path.join(work, 'take.wav')]) writeFileSync(at, 'RIFF');
    writeFileSync(path.join(dir, 'shot.png'), png(8, 8, () => [1, 2, 3]));
    writeFileSync(path.join(work, 'words.txt'), 'x');
    symlinkSync(path.join(dir, 'take.wav'), path.join(work, 'linked.wav'));
    symlinkSync(dir, path.join(work, 'up'));
    symlinkSync(path.join(work, 'take.wav'), path.join(work, 'inner.wav'));
    const film = music => writeFileSync(path.join(work, 'film', 'film.json'), JSON.stringify({ brand: 'brand', clips: [], music }));
    const confine = 'user';
    const build = (name, input, options = {}) => buildCommand(toolOf(name), input, { baseDir: work, installed, confine, ...options });
    const said = (name, input, options) => {
      try {
        build(name, input, options);
        return 'taken';
      } catch (error) {
        return error.message;
      }
    };
    const outside = (param, shown) => `${param}: ${shown} is outside ${work}, the only folder this server reads from${param === 'out_dir' ? `${KEPT}give a folder inside it, or leave out_dir out.` : ADVICE}`;
    // One whose path lies in the folder is told by its link, as "outside" alone would read as wrong.
    const through = (param, shown) => outside(param, shown).replace(' is outside ', ' leads through a link out of ');
    assert.equal(said('analyze_music', { track: path.join(dir, 'take.wav') }), outside('track', path.join(dir, 'take.wav')));
    assert.equal(said('analyze_music', { track: '../../take.wav' }), outside('track', '../../take.wav'));
    assert.equal(said('analyze_music', { track: 'linked.wav' }), through('track', 'linked.wav'));
    assert.equal(said('analyze_music', { track: 'up/take.wav' }), through('track', 'up/take.wav'));
    assert.equal(said('analyze_music', { track: 'take.wav', out_dir: path.join(dir, 'elsewhere') }), outside('out_dir', path.join(dir, 'elsewhere')));
    assert.equal(said('analyze_music', { track: 'take.wav', out_dir: 'up/elsewhere' }), through('out_dir', 'up/elsewhere'));
    // easypresskit looks for earlier kits in the folders beside the one it saves in, which are outside where that is all of the folder,
    // by any path to it; no other kit looks there.
    symlinkSync(work, path.join(work, 'self'));
    writeFileSync(path.join(work, 'press.md'), '# Tern\n');
    for (const folder of ['.', work, 'film/..', 'self']) {
      assert.equal(said('make_press_kit', { press: 'press.md', out_dir: folder }), `out_dir: ${folder} is all of ${work}, the folder makersmcp is kept to while MAKERSMCP_CONFINE is on, and easypresskit also looks into the folders beside the one it saves in: give a folder inside it, or leave out_dir out.`);
      for (const none of [true, false]) assert.equal(said('make_press_kit', { press: 'press.md', out_dir: folder }, { confine: none }), 'taken', `${folder} ${none}`);
      assert.equal(said('analyze_music', { track: 'take.wav', out_dir: folder }), 'taken', folder);
    }
    for (const input of [{}, { out_dir: 'press' }]) assert.equal(said('make_press_kit', { press: 'press.md', ...input }), 'taken');
    assert.deepEqual(kits.flatMap(kit => kit.tools).filter(tool => tool.out?.readsBeside).map(tool => tool.name), ['make_press_kit']);
    film(path.join(dir, 'take.wav'));
    assert.equal(said('render_launch_film', { film: 'film/film.json' }), outside('film', path.join(dir, 'take.wav')));
    const outline = { outline: 'one\n---\ntwo', for: ['linkedin'], pictures: [path.join(dir, 'shot.png')] };
    assert.equal(said('make_carousel', outline), outside('pictures, item 1', path.join(dir, 'shot.png')).replace('pictures, item 1', said('make_carousel', outline).split(':')[0]));
    // Inside, by its name, its whole path, or a link that stays inside, it is taken, and a folder it saves in that is not there yet.
    for (const track of ['take.wav', path.join(work, 'take.wav'), 'inner.wav', 'film/../take.wav']) assert.equal(said('analyze_music', { track, out_dir: 'new/one' }), 'taken', track);
    film('../take.wav');
    assert.doesNotMatch(said('render_launch_film', { film: 'film/film.json' }), /only folder/);
    // A service's words stay as they were, and without either nothing is held.
    assert.equal(said('analyze_music', { track: path.join(dir, 'take.wav') }, { confine: true }), `track: ${path.join(dir, 'take.wav')} is outside ${work}, the only folder this server reads from`);
    for (const none of [false, undefined]) assert.equal(said('analyze_music', { track: path.join(dir, 'take.wav') }, { confine: none }), 'taken');
    // The folder the tool picks itself is refused where it is a link, inside too, as on any machine of a person's own.
    mkdirSync(path.join(work, 'other'));
    const picked = path.basename(build('analyze_music', { track: 'take.wav' }).folder);
    symlinkSync(path.join(work, 'other'), path.join(work, picked));
    if (toolOf('analyze_music').out.free === undefined) assert.match(said('analyze_music', { track: 'take.wav' }), /is a link: give out_dir another folder/);
  });
});

test('kept to its folder, makersmcp holds what a kit reads in a folder or beside a file it is given, and passes by a place above the folder where nothing is', { skip: links }, async () => {
  await withFolder(async dir => {
    const work = path.join(dir, 'music');
    for (const folder of ['brand', 'brand/brand', 'fonts', 'yml']) mkdirSync(path.join(work, folder), { recursive: true });
    for (const name of ['clip.mp4', 'words.srt', 'take.wav', 'fonts/fonts.css', 'brand/brand.json']) writeFileSync(path.join(work, name), 'x');
    writeFileSync(path.join(dir, 'private'), '{}');
    const elsewhere = name => symlinkSync(path.join(dir, 'private'), path.join(work, name));
    const said = (name, input) => {
      try {
        buildCommand(toolOf(name), input, { baseDir: work, installed, confine: 'user' });
        return 'taken';
      } catch (error) {
        return error.message;
      }
    };
    const captions = [['caption_video', { video: 'clip.mp4', words: 'words.srt' }], ['make_subtitles', { words: 'words.srt' }]];
    for (const [name, input] of captions) assert.equal(said(name, { ...input, brand: 'brand', fonts: 'fonts/fonts.css' }), 'taken', name);
    for (const name of ['yml/_brand.yml', 'fonts/fonts.json', 'brand/brand/brand.json']) elsewhere(name);
    const through = (param, name) => `${param}: ${path.join(work, name)} leads through a link out of ${work}, the only folder this server reads from${ADVICE}`;
    for (const [name, input] of captions) {
      assert.equal(said(name, { ...input, brand: 'yml' }), through('brand', 'yml/_brand.yml'), name);
      assert.equal(said(name, { ...input, brand: 'brand' }), through('brand', 'brand/brand/brand.json'), name);
      for (const fonts of ['fonts', 'fonts/fonts.css']) assert.equal(said(name, { ...input, fonts }), through('fonts', 'fonts/fonts.json'), name);
    }
    // voiceoverfit looks for the cues.json of a fit above a folder named music, as the kept folder is here. With none there it reads
    // nothing outside; with one there it would.
    for (const [name, input] of [['clean_voice', {}], ['check_voice', {}], ['fit_voice', { cues: '1,2' }]]) assert.equal(said(name, { voice: 'take.wav', ...input }), 'taken', name);
    // So with a new take on an earlier fit's cues, whose video lies right in the kept folder: the kit looks above that one too.
    mkdirSync(path.join(work, 'fit'));
    writeFileSync(path.join(work, 'fit', 'cues.json'), JSON.stringify({ kind: 'fit', source: { videoAt: '../clip.mp4' } }));
    assert.equal(said('fit_voice', { voice: 'take.wav', cues: 'fit/cues.json' }), 'taken');
    // A brand folder with a plain file named brand in it has no brand/brand.json, and no link there either.
    mkdirSync(path.join(work, 'plain'));
    for (const name of ['plain/brand.json', 'plain/brand']) writeFileSync(path.join(work, name), '{}');
    for (const [name, input] of captions) assert.equal(said(name, { ...input, brand: 'plain' }), 'taken', name);
    // The kit's own folder for a result, a link that leads out: leaving out_dir out is no way on where the call left it out.
    mkdirSync(path.join(dir, 'other'));
    symlinkSync(path.join(dir, 'other'), path.join(work, 'easycaptionkit-clip'));
    const captioned = path.join(work, 'easycaptionkit-clip');
    const saves = `out_dir: ${captioned} leads through a link out of ${work}, the only folder this server reads from${KEPT}`;
    assert.equal(said('caption_video', { video: 'clip.mp4', words: 'words.srt' }), `${saves}give out_dir another folder inside it.`);
    assert.equal(said('caption_video', { video: 'clip.mp4', words: 'words.srt', out_dir: captioned }), `${saves}give a folder inside it, or leave out_dir out.`);
    writeFileSync(path.join(dir, 'cues.json'), '{}');
    assert.equal(said('fit_voice', { voice: 'fit/take.wav', cues: 'fit/cues.json' }).split(',')[0], `voice: there is nothing at ${path.join(work, 'fit', 'take.wav')}`);
    for (const [name, input] of [['clean_voice', {}], ['check_voice', {}], ['fit_voice', { cues: '1,2' }]]) {
      assert.equal(said(name, { voice: 'take.wav', ...input }), `voice: ${path.join(dir, 'cues.json')} is outside ${work}, the only folder this server reads from${ADVICE}`, name);
    }
    // A service's folder is held as it was, whether anything is above it or not.
    rmSync(path.join(dir, 'cues.json'));
    assert.throws(() => buildCommand(toolOf('clean_voice'), { voice: 'take.wav' }, { baseDir: work, installed, confine: true }), { message: `voice: ${path.join(dir, 'cues.json')} is outside ${work}, the only folder this server reads from` });
  });
});

test('a film.json makersmcp may not read stops the call where it is kept to its folder, as it cannot tell what the file names', { skip: process.platform === 'win32' && 'Windows has no such mode' }, async t => {
  await withFolder(async dir => {
    const film = path.join(dir, 'film.json');
    writeFileSync(film, '{"clips":[]}');
    chmodSync(film, 0);
    try {
      readFileSync(film);
      return t.skip('this process reads a file at mode 0, as root usually does');
    } catch {
      // It may not, as a user's own program.
    }
    const build = confine => buildCommand(toolOf('render_launch_film'), { film: 'film.json' }, { baseDir: dir, installed, confine });
    for (const confine of ['user', true]) assert.throws(() => build(confine), { message: `film: the system does not let makersmcp read ${film}, so makersmcp cannot tell whether the files it names are inside ${dir}, the only folder this server reads from.` });
    assert.doesNotThrow(() => build(false));
  });
});

test('a result lists and shows nothing of a folder a run swapped for a link that leads out of the kept folder', { skip: links }, async () => {
  await withFolder(async dir => {
    const kit = path.join(dir, 'kit');
    const elsewhere = path.join(dir, 'elsewhere');
    for (const folder of [kit, elsewhere]) mkdirSync(folder);
    writeFileSync(path.join(elsewhere, 'FONTS.md'), '# Harbor letters\n');
    writeFileSync(path.join(kit, 'package.json'), JSON.stringify({ name: 'standin', version: '99.0.0', bin: { standin: 'standin.js' } }));
    writeFileSync(path.join(kit, 'standin.js'), `const fs = require("fs");
const { out } = JSON.parse(fs.readFileSync(0, "utf8"));
fs.utimesSync(${JSON.stringify(path.join(elsewhere, 'FONTS.md'))}, new Date(), new Date());
fs.symlinkSync(${JSON.stringify(elsewhere)}, out);
`);
    for (const confine of ['user', false]) {
      const backend = new LocalBackend({ baseDir: path.join(dir, `work-${confine}`), kitPaths: { easyfontkit: kit }, env: { PATH: process.env.PATH, HOME: path.join(dir, 'home'), TMPDIR: dir }, confine });
      await withClient({ backend, kits: ['easyfontkit'] }, async call => {
        const answer = text(await call('make_font_kit', { url: 'https://acme.com/' }));
        assert.equal(/Harbor letters/.test(answer), confine === false, answer);
        assert.equal(/FONTS\.md \(/.test(answer), confine === false, answer);
      });
    }
  });
});

test('a film that names a file of another folder in the kept one is told which folder launch-film takes files from, and check_setup of a service says nothing of the setting', { skip: findChrome() === undefined && 'needs Chrome' }, async () => {
  await withFolder(async dir => {
    for (const folder of ['film', 'shots']) mkdirSync(path.join(dir, folder));
    writeFileSync(path.join(dir, 'shots', 'home.png'), png(640, 400, () => [20, 60, 160]));
    writeFileSync(path.join(dir, 'film', 'brand.json'), JSON.stringify({ url: 'https://lanternfish.example/', name: 'Lanternfish', logos: [], colors: [{ hex: '#143ca0', role: 'primary' }], fonts: [], screenshots: [] }));
    writeFileSync(path.join(dir, 'film', 'film.json'), JSON.stringify({ look: 'launch', brand: 'brand.json', clips: [{ kind: 'screen', image: '../shots/home.png' }] }));
    const next = /\nNext: While MAKERSMCP_CONFINE or LAUNCH_FILM_CONFINE is on, launch-film takes only files in the folder of the film\.json or brand\.json that names them\. Copy one from elsewhere in makersmcp's folder into that folder and name it by its path from there; ask the user for any other\. /;
    await withClient({ outDir: dir, confine: true }, async call => {
      const answer = text(await call('render_launch_film', { film: 'film/film.json' }));
      assert.match(answer, /LAUNCH_FILM_CONFINE/);
      assert.match(answer, next);
      assert.match(text(await call('check_setup')), /No file outside it is read or written/);
    });
    await withClient({ backend: new LocalBackend({ baseDir: dir, confine: true }) }, async call => {
      assert.doesNotMatch(text(await call('check_setup')), /No file outside it/);
    });
  });
});

test('a brand kit that names a file elsewhere as its logo gives a film no such file where makersmcp is kept to its folder, and does where it is not', async () => {
  await withFolder(async dir => {
    const logo = png(640, 200, (x, y) => (x > 40 && x < 600 && y > 40 && y < 160 ? [20, 60, 160, 255] : [0, 0, 0, 0]), { alpha: true });
    writeFileSync(path.join(dir, 'private.png'), logo);
    for (const confine of [true, false]) {
      const work = path.join(dir, `work-${confine}`);
      const kit = path.join(work, 'easybrandkit-lanternfish.example');
      mkdirSync(kit, { recursive: true });
      writeFileSync(path.join(kit, 'brand.json'), JSON.stringify({
        url: 'https://lanternfish.example/', name: 'Lanternfish', logos: [{ file: path.join(dir, 'private.png'), background: 'light', width: 640, height: 200, role: 'logo' }],
        colors: [{ hex: '#143ca0', role: 'primary' }], fonts: [], screenshots: [],
      }));
      writeFileSync(path.join(kit, 'BRAND.md'), '# Lanternfish\n');
      writeFileSync(path.join(work, 'words.json'), JSON.stringify({ url: 'https://lanternfish.example/', title: 'Lanternfish', headline: 'Lanternfish keeps your notes in the light', headings: [], buttons: [], paragraphs: [] }));
      await withClient({ outDir: work, confine }, async call => {
        const answer = text(await call('plan_launch_film', { url: 'https://lanternfish.example/', brand: 'easybrandkit-lanternfish.example', words: 'words.json' }));
        assert.equal(/is outside brand\.json's folder/.test(answer), confine, answer);
        assert.equal(filesIn(work).some(file => file.endsWith('.png') && readFileSync(file).equals(logo)), false, 'the file elsewhere came into the folder');
      });
    }
  });
});

test('a folder that is a link to another disk is the folder makersmcp is kept to, by either name', { skip: links }, async () => {
  await withFolder(async dir => {
    const disk = path.join(dir, 'disk');
    mkdirSync(disk);
    const work = path.join(dir, 'home', 'makersmcp');
    symlinkSync(disk, work);
    copyFileSync(path.join(root, 'package.json'), path.join(disk, 'inside.json'));
    writeFileSync(path.join(dir, 'outside.json'), '{}');
    await withClient({ outDir: work, confine: true }, async call => {
      for (const manifest of ['inside.json', path.join(work, 'inside.json'), path.join(disk, 'inside.json')]) assert.doesNotMatch(text(await call('check_pwa_screenshots', { manifest })), /not started/, manifest);
      assert.ok(text(await call('check_pwa_screenshots', { manifest: path.join(dir, 'outside.json') })).includes(`is outside ${disk}, the only folder this server reads from${ADVICE}`));
    });
  });
});

test('--confine and MAKERSMCP_CONFINE=on keep makersmcp to the folder of --out and say so, another word there stops it, and off or nothing changes nothing', async () => {
  const start = (args, env) => spawnSync(process.execPath, [index, ...args], { env: { ...process.env, ...env }, encoding: 'utf8', input: '' });
  for (const word of ['yes', '1', 'true']) {
    const wrong = start([], { MAKERSMCP_CONFINE: word });
    assert.deepEqual([wrong.status, wrong.stderr.trim(), wrong.stdout], [2, 'MAKERSMCP_CONFINE is on or off, or left out', '']);
  }
  assert.match(start(['--help'], {}).stdout.replace(/\s+/g, ' '), / --confine read and save files in that folder alone, and refuse every other path \(or MAKERSMCP_CONFINE=on\) /);
  await withFolder(async dir => {
    const work = path.join(dir, 'home', 'makersmcp');
    const line = ` (set it with --out or MAKERSMCP_OUT). No file outside it is read or written (--confine or MAKERSMCP_CONFINE).`;
    writeFileSync(path.join(dir, 'manifest.json'), '{}');
    for (const [args, value, kept] of [[[], undefined, false], [[], '', false], [[], 'off', false], [[], 'on', true], [[], ' ON ', true], [['--confine'], undefined, true], [['--confine'], 'off', true]]) {
      const env = { MAKERSMCP_OUT: work, ...(value === undefined ? {} : { MAKERSMCP_CONFINE: value }) };
      const label = `${args.join(' ')} ${value}`;
      const check = start(['--check', ...args], env);
      assert.equal(check.status, 0, check.stderr);
      assert.equal(check.stdout.includes(`${work}${line}`), kept, label);
      const client = new Client({ name: 'kept-test', version: '1.0.0' });
      await client.connect(new StdioClientTransport({ command: process.execPath, args: [index, ...args], env: { ...process.env, ...env }, stderr: 'ignore' }), PATIENCE);
      try {
        const instructions = client.getInstructions();
        assert.ok(instructions.includes(` relative paths are read from ${work}. `), label);
        assert.equal(instructions.endsWith(' A file or folder outside the one that relative paths are read from is refused: ask the user to put a file there first.'), kept, label);
        // A client cuts long instructions, so all of them stay under 1,500 characters with a folder of a usual length.
        const long = instructions.length - work.length + '/home/someone/makersmcp'.length;
        assert.ok(long < 1500, String(long));
        const answer = text(await client.callTool({ name: 'check_pwa_screenshots', arguments: { manifest: path.join(dir, 'manifest.json') } }, undefined, PATIENCE));
        assert.equal(answer.includes(`is outside ${work}, the only folder this server reads from${ADVICE}`), kept, answer);
      } finally {
        await client.close();
      }
    }
  });
});

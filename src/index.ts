#!/usr/bin/env node

import { parseArgs } from 'node:util';
import { describeSetup, loadKitDefinitions, serveStdio, version, type MakersMcpOptions } from './server.js';
import { startFolderProblem } from './setup.js';

const HELP = `Usage: makersmcp [options]

Runs the MakersMCP server on stdio, for an MCP client like Claude, Cursor,
VS Code or Codex. Every kit comes with makersmcp and is turned on.

Options:
  --kits <list>        turn on only these kits, like easybrandkit,launch-film
                       (or MAKERSMCP_KITS); all, or leaving it out, turns on
                       every kit
  --out <dir>          where kits save (or MAKERSMCP_OUT; default: the folder
                       makersmcp starts in, or ~/makersmcp); made with the
                       first job when it is not there
  --confine            read and save files in that folder alone, and refuse
                       every other path (or MAKERSMCP_CONFINE=on)
  --kit-path <k=dir>   use a kit's checkout instead of its package, like
                       musicfit=../musicfit (repeat it, or MAKERSMCP_KIT_PATHS
                       with commas)
  --no-pictures        answer in words alone, with no small copies of the
                       pictures a kit made (or MAKERSMCP_PICTURES=off; default:
                       on, but for an app known not to show them to its model)
  --check              print the kits, the Chrome and the ffmpeg found for them
                       (and ffprobe while a kit that reads videos with it is on),
                       the folder, and MAKERSMCP_REFUSE_ADDRESSES and the sites of
                       MAKERSMCP_SITE_LOGIN while they are set, and exit
  -h, --help           show this help
  -v, --version        show the version

Needs Node 22 or newer. The kits need Chrome, Chromium, Edge or Brave, and
ffmpeg for video and sound.`;

function list(text: string | undefined): string[] {
  return (text ?? '').split(',').map(item => item.trim()).filter(Boolean);
}

let parsed;
try {
  parsed = parseArgs({
    options: {
      kits: { type: 'string' },
      out: { type: 'string' },
      'kit-path': { type: 'string', multiple: true },
      'no-pictures': { type: 'boolean' },
      confine: { type: 'boolean' },
      check: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
    },
  }).values;
} catch (error) {
  console.error(`${error instanceof Error ? error.message : String(error)}\n\n${HELP}`);
  process.exit(2);
}

if (parsed.help) {
  console.log(HELP);
  process.exit(0);
}
if (parsed.version) {
  console.log(version);
  process.exit(0);
}

const kitPaths: Record<string, string> = {};
const pathsOf: string[] = [];
for (const entry of [...list(process.env['MAKERSMCP_KIT_PATHS']), ...(parsed['kit-path'] ?? [])]) {
  const at = entry.indexOf('=');
  if (at < 1) {
    console.error(`--kit-path ${entry}: write it as kit=folder`);
    process.exit(2);
  }
  kitPaths[entry.slice(0, at)] = entry.slice(at + 1);
  pathsOf.push(entry.slice(0, at));
}

// A word that is neither would leave the pictures on for somebody who wrote no, so it stops makersmcp.
const pictures = (process.env['MAKERSMCP_PICTURES'] ?? '').trim().toLowerCase();
if (!['', 'on', 'off'].includes(pictures)) {
  console.error('MAKERSMCP_PICTURES is on or off, or left out');
  process.exit(2);
}

// Neither here: a word that is no answer would leave files outside the folder open to a user who asked for them to be kept out.
const confine = (process.env['MAKERSMCP_CONFINE'] ?? '').trim().toLowerCase();
if (!['', 'on', 'off'].includes(confine)) {
  console.error('MAKERSMCP_CONFINE is on or off, or left out');
  process.exit(2);
}

const options: MakersMcpOptions = {
  kits: list(parsed.kits ?? process.env['MAKERSMCP_KITS']),
  // A leading ~ is the home folder: a client's JSON settings have no shell to expand it.
  outDir: parsed.out ?? (process.env['MAKERSMCP_OUT'] || undefined),
  kitPaths,
  confine: parsed.confine === true || confine === 'on',
  ...(parsed['no-pictures'] || pictures === 'off' ? { pictures: false } : pictures === 'on' ? { pictures: true } : {}),
};

try {
  // As --kits does with a name it does not know: left alone, the checkout would never run and nothing would say so.
  const known = loadKitDefinitions().map(({ kit }) => kit);
  const unknown = pathsOf.filter(kit => !known.includes(kit));
  if (unknown.length) {
    throw new Error(`A kit path names a kit makersmcp has no file of: ${unknown.join(', ')}. The kits are ${known.join(', ')}. `
      + 'docs/kits.md in the repository shows how one of your own is tried.');
  }
  if (parsed.check) {
    console.log(await describeSetup(options));
    process.exit(0);
  }
  await serveStdio(options);
  console.error(`makersmcp ${version} running on stdio`);
} catch (error) {
  console.error(startFolderProblem(error) ?? (error instanceof Error ? error.message : String(error)));
  process.exit(1);
}

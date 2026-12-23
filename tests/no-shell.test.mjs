// No value a client sends reaches a shell: makersmcp starts a kit, and ends one's processes, by spawn or spawnSync, the arguments
// as a list, with no shell between, as one would read a file named `$(touch x).mp4` as an order. The eight kits hold the same of
// their own code in test/no-shell.test.js, the same file in each. This one reads what npm carries: dist, as tsc writes it.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const TAKEN = new Set(["spawn", "spawnSync"]);

// The one other place that names child_process: the list of modules judge-worker.js watches while it judges a pattern.
const KNOWN = ["'dgram', 'child_process', 'cluster'"];

// The ways to a shell in a script's text, comment lines left out: a name of
// child_process past the two, however it is reached, the option that puts a
// shell between, a shell as the program, by its name or by the setting that
// names one, and a process handed over.
function ways(text) {
  let code = text.replace(/^\s*(?:\/\/|\/?\*).*$/gm, "");
  for (const line of KNOWN) code = code.replace(line, "");
  const named = (all, names) => (names.split(",").every((name) => TAKEN.has(name.trim())) ? "" : all);
  code = code
    .replace(/const \{([^{}:]*)\} = require\(["'](?:node:)?child_process["']\);/g, named)
    .replace(/import \{([^{}]*)\} from ["'](?:node:)?child_process["'];/g, named)
    .replace(/require\(["'](?:node:)?child_process["']\)\.(?:spawn|spawnSync)\(/g, "");
  const found = [];
  const look = (what, pattern) => {
    for (const [seen] of code.matchAll(pattern)) found.push(`${what}: ${seen.trim()}`);
  };
  look("child_process", /[^\n]*["'`](?:node:)?child_process["'`][^\n]*/g);
  look("child_process", /process\s*\.\s*binding\b[^\n]*/g);
  look("shell option", /\bshell["']?\s*:(?!\s*false\b)[^\n]*/g);
  look("shell option", /[{,]\s*shell\s*[,}]/g);
  look("shell option", /\.\s*shell\s*=[^=][^\n]*/g);
  look("shell as the program", /["'`](?:(?:\/usr)?\/bin\/)(?:ba|da|z|k|tc|c|fi)?sh["'`]/g);
  look("shell as the program", /["'`](?:sh|bash|zsh|ksh|cmd|powershell|pwsh)(?:\.exe)?["'`]/gi);
  look("shell as the program", /\b(?:SHELL|ComSpec|COMSPEC)\b/g);
  look("process handed over", /process\s*\.\s*execve\s*\([^\n]*/g);
  return found;
}

test("each way to a shell is told, and a program started by its name with a list is not", () => {
  const right = [
    'const { spawn } = require("child_process");\nspawn("ffmpeg", ["-i", file], { stdio: "ignore" });',
    'const { spawn, spawnSync } = require("node:child_process");',
    'import { spawn, spawnSync } from "node:child_process";',
    'const r = require("node:child_process").spawnSync(program, ["-version"], { shell: false });',
    '// a shell: true in a comment, and require("child_process").exec(line)\n * shell: true',
    '"--pad <what>  a color like \'#0f172a\' (quoted, or the shell drops it)"',
    `for (const name of [${KNOWN[0]}]) watch(name);`,
  ];
  for (const text of right) assert.deepEqual(ways(text), [], text);
  const wrong = [
    'const { exec } = require("child_process");',
    'const { spawn, execSync } = require("node:child_process");',
    'const { spawn: start } = require("node:child_process");',
    'const cp = require("node:child_process");\ncp.exec(`ffmpeg -i ${file}`);',
    'require("child_process").execFile(program, list);',
    'import { spawn, exec } from "node:child_process";',
    'import * as programs from "node:child_process";',
    'const { exec } = process.getBuiltinModule("child_process");',
    'process.binding("spawn_sync").spawn({});',
    'spawn(line, { shell: true });',
    'spawn(line, [], { stdio: "pipe", shell: process.platform === "win32" });',
    'spawn(line, [], { shell });',
    "options.shell = true;",
    'spawn("sh", ["-c", line]);',
    'spawnSync("/bin/bash", ["-c", line]);',
    'spawn("cmd.exe", ["/c", line]);',
    "spawn(process.env.ComSpec, list);",
    'process.execve("/usr/bin/env", ["env", line], {});',
    `for (const name of [${KNOWN[0]}]) watch(name);\nrequire('child_process').exec(line);`,
  ];
  for (const text of wrong) assert.notDeepEqual(ways(text), [], text);
});

test("makersmcp's code has no way to a shell", () => {
  const scripts = fs.readdirSync(path.join(ROOT, "dist"), { recursive: true }).filter((name) => /\.[cm]?js$/.test(name));
  for (const name of ["index.js", "jobs.js", "supervise.js", "judge-worker.js"]) assert.ok(scripts.includes(name), name);
  for (const name of scripts) assert.deepEqual(ways(fs.readFileSync(path.join(ROOT, "dist", name), "utf8")), [], name);
});

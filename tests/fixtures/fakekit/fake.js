#!/usr/bin/env node
// A kit for the tests: it writes a folder like the real kits do, says what it is
// doing on stderr and its summary on stdout. The address picks what happens:
// fail exits 3, slow runs until the test lets it end (below), bad fails a check, broken cannot run its
// check, usage is an argument error followed by the usage text, noisy fails at
// the end of a long log, tree starts a process of its own, like a browser,
// and runs until it is stopped, links leaves its report as a link to the
// secret.env two folders up, a file it was not given, and clear deletes the
// report an earlier run left in its folder as it starts, as the real kits clear
// their files. Started with --params - alone, as makersmcp starts a kit whose input is params, like the easybrandkit
// the stdio tests point at it, it reads its call from the one line of JSON on its stdin instead, each value by the member
// its flag names: url, out and command.
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const params = process.argv.length === 4 && process.argv[2] === "--params" && process.argv[3] === "-";
const line = params ? JSON.parse(fs.readFileSync(0, "utf8")) : undefined;
const args = params ? ["--params", "-"] : process.argv.slice(2);
const flag = (name) => {
  if (params) return line[name.slice(2)];
  const at = args.indexOf(name);
  return at === -1 ? undefined : args[at + 1];
};
const isCheck = params ? line.command === "check" : args[0] === "check";
const target = params ? line.url : isCheck ? args[1] : args[0];
const out = flag("--out");
// In a path inside the temporary folder (os.tmpdir() as written or resolved, or its real path), the word is read after
// that folder and the first name below it, the folder a test's mkdtemp made, as either can hold such a word by chance:
// a TMPDIR of /home/me/worktree holds tree, a name like makersmcp-test-x0bad1 holds bad. Any other target is read whole.
const roots = [os.tmpdir(), path.resolve(os.tmpdir())];
try { roots.push(fs.realpathSync(os.tmpdir())); } catch {}
const root = typeof target === "string" ? roots.find((r) => target.startsWith(r + path.sep)) : undefined;
const word = root === undefined ? target : target.slice(root.length + 1).split(path.sep).slice(1).join(path.sep);

process.stderr.write(`Opening ${target}...\n`);
if (/fail/.test(word)) {
  process.stderr.write("Something broke\n");
  process.exit(3);
}
if (/usage/.test(word)) {
  const usage = Array.from({ length: 40 }, (_, i) => `  --option-${i + 1} <value>   what option ${i + 1} does`);
  process.stderr.write(`fakekit: --count takes 1 to 5\n\nUsage: fakekit <url> [options]\n\n${usage.join("\n")}\n`);
  process.exit(2);
}
if (/noisy/.test(word)) {
  process.stderr.write("fakekit: the first step\n");
  for (let i = 1; i <= 60; i++) process.stderr.write(`step ${i}...\n`);
  process.stderr.write("fakekit: gave up after step 60\n");
  process.exit(1);
}
if (isCheck && /broken/.test(word)) {
  process.stderr.write(`fakekit: ${target} could not be read\n`);
  process.exit(1);
}
if (out && /clear/.test(word)) fs.rmSync(path.join(out, "REPORT.md"), { force: true });

const finish = () => {
  if (isCheck) {
    const pass = !/bad/.test(word);
    if (out) {
      fs.mkdirSync(out, { recursive: true });
      fs.writeFileSync(path.join(out, "REPORT.md"), `# ${pass ? "PASS" : "FAIL"}\n\n${target}\n`);
    }
    process.stdout.write(`${pass ? "PASS" : "FAIL"} ${target}\n`);
    process.exit(pass ? 0 : 1);
  }
  if (out) {
    fs.mkdirSync(path.join(out, "parts"), { recursive: true });
    fs.writeFileSync(path.join(out, "REPORT.md"), `# Report\n\nMade from ${target}.\n`);
    fs.writeFileSync(path.join(out, "parts", "data.json"), "{}\n");
  }
  process.stdout.write(`Saved the fake kit to ${out}\nargs: ${JSON.stringify(args)}\n${params ? `line: ${JSON.stringify(line)}\n` : ""}`);
};

if (/links/.test(word)) {
  fs.mkdirSync(out, { recursive: true });
  fs.symlinkSync(path.join(out, "..", "..", "secret.env"), path.join(out, "REPORT.md"));
  process.stdout.write(`Saved a link in ${out}\n`);
} else if (/tree/.test(word)) {
  // A browser stand-in: its own process, with no pipes back, the way kits start Chrome.
  const browser = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  fs.mkdirSync(out, { recursive: true });
  // Written under another name and renamed, so a test that waits for pids.json never reads it half written.
  fs.writeFileSync(path.join(out, "pids.json.part"), JSON.stringify({ kit: process.pid, browser: browser.pid }));
  fs.renameSync(path.join(out, "pids.json.part"), path.join(out, "pids.json"));
  let step = 0;
  setInterval(() => process.stderr.write(`Working ${++step}...\n`), 200);
} else if (/slow/.test(word)) {
  // It runs until a file named slow.go is in the folder it runs in, the folder makersmcp saves in, which the test writes
  // once it has made its calls, so no call of a test races a timer. It ends with nothing written once that folder is gone.
  const here = process.cwd();
  let step = 0;
  const timer = setInterval(() => process.stderr.write(`Working ${++step}...\n`), 200);
  const gate = setInterval(() => {
    const gone = !fs.existsSync(here);
    if (!gone && !fs.existsSync(path.join(here, "slow.go"))) return;
    clearInterval(gate);
    clearInterval(timer);
    if (gone) process.exit(1);
    finish();
  }, 20);
} else {
  finish();
}

#!/usr/bin/env node
// A kit for the tests that takes its call as one JSON object on its stdin, started with --params - alone, as a kit file's
// input "params" has makersmcp start it. It reads its stdin to its end and writes what it got, its arguments and the object,
// to PARAMS.json in the folder the object's out names, and its summary on stdout. The name of the file its source names picks
// what happens: tree starts a process of its own, like a browser, and runs until it is stopped; slow runs until a file named
// slow.go is in the folder it runs in; any other is a run that ends well at once.
const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");

const args = process.argv.slice(2);
if (args.length !== 2 || args[0] !== "--params" || args[1] !== "-") {
  process.stderr.write(`paramskit: --params - takes the call on stdin, and nothing else may stand beside it: ${JSON.stringify(args)}\n`);
  process.exit(2);
}
const chunks = [];
process.stdin.on("data", (chunk) => chunks.push(chunk));
process.stdin.on("end", () => {
  const text = Buffer.concat(chunks).toString("utf8");
  let object;
  try {
    object = JSON.parse(text);
  } catch {
    process.stderr.write("paramskit: its stdin holds no JSON object\n");
    process.exit(2);
  }
  const out = object.out;
  const word = path.basename(String(object.source ?? ""));
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, "PARAMS.json"), `${JSON.stringify({ args, object, stdin: text }, null, 2)}\n`);
  const finish = () => {
    process.stdout.write(`Saved the params kit to ${out}\n`);
    process.exit(0);
  };
  if (/tree/.test(word)) {
    // A browser stand-in: its own process, with no pipes back, the way kits start Chrome.
    const browser = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
    // Written under another name and renamed, so a test that waits for pids.json never reads it half written.
    fs.writeFileSync(path.join(out, "pids.json.part"), JSON.stringify({ kit: process.pid, browser: browser.pid }));
    fs.renameSync(path.join(out, "pids.json.part"), path.join(out, "pids.json"));
    setInterval(() => process.stderr.write("Working...\n"), 200);
  } else if (/slow/.test(word)) {
    const here = process.cwd();
    const gate = setInterval(() => {
      if (fs.existsSync(here) && !fs.existsSync(path.join(here, "slow.go"))) return;
      clearInterval(gate);
      finish();
    }, 20);
  } else {
    finish();
  }
});

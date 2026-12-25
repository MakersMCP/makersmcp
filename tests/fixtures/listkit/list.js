#!/usr/bin/env node
// A kit for the tests that takes a list of files in an order and saves only in a folder that is new or empty, as a kit of slides
// does. It takes its call as one JSON object on its stdin, writes the object to LIST.json in the folder its out names, with the name
// of each file by its place, and its summary on stdout. The name of a file given picks what happens: fails is a file the kit cannot
// read, named by its path; slow runs until a file named slow.go is in the folder it runs in; flawed ends with 1 once its files are
// written, as a check that finds something does; any other is a run that ends well.
const fs = require("fs");
const path = require("path");

const SYSTEM_FILES = [".DS_Store", "Thumbs.db", "desktop.ini"];
const refuse = (words, code) => {
  process.stderr.write(`listkit: ${words}\n`);
  process.exit(code);
};
if (process.argv.slice(2).join(" ") !== "--params -") refuse("--params - takes the call on stdin", 2);
const chunks = [];
process.stdin.on("data", (chunk) => chunks.push(chunk));
process.stdin.on("end", () => {
  const object = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  const files = [...(object.photos ?? []), ...(object.pictures ?? []), ...(object.brands ?? [])];
  const unread = files.find((file) => /fails/.test(path.basename(file)));
  if (unread) refuse(`could not read ${unread}: it is no picture`, 1);
  if (object.command === "list" && fs.existsSync(object.out) && fs.readdirSync(object.out).some((name) => !SYSTEM_FILES.includes(name))) {
    refuse(`${object.out} holds files already`, 1);
  }
  const finish = () => {
    fs.mkdirSync(object.out, { recursive: true });
    fs.writeFileSync(path.join(object.out, "LIST.json"), `${JSON.stringify({ object, names: files.map((file) => path.basename(file)) }, null, 2)}\n`);
    process.stdout.write(`Saved ${files.length} files to ${object.out}\n`);
    process.exit(files.some((file) => /flawed/.test(path.basename(file))) ? 1 : 0);
  };
  if (!files.some((file) => /slow/.test(path.basename(file)))) {
    finish();
    return;
  }
  const here = process.cwd();
  const gate = setInterval(() => {
    if (fs.existsSync(here) && !fs.existsSync(path.join(here, "slow.go"))) return;
    clearInterval(gate);
    finish();
  }, 20);
});

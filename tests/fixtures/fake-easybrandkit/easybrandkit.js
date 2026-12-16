#!/usr/bin/env node
// easybrandkit for the tests, without a browser or the network: it readies its folder
// with the real easybrandkit's prepareDir, which replaces an earlier kit's own files,
// keeps the rest and refuses a folder that holds no kit, then writes a small kit there.
// As easybrandkit 0.5.0, the first that takes its call as one JSON object, it answers
// --version alone with its version, as launch-film asks it before it runs one, and with
// --params - alone reads its call from the one line of JSON on its stdin, the address
// as url and the folder as out, as launch-film 0.4.0 hands it.
const fs = require("fs");
const path = require("path");
const { prepareDir } = require("easybrandkit");

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === "--version") {
  process.stdout.write(`${require("./package.json").version}\n`);
  process.exit(0);
}
if (args.length !== 2 || args[0] !== "--params" || args[1] !== "-") {
  process.stderr.write(`easybrandkit: give --params - alone, not ${JSON.stringify(args)}\n`);
  process.exit(2);
}
const { url, out } = JSON.parse(fs.readFileSync(0, "utf8"));
try {
  prepareDir(out);
} catch (error) {
  process.stderr.write(`easybrandkit: ${error.message}\n`);
  process.exit(1);
}
const kit = {
  version: 1,
  url,
  name: "Acme",
  colors: [{ hex: "#112233", role: "primary" }, { hex: "#ffcc00", role: "button" }],
  logos: [],
  screenshots: [],
};
fs.writeFileSync(path.join(out, "brand.json"), JSON.stringify(kit, null, 2) + "\n");
fs.writeFileSync(path.join(out, "BRAND.md"), "# Acme\n");
process.stdout.write(`Saved the brand kit of ${url} in ${out}\n`);

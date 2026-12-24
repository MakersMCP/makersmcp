#!/usr/bin/env node
'use strict';
// Saves what a folder of the test's holds, as a kit that drew it, in the order a kit does: the pictures at its end.
const fs = require('node:fs');

const call = JSON.parse(fs.readFileSync(0, 'utf8'));
fs.cpSync(call.from, call.out, { recursive: true });
console.log(`Saved ${fs.readdirSync(call.from).length} files.`);
if (fs.existsSync(`${call.from}/FAIL`)) {
  console.error('It broke.');
  process.exitCode = 3;
} else if (call.command === 'check') process.exitCode = 1;

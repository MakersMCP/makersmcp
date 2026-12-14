// Loaded with --require, through NODE_OPTIONS, into each node of the voiceoverfit jobs the hidden folder test in
// tests/kits.test.mjs runs. In voiceoverfit's own process alone, once the run has made its hidden folder its own (opened it, held
// it by a descriptor and made its .work in it), it writes <gate>.ready, the gate being VOICEOVERFIT_SWAP_GATE, and goes on only once
// the test has written <gate>.go, after it put another folder in the hidden folder's place. So the swap comes after the run holds
// its folder and before any step of its work, whatever the machine's speed: a swap made as the folder was made, before the run
// opened it, had the run take the test's folder for its own and end well.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const gate = process.env.VOICEOVERFIT_SWAP_GATE;
if (gate && /voiceoverfit\.js$/.test(process.argv[1] ?? '')) {
  const make = fs.mkdirSync;
  let held = false;
  fs.mkdirSync = function mkdirSync(dir, ...rest) {
    const made = make.call(this, dir, ...rest);
    if (!held && path.basename(String(dir)) === '.work') {
      held = true;
      fs.writeFileSync(`${gate}.ready`, '');
      // A wait on the test's mark, not on a time: the job's own limit ends a test that never writes it.
      const pause = new Int32Array(new SharedArrayBuffer(4));
      while (!fs.existsSync(`${gate}.go`)) Atomics.wait(pause, 0, 0, 20);
    }
    return made;
  };
}

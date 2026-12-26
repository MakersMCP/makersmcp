// Loaded before easypresskit by NODE_OPTIONS in a test of its check: every host of a page is a public address there, and what the kit
// dials is the test's own server at PRESS_TEST_PORT, so the kit's rule of what it reads stands and nothing leaves this machine.
'use strict';
const path = require('node:path');
if ((process.argv[1] ?? '').endsWith('easypresskit.js') && require('node:worker_threads').isMainThread) {
  const { wire } = require(path.join(path.dirname(process.argv[1]), 'lib', 'dial'));
  require('node:dns').promises.lookup = async () => [{ address: '93.184.216.34', family: 4 }];
  wire.dial = () => require('node:net').connect({ host: '127.0.0.1', port: Number(process.env.PRESS_TEST_PORT) });
}

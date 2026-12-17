// A kit whose build never returns, for the judgement's time (tests/kits.test.mjs).
module.exports = { readObject: object => object, build: () => { for (;;) {} } };

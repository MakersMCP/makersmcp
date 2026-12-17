// A kit whose build ends its thread, for the judgement's end (tests/kits.test.mjs).
module.exports = { readObject: object => object, build: () => process.exit(3) };

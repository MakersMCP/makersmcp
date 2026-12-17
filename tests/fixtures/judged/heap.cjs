// A kit whose build runs its thread out of its heap, for the judgement's limits (tests/kits.test.mjs).
module.exports = {
  readObject: object => object,
  build: () => {
    const kept = [];
    for (;;) kept.push(new Array(1_000_000).fill(kept.length));
  },
};

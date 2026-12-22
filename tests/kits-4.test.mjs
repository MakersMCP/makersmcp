// Part 4 of the tests in tests/kits.mjs, which says how they are dealt.
import test from 'node:test';
import { dealt } from './kits.mjs?dealt';

for (const { part, its } of dealt) if (part === 4) test(...its);

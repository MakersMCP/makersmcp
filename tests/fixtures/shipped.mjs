// The folders of a kit's package that npm hands out, by the files its package.json names. A kit given by its checkout
// (MAKERSMCP_KIT_PATHS) has its tests beside them, and words that stand there alone are words no run of the kit says.
import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';

export function shippedFolders(dir) {
  const { files } = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
  const folders = (files ?? ['.']).map(name => path.join(dir, name)).filter(at => statSync(at, { throwIfNoEntry: false })?.isDirectory());
  assert.ok(folders.length, `${dir}: its package.json names no folder that is there`);
  return folders;
}

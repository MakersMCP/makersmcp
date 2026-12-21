/**
 * The programs makersmcp starts itself, each by its whole path: Windows's taskkill, which stops a job's process tree, and an
 * embedder's launcher (LocalBackendOptions.launcher). A bare name is looked up by the system where the program starts, the job's
 * folder, first on Windows and through an empty entry or . of PATH elsewhere, so a program of that name put there would run in
 * its place; the kits' own resolver finds each here instead (src/program.ts).
 */
import path from 'node:path';
import { findProgram, programPath } from './program.js';
import { shownPath } from './quoted.js';

type Env = Record<string, string | undefined>;

/** A setting as Windows reads it, its name in any letter case. */
function windowsSetting(env: Env, name: string): string | undefined {
  const key = Object.keys(env).find(each => each.toUpperCase() === name.toUpperCase());
  return key === undefined ? undefined : env[key];
}

/**
 * Windows's own taskkill by its whole path: in System32 of %SystemRoot%, or of %windir%, where that is a whole path with its
 * drive, else as the resolver finds it in PATH's absolute folders, else in C:\Windows\System32, where Windows keeps it.
 */
export function taskkillFile(env: Env = process.env, cwd: string = process.cwd()): string {
  const root = windowsSetting(env, 'SystemRoot') ?? windowsSetting(env, 'windir');
  if (root && /^[A-Za-z]:[\\/]/.test(root)) return path.win32.join(root, 'System32', 'taskkill.exe');
  return findProgram('taskkill', { env, platform: 'win32', cwd }) ?? 'C:\\Windows\\System32\\taskkill.exe';
}

/** The command that stops a process and every process it started, on Windows: taskkill, by its whole path, and its arguments. */
export function treeKillCommand(pid: number, env: Env = process.env): [string, string[]] {
  return [taskkillFile(env), ['/pid', String(pid), '/T', '/F']];
}

/**
 * A launcher's program, the first word of LocalBackendOptions.launcher, by its whole path, as the job starts it from `cwd` with
 * `env`: a whole path as path.resolve leaves it, a bare name as the resolver finds it in PATH's absolute folders, and else the
 * words that refuse it, for a path from no folder in particular or a name found in no absolute folder of PATH.
 */
export function launcherProgram(name: string, env: Env, cwd: string): { file: string } | { words: string } {
  const at = programPath(name, { env, cwd });
  if ('file' in at) return { file: at.file };
  if ('relative' in at) {
    return { words: `The launcher ${shownPath(name)} is a path from no folder in particular, which would be read from the folder the job starts in: give its whole path, or its name on PATH` };
  }
  return { words: `The launcher ${shownPath(name)} is in no absolute folder of PATH, the only folders makersmcp looks in for it: give its whole path` };
}

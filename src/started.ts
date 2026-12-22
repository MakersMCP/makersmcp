/**
 * The programs makersmcp starts itself, each by its whole path: Windows's taskkill, which stops a job's process tree, and an
 * embedder's launcher (LocalBackendOptions.launcher). A bare name is looked up by the system where the program starts, the job's
 * folder, first on Windows and through an empty entry or . of PATH elsewhere, so a program of that name put there would run in
 * its place; the kits' own resolver finds each here instead (src/program.ts).
 */
import { statSync } from 'node:fs';
import path from 'node:path';
import { findProgram, forgetPrograms, programPath } from './program.js';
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
 * `value`, a program's whole path, as it is written, where it has a .. in it and the system finds a file by it, off Windows; else
 * nothing, and the resolver's own reading holds (programPath). The system goes up with a .. from where a link on the way leads, and
 * path.resolve by the letters alone, so the two can name two files. makersmcp always handed such a setting on as it is written and
 * started a launcher by it, musicfit and easyfontkit read one as the system does and the other kits by its letters, so each gets it
 * to read its own way.
 */
export function asWritten(value: string): string | undefined {
  if (process.platform === 'win32' || !path.isAbsolute(value) || !value.split('/').includes('..')) return undefined;
  try {
    return statSync(value).isFile() ? value : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A launcher's program, the first word of LocalBackendOptions.launcher, by its whole path, as the job starts it from `cwd` with
 * `env`: a whole path as path.resolve leaves it, but for one with a .. in it that the system finds (asWritten), a bare name as the
 * resolver finds it in PATH's absolute folders, and else the words that refuse it, for a path from no folder in particular or a
 * name found in no absolute folder of PATH.
 */
export function launcherProgram(name: string, env: Env, cwd: string): { file: string } | { words: string } {
  // Looked for anew for each job, as the programs its kit runs are (kitEnvironment).
  forgetPrograms();
  const at = programPath(name, { env, cwd });
  if ('file' in at) return { file: asWritten(name) ?? at.file };
  if ('relative' in at) {
    return { words: `The launcher ${shownPath(name)} is a path from no folder in particular, which would be read from the folder the job starts in: give its whole path, or its name on PATH` };
  }
  return { words: `The launcher ${shownPath(name)} is in no absolute folder of PATH, the only folders makersmcp looks in for it: give its whole path` };
}

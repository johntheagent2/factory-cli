import { execFile, execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach } from 'vitest';

const script = resolve(import.meta.dirname, '../src/factory.ts');

const directories: string[] = [];

afterEach(() => {
  for (const dir of directories.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

export function tempDir(): string {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'factory-')));
  directories.push(dir);
  return dir;
}

const gitConfig = join(mkdtempSync(join(tmpdir(), 'factory-git-')), 'gitconfig');
writeFileSync(
  gitConfig,
  '[user]\nname = Test\nemail = test@example.com\n[init]\ndefaultBranch = unused\n[commit]\ngpgsign = false\n[core]\nautocrlf = false\n',
);
process.on('exit', () => rmSync(dirname(gitConfig), { recursive: true, force: true }));

/** The environment of every process of a test, so that the user's git config plays no part. */
const env = { ...process.env, GIT_CONFIG_GLOBAL: gitConfig, GIT_CONFIG_NOSYSTEM: '1' };

export function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

export function write(root: string, path: string, content: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content);
}

export function commit(cwd: string, message: string): void {
  git(cwd, 'add', '-A');
  git(cwd, 'commit', '-m', message);
}

export interface Repo {
  /** The bare repo that stands in for the remote. */
  remote: string;
  /** The user's own checkout of it. */
  checkout: string;
}

/** A remote with one commit on `branch`, and the user's checkout of it, in a folder of their own. */
export function repo(name: string, files: Record<string, string> = {}, branch = 'main'): Repo {
  const root = tempDir();
  const remote = join(root, `${name}.git`);
  const checkout = join(root, name);
  git(root, 'init', '--bare', `--initial-branch=${branch}`, remote);
  git(root, 'clone', remote, checkout);
  git(checkout, 'symbolic-ref', 'HEAD', `refs/heads/${branch}`);
  for (const [path, content] of Object.entries({ 'README.md': `${name}\n`, ...files })) write(checkout, path, content);
  commit(checkout, 'Initial commit');
  git(checkout, 'push', 'origin', branch);
  return { remote, checkout };
}

export interface Result {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** Runs the script as a user or an agent does, from this folder. */
export function factory(cwd: string, ...args: string[]): Promise<Result> {
  return new Promise((done) => {
    const child = execFile(process.execPath, [script, ...args], { cwd, env }, (_error, stdout, stderr) =>
      done({ code: child.exitCode, stdout, stderr }),
    );
  });
}

/** The same, for a command that the test ends itself. */
export function startFactory(cwd: string, ...args: string[]): ChildProcess {
  return spawn(process.execPath, [script, ...args], { cwd, env, stdio: 'ignore' });
}

/** Runs the script and fails the test, with what it said, if it does not succeed. */
export async function ok(cwd: string, ...args: string[]): Promise<string> {
  const { code, stdout, stderr } = await factory(cwd, ...args);
  if (code !== 0) throw new Error(`factory ${args.join(' ')} exited ${code}\n${stdout}\n${stderr}`);
  return stdout;
}

export const stateFile = (folder: string) => join(folder, 'factory-state.json');

export const stateOf = (folder: string) => JSON.parse(readFileSync(stateFile(folder), 'utf8'));

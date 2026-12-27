import { execFile, execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterAll, afterEach, beforeEach } from 'vitest';

const script = resolve(import.meta.dirname, '../src/factory.ts');

const directories: string[] = [];

const removeFrom = (start: number) => {
  for (const dir of directories.splice(start)) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
};

// What a test makes goes when it ends. What the set-up of a whole file makes is kept until the file ends.
let shared = 0;
beforeEach(() => {
  shared = directories.length;
});
afterEach(() => removeFrom(shared));
afterAll(() => removeFrom(0));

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

/**
 * The environment of every process of a test, so that the user's git config plays no part and the user's Herdr is never
 * reached: `FACTORY_HERDR` names a file that is not there, unless a test puts the stand-in in its place.
 */
const env: NodeJS.ProcessEnv = {
  ...process.env,
  GIT_CONFIG_GLOBAL: gitConfig,
  GIT_CONFIG_NOSYSTEM: '1',
  FACTORY_HERDR: join(dirname(gitConfig), 'no-herdr.mjs'),
};
delete env.HC_TERMINAL_ID;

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

/** Runs the script as a user or an agent does, from this folder, with these variables in its environment too. */
export function factoryWith(extra: NodeJS.ProcessEnv, cwd: string, ...args: string[]): Promise<Result> {
  return new Promise((done) => {
    const options = { cwd, env: { ...env, ...extra } };
    const child = execFile(process.execPath, [script, ...args], options, (_error, stdout, stderr) =>
      done({ code: child.exitCode, stdout, stderr }),
    );
  });
}

export const factory = (cwd: string, ...args: string[]) => factoryWith({}, cwd, ...args);

export interface Terminal {
  address: string;
  state: 'live' | 'finished';
  status?: { state: string; msg?: string };
  labels: Record<string, string>;
  /** The program it runs. */
  argv: string[];
  cwd: string;
}

export interface Tab {
  id: string;
  name: string;
  terminals: string[];
}

export type Answer = { code?: number; output?: string; stall?: number };

export interface Herdr {
  /** What to run the script with, so that it reaches the stand-in as if from this terminal. */
  env: NodeJS.ProcessEnv;
  /** Every call so far, as the program and its arguments. */
  calls: () => string[][];
  /** Answers calls that start so in this way from now on; undefined takes it back. */
  answer: (start: string, answer: Answer | undefined) => void;
  /** The terminals that were started, the one of the user not among them. */
  terminals: () => Terminal[];
  /** The tabs of the window, the one of the user's terminal included. */
  tabs: () => Tab[];
  /** Changes what Herdr says of a terminal that was started. */
  set: (terminal: string, change: Partial<Terminal>) => void;
  /** Puts a terminal that nobody started through the stand-in into a tab, as the user may. */
  join: (tab: string, terminal: string) => void;
}

interface Window {
  last: number;
  spaces: { id: string; tabs: Tab[] }[];
  terminals: Record<string, Terminal>;
}

/**
 * A stand-in for Herdr's programs, which keeps the terminals and tabs that are opened, and answers as told by the start
 * of a command line.
 */
export function herdr(answers: Record<string, Answer> = {}, terminal = 't1'): Herdr {
  const folder = tempDir();
  const file = join(folder, 'herdr.mjs');
  copyFileSync(join(import.meta.dirname, 'herdr-stand-in.mjs'), file);
  const answersFile = join(folder, 'answers.json');
  writeFileSync(answersFile, JSON.stringify(answers));
  const windowFile = join(folder, 'window.json');
  const own = { id: 'tb-user', name: '1', terminals: [terminal || 't1'] };
  writeFileSync(windowFile, JSON.stringify({ last: 100, spaces: [{ id: 'sp-1', tabs: [own] }], terminals: {} }));
  const log = join(folder, 'calls.jsonl');
  const window = () => JSON.parse(readFileSync(windowFile, 'utf8')) as Window;
  const change = (alter: (now: Window) => void) => {
    const now = window();
    alter(now);
    writeFileSync(windowFile, JSON.stringify(now));
  };
  return {
    env: { FACTORY_HERDR: file, HC_TERMINAL_ID: terminal },
    calls: () =>
      existsSync(log)
        ? readFileSync(log, 'utf8')
            .trim()
            .split('\n')
            .map((line) => JSON.parse(line) as string[])
        : [],
    answer: (start, answer) => writeFileSync(answersFile, JSON.stringify(Object.assign(answers, { [start]: answer }))),
    terminals: () => Object.values(window().terminals),
    tabs: () => window().spaces.flatMap((space) => space.tabs),
    set: (terminal, altered) => change((now) => Object.assign(now.terminals[terminal], altered)),
    join: (tab, terminal) =>
      change((now) => now.spaces.flatMap((space) => space.tabs).find((each) => each.id === tab)!.terminals.push(terminal)),
  };
}

/** The same, for a command that reads this on its input, as a hook does. */
export function factoryFed(input: string, cwd: string, ...args: string[]): Promise<Result> {
  return new Promise((done) => {
    const child = execFile(process.execPath, [script, ...args], { cwd, env }, (_error, stdout, stderr) =>
      done({ code: child.exitCode, stdout, stderr }),
    );
    child.stdin!.end(input);
  });
}

/** The same, for a command that the test ends itself. */
export function startFactory(cwd: string, ...args: string[]): ChildProcess {
  return startFactoryWith({}, cwd, ...args);
}

export function startFactoryWith(extra: NodeJS.ProcessEnv, cwd: string, ...args: string[]): ChildProcess {
  return spawn(process.execPath, [script, ...args], { cwd, env: { ...env, ...extra }, stdio: 'ignore' });
}

/** Runs the script and fails the test, with what it said, if it does not succeed. */
export async function ok(cwd: string, ...args: string[]): Promise<string> {
  const { code, stdout, stderr } = await factory(cwd, ...args);
  if (code !== 0) throw new Error(`factory ${args.join(' ')} exited ${code}\n${stdout}\n${stderr}`);
  return stdout;
}

export const stateFile = (folder: string) => join(folder, 'factory-state.json');

export const stateOf = (folder: string) => JSON.parse(readFileSync(stateFile(folder), 'utf8'));

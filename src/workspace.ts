import { execFileSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { Refusal } from './refusal.ts';

/** Git is never to stop and ask, as nobody would see the question. */
const env = { ...process.env, LANGUAGE: 'en', GIT_TERMINAL_PROMPT: '0' };

export function git(cwd: string, ...args: string[]): string {
  try {
    return execFileSync('git', ['-C', cwd, ...args], {
      env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    }).trim();
  } catch (error) {
    const { stderr, message } = error as Error & { stderr?: string };
    throw new Error(`git ${args[0]} failed: ${(stderr || message).trim()}`);
  }
}

const lineOrNull = (cwd: string, ...args: string[]): string | null => {
  try {
    return git(cwd, ...args);
  } catch {
    return null;
  }
};

/** A repo to clone: where from, and the folder name its clone gets. */
export interface Source {
  name: string;
  url: string;
  /** The user's own checkout, when they named the repo by one. */
  checkout?: string;
}

/** The last part of a path or URL, without ".git". */
const nameOf = (url: string) =>
  basename(url.replace(/[\\/]+$/, '').replace(/[\\/]\.git$/, '')).replace(/^.*:/, '').replace(/\.git$/, '');

/** A URL or `host:path`, but not a Windows drive. */
const isUrl = (text: string) => /^[a-z][a-z0-9+.-]+:\/\//i.test(text) || /^[^\\/]{2,}:/.test(text);

/**
 * What to clone for a repo the user named: the remote of their checkout, or else what they named itself. Their checkout
 * is only read.
 */
export function sourceOf(given: string, from: string): Source {
  if (given.startsWith('-')) throw new Refusal(`"${given}" is not a path or a URL.`);
  const path = resolve(from, given);
  if (!existsSync(path) || !statSync(path).isDirectory()) return { name: nameOf(given), url: given };

  const bare = lineOrNull(path, 'rev-parse', '--is-bare-repository');
  if (bare === null) throw new Refusal(`${path} is not a git repo. Give the path of a checkout, or a URL.`);
  // A bare repo is a remote itself.
  if (bare === 'true') return { name: nameOf(path), url: path };

  const top = resolve(git(path, 'rev-parse', '--show-toplevel'));
  const remotes = git(top, 'remote').split('\n').filter(Boolean);
  const remote = remotes.includes('origin') ? 'origin' : remotes.length === 1 ? remotes[0] : null;
  if (!remote) {
    throw new Refusal(
      remotes.length === 0
        ? `${top} has no remote, so nothing could be pushed. Add one and push to it: git remote add origin <url>, then git push -u origin <branch>.`
        : `${top} has several remotes and none is "origin". Give the URL of the one to use.`,
    );
  }
  const url = git(top, 'remote', 'get-url', remote);
  return { name: basename(top), url: isUrl(url) ? url : resolve(top, url), checkout: top };
}

/** Clones the repo and returns the branch its remote names as the default, which is checked out. */
export function clone(folder: string, { name, url }: Source): string {
  git(folder, 'clone', '--origin', 'origin', '--', url, name);
  const head = lineOrNull(resolve(folder, name), 'symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD');
  if (!head || lineOrNull(resolve(folder, name), 'rev-parse', '--verify', '--quiet', head) === null) {
    throw new Refusal(`${url} has no default branch with a commit. Push a first commit, or set the default branch there.`);
  }
  return head.replace('refs/remotes/origin/', '');
}

export function initRepo(folder: string): void {
  git(folder, 'init');
}

export function commitAll(folder: string, message: string): void {
  git(folder, 'add', '--all');
  git(folder, 'commit', '-m', message);
}

export const checkedOutBranch = (clonePath: string) => lineOrNull(clonePath, 'symbolic-ref', '--quiet', '--short', 'HEAD');

export const headCommit = (clonePath: string) => git(clonePath, 'rev-parse', 'HEAD');

export const integrationBranchOf = (feature: string) => `factory/${feature}/integration`;

const hasBranch = (clonePath: string, branch: string) =>
  lineOrNull(clonePath, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`) !== null;

/** Creates the branch from the main branch of the remote, without checking it out, unless it is there. */
export function ensureBranch(clonePath: string, branch: string, main: string): void {
  if (!hasBranch(clonePath, branch)) git(clonePath, 'branch', '--no-track', branch, `refs/remotes/origin/${main}`);
}

/** Removes the branch if there is one. Git refuses when it has work that the main branch lacks. */
export function removeBranch(clonePath: string, branch: string): void {
  if (hasBranch(clonePath, branch)) git(clonePath, 'branch', '-d', branch);
}

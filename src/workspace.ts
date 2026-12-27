import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, rmSync, statSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { Refusal } from './refusal.ts';

/** Git is never to stop and ask, as nobody would see the question. */
const env = { ...process.env, LANGUAGE: 'en', GIT_TERMINAL_PROMPT: '0' };

function output(cwd: string, args: string[]): Buffer {
  try {
    return execFileSync('git', ['-C', cwd, ...args], {
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      maxBuffer: 100 * 1024 * 1024,
    });
  } catch (error) {
    const { stderr, message } = error as Error & { stderr?: Buffer };
    const command = args.find((arg) => !arg.startsWith('-'));
    throw new Error(`git ${command} failed: ${(stderr?.toString() || message).trim()}`);
  }
}

export const git = (cwd: string, ...args: string[]): string => output(cwd, args).toString('utf8').trim();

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

const isAncestor = (clonePath: string, commit: string, of: string) =>
  lineOrNull(clonePath, 'merge-base', '--is-ancestor', commit, of) !== null;

/** Removes the branch if there is one. Git refuses when it has work that the main branch lacks. */
export function removeBranch(clonePath: string, branch: string, main: string): void {
  if (!hasBranch(clonePath, branch)) return;
  // The clone's own main branch can be behind the remote's, which the branch was made from.
  const flag = isAncestor(clonePath, branch, `refs/remotes/origin/${main}`) ? '-D' : '-d';
  git(clonePath, 'branch', flag, branch);
}

export function fetchMain(clonePath: string, main: string, then = 'run "prove" again'): void {
  try {
    git(clonePath, 'fetch', 'origin', `+refs/heads/${main}:refs/remotes/origin/${main}`);
  } catch (error) {
    throw new Refusal(
      `could not fetch ${main} from its remote. Check the remote and the connection, then ${then}.\n${(error as Error).message}`,
    );
  }
}

/**
 * Fast-forwards the checked out main branch to the remote's as last fetched, and moves `branch` with it if there is one.
 * Refuses, with both as they were, when either has commits that the remote's lacks.
 */
export function fastForward(clonePath: string, main: string, branch: string): void {
  const target = `refs/remotes/origin/${main}`;
  const moving = hasBranch(clonePath, branch);
  for (const each of moving ? [main, branch] : [main]) {
    if (isAncestor(clonePath, `refs/heads/${each}`, target)) continue;
    const back = each === main ? `reset --keep origin/${main}` : `branch -f ${branch} origin/${main}`;
    throw new Refusal(
      `${each} has commits of its own, which its remote's ${main} lacks. Keep them on another branch if you need them, run: git -C "${clonePath}" ${back}, then run "prove" again.`,
    );
  }
  try {
    git(clonePath, 'merge', '--ff-only', target);
  } catch (error) {
    throw new Refusal(
      `${main} could not be fast-forwarded. Undo the changes in ${clonePath}, then run "prove" again.\n${(error as Error).message}`,
    );
  }
  if (moving) git(clonePath, 'branch', '-f', branch, target);
}

/** Git reading paths as they are written, with no patterns. */
const literal = (folder: string, ...args: string[]) => git(folder, '--literal-pathspecs', ...args);

const paths = (folder: string, ...args: string[]) => literal(folder, ...args).split('\0').filter(Boolean);

export const filesAt = (folder: string, commit: string, roots: string[]) =>
  paths(folder, 'ls-tree', '-r', '-z', '--name-only', commit, '--', ...roots);

export const fileAt = (folder: string, commit: string, path: string): Buffer =>
  output(folder, ['cat-file', 'blob', `${commit}:${path}`]);

/** How the file differs from the commit, without the line endings that git changes. */
export const changesFrom = (folder: string, commit: string, path: string) =>
  literal(folder, 'diff', '--no-color', '--no-ext-diff', '--ignore-cr-at-eol', commit, '--', path);

/**
 * Commits the files under the roots that `belongs` takes, as they are on disk, those that are gone included, and nothing
 * else: what else is changed or staged stays so. Returns the last commit that changed them, which is an earlier one when
 * they are committed already.
 */
export function commitOnly(
  folder: string,
  roots: string[],
  belongs: (path: string) => boolean,
  onDisk: string[],
  message: string,
): string {
  const staged = paths(folder, 'ls-files', '-z', '--', ...roots).filter(belongs);
  const all = [...new Set([...onDisk, ...staged, ...filesAt(folder, 'HEAD', roots).filter(belongs)])];
  // Given no files, git takes all there are.
  if (all.length === 0) return '';
  // A file that is neither on disk nor in the index is removed from it already, and "add" knows nothing of it.
  const present = [...new Set([...onDisk, ...staged])];
  if (present.length > 0) literal(folder, 'add', '--all', '--force', '--', ...present);
  const changed = paths(folder, 'diff', '--cached', '--name-only', '--no-renames', '-z', 'HEAD', '--', ...all);
  if (changed.length > 0) literal(folder, 'commit', '-m', message, '--only', '--', ...changed);
  return literal(folder, 'log', '-1', '--format=%H', '--', ...all);
}

export const ticketBranchOf = (feature: string, ticket: string) => `factory/${feature}/${ticket}`;

/** How the file under `workTree` differs from the commit of the folder's repo, without the line endings git changes. */
export const changesIn = (folder: string, workTree: string, commit: string, path: string) =>
  literal(folder, `--work-tree=${workTree}`, 'diff', '--no-color', '--no-ext-diff', '--ignore-cr-at-eol', commit, '--', path);

/**
 * Commits all that the worktree and the branch hold, uncommitted and untracked files included, to the first free branch
 * `<branch>-earlier-<n>`, and returns its name, or null when there is neither. The branch and the worktree's files are
 * left as they are.
 */
export function keepEarlier(clonePath: string, worktree: string, branch: string): string | null {
  let number = 1;
  while (hasBranch(clonePath, `${branch}-earlier-${number}`)) number++;
  const earlier = `${branch}-earlier-${number}`;
  const tip = hasBranch(clonePath, branch) ? commitOf(clonePath, `refs/heads/${branch}`) : null;
  if (!existsSync(resolve(worktree, '.git'))) {
    if (!tip) return null;
    git(clonePath, 'branch', '--no-track', earlier, tip);
    return earlier;
  }
  // Also files in conflict, with their markers.
  git(worktree, 'add', '--all');
  const tree = git(worktree, 'write-tree');
  const head = headCommit(worktree);
  const parents = [head];
  if (tip && tip !== head && !isAncestor(clonePath, tip, head)) parents.push(tip);
  if (merging(worktree)) parents.push(commitOf(worktree, 'MERGE_HEAD'));
  const message = `Work of ${branch} before it was started over`;
  const kept = git(worktree, 'commit-tree', tree, ...parents.flatMap((parent) => ['-p', parent]), '-m', message);
  git(clonePath, 'branch', '--no-track', earlier, kept);
  return earlier;
}

/** Removes the worktree with all that is in it, and its branch. */
export function dropWorktree(clonePath: string, worktree: string, branch: string): void {
  // A session that was just closed can hold the folder a moment longer.
  rmSync(worktree, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
  git(clonePath, 'worktree', 'prune');
  if (hasBranch(clonePath, branch)) git(clonePath, 'branch', '-D', branch);
}

/** A worktree of the clone on a new branch from `from`, or the one that is there already. */
export function addWorktree(clonePath: string, folder: string, branch: string, from: string): void {
  if (existsSync(resolve(folder, '.git'))) return;
  git(clonePath, 'worktree', 'prune');
  if (hasBranch(clonePath, branch)) git(clonePath, 'worktree', 'add', folder, branch);
  else git(clonePath, 'worktree', 'add', '--no-track', '-b', branch, folder, from);
}

/** A worktree of the clone with no branch, at the commit. The one that is there already is moved to it. */
export function addDetachedWorktree(clonePath: string, folder: string, commit: string): void {
  if (existsSync(resolve(folder, '.git'))) return void git(folder, 'checkout', '--force', '--detach', commit);
  git(clonePath, 'worktree', 'prune');
  git(clonePath, 'worktree', 'add', '--detach', folder, commit);
}

export const mergeBaseOf = (clonePath: string, one: string, other: string) => git(clonePath, 'merge-base', one, other);

/** The diff between two commits, the same whatever the user's git config says of how a diff is written. */
export const diffBetween = (clonePath: string, from: string, to: string): Buffer =>
  output(clonePath, [
    ...['diff', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', '--full-index', '--unified=3'],
    ...['--diff-algorithm=myers', '--src-prefix=a/', '--dst-prefix=b/', from, to],
  ]);

/**
 * Names the content of a diff, so that two are told apart by what they change: without the line numbers and object ids,
 * which change as the branch it is against moves. Of a binary file the ids are all there is to tell one content from
 * another, so they stay. Carried over from the factory.
 */
export function diffIdOf(diff: string): string {
  const normalized = diff
    .split(/^(?=diff --git )/m)
    .filter(Boolean)
    .map((section) => {
      const binary = /^(Binary files |GIT binary patch)/m.test(section);
      return section
        .split('\n')
        .filter((line) => binary || !line.startsWith('index '))
        .map((line) => (line.startsWith('@@ ') ? '@@' : line))
        .join('\n');
    });
  return createHash('sha256').update(normalized.join(''), 'latin1').digest('hex');
}

/** The diff id of what `commit` holds beyond `base`, read byte for byte. */
export const diffIdBetween = (clonePath: string, base: string, commit: string) =>
  diffIdOf(diffBetween(clonePath, base, commit).toString('latin1'));

export const commitOf = (clonePath: string, ref: string) => git(clonePath, 'rev-parse', '--verify', `${ref}^{commit}`);

/**
 * The commit a ref is at, without starting git where the files of the clone say so: the ref's own file, or else its line
 * in "packed-refs". Git is asked when neither does, as with a repo that keeps its refs otherwise.
 */
export function tipFromFiles(clonePath: string, ref: string): string {
  const read = (path: string) => {
    try {
      return readFileSync(join(clonePath, '.git', path), 'utf8');
    } catch {
      return '';
    }
  };
  const packed = () => read('packed-refs').split('\n').find((line) => line.trimEnd().endsWith(` ${ref}`))?.split(' ')[0];
  const commit = read(ref).trim() || packed() || '';
  return /^[0-9a-f]{40,64}$/.test(commit) ? commit : commitOf(clonePath, ref);
}

/** What the worktree holds that is not committed, untracked files included, a line for each file. */
export const uncommitted = (worktree: string) => git(worktree, 'status', '--porcelain', '--untracked-files=all');

/** How many commits the branch checked out there has that `from` lacks, those of merges from it not counted. */
export const commitsBeyond = (worktree: string, from: string) =>
  Number(git(worktree, 'rev-list', '--count', '--no-merges', `${from}..HEAD`));

/** The commits that `to` has and `from` lacks, the oldest first, each as its short name and subject. */
export const commitsBetween = (worktree: string, from: string, to: string) =>
  git(worktree, 'log', '--reverse', '--format=%h %s', `${from}..${to}`).split('\n').filter(Boolean);

/**
 * Whether what was committed on top of `commit` is merges and what `integration` holds only, so that going back to
 * before `commit` loses no other work.
 */
export const nothingOnTopOf = (worktree: string, commit: string, integration: string) =>
  isAncestor(worktree, commit, 'HEAD') &&
  git(worktree, 'rev-list', '--count', '--no-merges', 'HEAD', `^${commit}`, `^${integration}`) === '0';

/**
 * Where the diff of a Ticket's `commit` begins: at `takenIn`, a commit of the main branch that the Ticket was told to
 * merge, once it holds it, and else at `base`.
 */
export const diffStart = (clonePath: string, takenIn: string | undefined, base: string, commit: string) =>
  takenIn && isAncestor(clonePath, takenIn, commit) ? takenIn : base;

/** The oldest merge commit on what is checked out that took the commit in as a parent, if there is one. */
export const mergeThatTook = (worktree: string, commit: string) =>
  git(worktree, 'rev-list', '--merges', '--parents', 'HEAD', `^${commit}`)
    .split('\n')
    .map((line) => line.split(' '))
    .findLast(([, , ...taken]) => taken.includes(commit))?.[0];

/** Whether what is checked out holds the commit. */
export const holds = (worktree: string, commit: string) => isAncestor(worktree, commit, 'HEAD');

/**
 * Puts the worktree back on its branch at the commit, with no changes and no untracked files but those that are ignored.
 * Only for a worktree that no session is at work in, as the locks that a git killed with one leaves behind are removed.
 */
export function restore(worktree: string, branch: string, commit: string): void {
  const gitDir = git(worktree, 'rev-parse', '--absolute-git-dir');
  const common = resolve(worktree, git(worktree, 'rev-parse', '--git-common-dir'));
  const locks = [join(gitDir, 'index.lock'), join(gitDir, 'HEAD.lock'), join(common, 'refs/heads', `${branch}.lock`)];
  for (const lock of locks) rmSync(lock, { force: true });
  lineOrNull(worktree, 'rebase', '--quit');
  git(worktree, 'checkout', '--force', branch);
  git(worktree, 'reset', '--hard', commit);
  git(worktree, 'clean', '-ffd');
}

const merging = (worktree: string) => lineOrNull(worktree, 'rev-parse', '--verify', '--quiet', 'MERGE_HEAD') !== null;

/** Ends a merge that was left unfinished, as by a command that was ended. */
export function abortMerge(worktree: string): void {
  if (merging(worktree)) git(worktree, 'merge', '--abort');
}

/** Merges the commit into what is checked out. On a conflict nothing changes, and the files in conflict are returned. */
export function mergeInto(worktree: string, commit: string, message: string): string[] {
  try {
    git(worktree, 'merge', '--no-edit', '-m', message, commit);
    return [];
  } catch (error) {
    if (!merging(worktree)) throw error;
    const conflicts = paths(worktree, 'diff', '--name-only', '--diff-filter=U', '-z');
    abortMerge(worktree);
    return conflicts;
  }
}

export const contains = (clonePath: string, branch: string, commit: string) => isAncestor(clonePath, commit, `refs/heads/${branch}`);

/**
 * Puts a merge commit on the branch, without checking it out, whose content is that of `commit`, which has `onto` merged
 * into it. False, with nothing changed, when the branch is no longer at `onto`.
 */
export function mergeCommit(clonePath: string, branch: string, onto: string, commit: string, message: string): boolean {
  const merged = git(clonePath, 'commit-tree', `${commit}^{tree}`, '-p', onto, '-p', commit, '-m', message);
  try {
    git(clonePath, 'update-ref', `refs/heads/${branch}`, merged, onto);
    return true;
  } catch (error) {
    if (commitOf(clonePath, `refs/heads/${branch}`) !== onto) return false;
    throw error;
  }
}

/** Removes the untracked files that are not ignored. */
export const clean = (worktree: string) => void git(worktree, 'clean', '-ffd');

/** Puts the branch on `to`, without checking it out. False, with nothing changed, when it is no longer at `from`. */
export function moveBranch(clonePath: string, branch: string, from: string, to: string): boolean {
  try {
    git(clonePath, 'update-ref', `refs/heads/${branch}`, to, from);
    return true;
  } catch (error) {
    if (commitOf(clonePath, `refs/heads/${branch}`) !== from) return false;
    throw error;
  }
}

/** Whether a branch can have this name, as it is written: git also takes such as "@{-1}" for the name of another. */
export const isBranchName = (clonePath: string, name: string) => lineOrNull(clonePath, 'check-ref-format', '--branch', name) === name;

/** The branches of the remote as it is now, each with its commit. */
export const remoteHeads = (clonePath: string): Map<string, string> =>
  new Map(
    git(clonePath, 'ls-remote', '--heads', 'origin')
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [commit, ref] = line.split('\t');
        return [ref!.replace('refs/heads/', ''), commit!];
      }),
  );

/** Pushes the commit to the branch and nothing else. Not forced, and the user's hooks run. */
export const push = (clonePath: string, commit: string, branch: string) =>
  void git(clonePath, 'push', '--no-follow-tags', '--recurse-submodules=no', 'origin', `${commit}:refs/heads/${branch}`);

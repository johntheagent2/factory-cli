/**
 * Brings the copied skills up to date from their originals: npm run update-skills -- [--check] [<skill>...]
 *
 * What is fetched is data. It is read out of bare repos and never checked out or run, and the only paths of it that are
 * written are those `unsafe` lets through. The working tree changes only after a yes.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix, relative } from 'node:path';
import { createInterface } from 'node:readline';

interface Source {
  skill: string;
  repo?: string;
  path?: string;
  also?: string[];
  commit?: string;
  version?: string;
  adapted?: boolean;
  origin?: string;
  /** Too large to be kept twice: only the files that the patch touches are kept as originals. */
  originals?: 'changed files';
  /** Names all files of such an original. */
  digest?: string;
}

type Copied = Source & Required<Pick<Source, 'repo' | 'path' | 'commit' | 'version'>>;

interface Entry {
  mode: string;
  sha: string;
}

/** The files of a commit, by their path in the repo. */
type Tree = Map<string, Entry>;

/** An original fetched into a bare repo, and the two commits of it that are compared. */
interface Original {
  source: Copied;
  bare: string;
  tip: string;
  /** The skill's files at the tip, by their path in the skill's folder. */
  files: Map<string, Entry>;
}

const USAGE = 'Usage: npm run update-skills -- [--check] [<skill>...]';

class Refusal extends Error {}

// Git is never to stop and ask, as nobody would see the question.
const env = { ...process.env, LANGUAGE: 'en', GIT_TERMINAL_PROMPT: '0' };

function run(cwd: string, args: string[], extra: NodeJS.ProcessEnv = {}): Buffer {
  try {
    return execFileSync('git', args, {
      cwd,
      env: { ...env, ...extra },
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 256 * 1024 * 1024,
      windowsHide: true,
    });
  } catch (error) {
    const { stderr, message } = error as Error & { stderr?: Buffer };
    throw new Error(`git ${args.find((arg) => !arg.startsWith('-') && !arg.includes('='))} failed: ${String(stderr || message).trim()}`);
  }
}

const git = (cwd: string, ...args: string[]) => run(cwd, args).toString('utf8').trim();

/** Prints, without the control characters with which fetched text could steer the terminal. */
function say(text = ''): void {
  process.stdout.write(`${text.replaceAll('\r\n', '\n').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '?')}\n`);
}

/** A difference in a bare repo, with nothing of the user's or the original's set up to run on it. */
const diffOf = (bare: string, from: string, to: string, paths: string[]) =>
  git(bare, '--literal-pathspecs', 'diff', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', from, to, '--', ...paths);

function treeOf(bare: string, commit: string): Tree {
  const entries = run(bare, ['ls-tree', '-r', '-z', '--full-tree', commit]).toString('utf8').split('\0').filter(Boolean);
  return new Map(
    entries.map((entry) => {
      const tab = entry.indexOf('\t');
      const [mode, , sha] = entry.slice(0, tab).split(' ');
      return [entry.slice(tab + 1), { mode: mode!, sha: sha! }];
    }),
  );
}

const blob = (bare: string, sha: string) => run(bare, ['cat-file', 'blob', sha]);

const pathsOf = (source: Copied) => [source.path, ...(source.also ?? [])];

/** The files of one path of an original, by their path in the skill's folder. */
function filesAt(tree: Tree, path: string): [string, string, Entry][] {
  const own = tree.get(path);
  if (own) return [[posix.basename(path), path, own]];
  return [...tree]
    .filter(([file]) => file.startsWith(`${path}/`))
    .map(([file, entry]) => [file.slice(path.length + 1), file, entry]);
}

const LICENCE = /^(licen[cs]e|copying)([-._].*)?$/i;

/** The licence files that cover these folders: for each, those of the nearest folder that has any. */
function licencesOf(tree: Tree, folders: string[]): Map<string, string> {
  const found = new Map<string, string>();
  for (const start of folders) {
    for (let folder = start; ; folder = posix.dirname(folder)) {
      const here = [...tree].filter(([file]) => posix.dirname(file) === folder && LICENCE.test(posix.basename(file)));
      for (const [file, { sha }] of here) found.set(file, sha);
      if (here.length > 0 || folder === '.') break;
    }
  }
  return found;
}

const sameEntries = (a: Map<string, unknown>, b: Map<string, unknown>) =>
  a.size === b.size && [...a].every(([key, value]) => JSON.stringify(b.get(key)) === JSON.stringify(value));

/** A name that would leave its folder, or that Windows or git reads as another. */
const unsafe = (segment: string) =>
  /^\.{0,2}$|[\\:*?"<>|\x00-\x1f]|[. ]$|^\.git$|^git~\d+$|^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(segment);

/** Why these files cannot be taken, or nothing. */
function refusedFiles(files: [string, string, Entry][]): string | undefined {
  const names = new Set<string>();
  for (const [name, path, { mode }] of files) {
    if (mode !== '100644' && mode !== '100755') return `${path} is not a plain file`;
    if (name.split('/').some(unsafe)) return `${path} has a name that cannot be written`;
    if (names.has(name.toLowerCase())) return `${path} has the same name as another of its files`;
    names.add(name.toLowerCase());
  }
  for (const name of names) {
    for (let folder = posix.dirname(name); folder !== '.'; folder = posix.dirname(folder)) {
      if (names.has(folder)) return `${folder} is both a file and a folder`;
    }
  }
}

/** Fetches each repo once, and in it the recorded commits. */
function fetcher(tmp: string) {
  const repos = new Map<string, { bare: string; tip: string }>();
  return ({ repo, commit }: Copied) => {
    let found = repos.get(repo);
    if (!found) {
      const bare = join(tmp, 'repos', String(repos.size));
      try {
        // Only the commits that are compared, and none of their history, which can be far larger than the files.
        run(tmp, ['init', '--bare', '--quiet', bare]);
        run(bare, ['remote', 'add', 'origin', `https://github.com/${repo}.git`]);
        run(bare, ['fetch', '--quiet', '--no-tags', '--depth=1', 'origin', 'HEAD']);
        found = { bare, tip: git(bare, 'rev-parse', '--verify', 'FETCH_HEAD^{commit}') };
      } catch (error) {
        throw new Refusal(`could not fetch ${repo}. Check the connection, then run this again.\n${(error as Error).message}`);
      }
      repos.set(repo, found);
    }
    try {
      run(found.bare, ['cat-file', '-e', `${commit}^{commit}`]);
    } catch {
      // The recorded commit is fetched by its id, which also works when the history was rewritten.
      try {
        run(found.bare, ['fetch', '--quiet', '--no-tags', '--depth=1', 'origin', commit]);
      } catch (error) {
        throw new Refusal(`could not fetch the recorded commit ${commit} from ${repo}.\n${(error as Error).message}`);
      }
    }
    return found;
  };
}

/** Says what became of one original, and returns it when its skill is to be updated. */
function compare(source: Copied, { bare, tip }: { bare: string; tip: string }): Original | undefined {
  const { skill, commit, adapted } = source;
  const old = treeOf(bare, commit);
  const now = treeOf(bare, tip);
  const paths = pathsOf(source);
  const before = paths.flatMap((path) => filesAt(old, path));
  const after = paths.flatMap((path) => filesAt(now, path));
  const byName = (files: [string, string, Entry][]) => new Map(files.map(([name, , entry]) => [name, entry]));

  const gone = paths.filter((path) => {
    const main = `${path}/SKILL.md`;
    return filesAt(now, path).length === 0 || (old.has(main) && !now.has(main));
  });
  const folders = paths.map((path) => (old.has(path) ? posix.dirname(path) : path));
  const licence = licencesOf(old, folders);
  const newLicence = licencesOf(now, folders);
  const changed = !sameEntries(byName(before), byName(after));
  const problems: string[] = [];

  if (gone.length > 0) {
    const moves = git(bare, '-c', 'core.quotePath=false', 'diff', '--name-status', '--diff-filter=R', '-M', commit, tip)
      .split('\n')
      .map((line) => line.split('\t'))
      .filter(([, from]) => from && gone.some((path) => from === path || from.startsWith(`${path}/`)))
      .map(([, from, to]) => `  ${from} is now ${to}`);
    problems.push([`the original was moved or deleted: ${gone.join(', ')}`, ...moves].join('\n'));
  }
  if (licence.size === 0 || newLicence.size === 0) {
    const when = licence.size === 0 ? 'at the recorded commit' : 'any more';
    problems.push(`no licence file is found in ${source.repo} ${when}, so it cannot be told under what it is`);
  } else if (!sameEntries(licence, newLicence)) {
    const files = [...new Set([...licence.keys(), ...newLicence.keys()])];
    problems.push(`the licence changed:\n${diffOf(bare, commit, tip, files)}`);
  }
  const refused = refusedFiles(after);
  if (refused) problems.push(`the original cannot be taken: ${refused}`);

  if (!changed && problems.length === 0) {
    say(`${skill}: unchanged`);
    return;
  }
  say();
  if (changed) {
    say(`${skill}: the original changed, ${source.repo} ${commit.slice(0, 7)}..${tip.slice(0, 7)}`);
    say(diffOf(bare, commit, tip, paths));
  }
  for (const problem of problems) say(`${skill}: ${problem}`);
  if (problems.length > 0) say(`${skill}: left as it was`);
  else if (adapted) say(`${skill}: it is adapted by hand, so it is only reported. docs/detailed-design.md says how to record it.`);
  else return { source, bare, tip, files: byName(after) };
}

/** The version the original now states, read where the recorded one was, if that can be found. */
function versionOf({ source, bare, tip }: Original): string | undefined {
  const at = (commit: string, path: string): unknown => {
    try {
      return JSON.parse(run(bare, ['cat-file', 'blob', `${commit}:${path}`]).toString('utf8')).version;
    } catch {
      return undefined;
    }
  };
  // The skill's own manifest, if it has one, before those of the repo.
  const manifest = [`${source.path}/package.json`, '.claude-plugin/plugin.json', 'plugin.json', 'package.json'].find(
    (path) => at(source.commit, path) === source.version,
  );
  const version = manifest && at(tip, manifest);
  return typeof version === 'string' && /^\d+\.\d+\.\d+$/.test(version) ? version : undefined;
}

/** `sources.json` with the new commit, version and digest of one skill, and the rest as it was written. */
function record(json: string, skill: string, commit: string, version: string, digest?: string): string {
  const start = json.search(new RegExp(`"skill"\\s*:\\s*"${skill}"`));
  const next = json.indexOf('"skill"', start + '"skill"'.length);
  const end = next < 0 ? json.length : next;
  const entry = json
    .slice(start, end)
    .replace(/("commit"\s*:\s*")[^"]*/, `$1${commit}`)
    .replace(/("version"\s*:\s*")[^"]*/, `$1${version}`)
    .replace(/("digest"\s*:\s*")[^"]*/, (found, label: string) => (digest ? `${label}${digest}` : found));
  return json.slice(0, start) + entry + json.slice(end);
}

/** The new original, with the line endings that this repo stores. */
function writeOriginal(folder: string, { bare, files }: Original): void {
  for (const [name, { sha }] of files) {
    let content: Buffer = blob(bare, sha);
    if (!content.includes(0)) content = Buffer.from(content.toString('latin1').replaceAll('\r\n', '\n'), 'latin1');
    mkdirSync(dirname(join(folder, name)), { recursive: true });
    writeFileSync(join(folder, name), content);
  }
}

function replaceFolder(from: string, to: string): void {
  rmSync(to, { recursive: true, force: true });
  cpSync(from, to, { recursive: true });
}

/** The files a patch touches. */
const touchedBy = (patch: string) => [...readFileSync(patch, 'utf8').matchAll(/^diff --git a\/(.+?) b\//gm)].map((match) => match[1]!);

const sha256 = (content: string | Buffer) => createHash('sha256').update(content).digest('hex');

/** Names all files of an original and their content: those of the folder, with those of `kept` in their place. */
function digestOf(folder: string, kept: string): string {
  const found = new Map<string, string>();
  for (const root of [folder, kept]) {
    for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
      const path = join(entry.parentPath, entry.name);
      if (entry.isFile()) found.set(relative(root, path).replaceAll('\\', '/'), sha256(readFileSync(path)));
    }
  }
  return sha256([...found.keys()].sort().map((file) => `${file}\0${found.get(file)}\n`).join(''));
}

/** Copies these files, those that there are, from one folder to another. */
function copyFiles(from: string, to: string, files: string[]): void {
  mkdirSync(to, { recursive: true });
  for (const file of files.filter((each) => existsSync(join(from, each)))) {
    mkdirSync(dirname(join(to, file)), { recursive: true });
    cpSync(join(from, file), join(to, file));
  }
}

const foldersOf = (skill: string) => [`skills/${skill}`, `upstream/originals/${skill}`];

/** Puts the changes made here on the new original, in the copy of the repo. Says so when the two clash. */
function apply(tmp: string, copy: string, original: Original): boolean {
  const { source, bare, tip } = original;
  const { skill, commit } = source;
  const stage = join(tmp, 'stage', skill);
  const patched = join(tmp, 'patched', skill);
  writeOriginal(stage, original);
  cpSync(stage, patched, { recursive: true });

  const patch = join(copy, 'upstream', 'changes', `${skill}.patch`);
  const [used, originals] = foldersOf(skill).map((folder) => join(copy, folder));
  if (source.originals && digestOf(used!, originals!) !== source.digest) {
    say();
    say(`${skill}: skills/${skill}/ differs from its original in more than the patch, which an update would drop.`);
    say(`${skill}: put the change in upstream/changes/${skill}.patch or take it back. It is left as it was.`);
    return false;
  }
  if (existsSync(patch)) {
    try {
      // Without a repo around it, or git would pass over the files silently.
      run(patched, ['-c', 'core.autocrlf=false', 'apply', patch], { GIT_CEILING_DIRECTORIES: dirname(patched) });
    } catch (error) {
      say();
      say(`${skill}: the changes made here clash with the new original, so it is left as it was`);
      say((error as Error).message);
      say(`\nWhat is changed here (upstream/changes/${skill}.patch):`);
      say(readFileSync(patch, 'utf8'));
      say('What changed in the original:');
      say(diffOf(bare, commit, tip, pathsOf(source)));
      return false;
    }
  }

  replaceFolder(patched, used!);
  let digest: string | undefined;
  if (source.originals) {
    digest = digestOf(stage, stage);
    rmSync(originals!, { recursive: true, force: true });
    copyFiles(stage, originals!, existsSync(patch) ? touchedBy(patch) : []);
  } else replaceFolder(stage, originals!);
  const sources = join(copy, 'upstream', 'sources.json');
  const version = versionOf(original);
  if (!version) say(`${skill}: no new version could be read from ${source.repo}, so ${source.version} stays recorded`);
  writeFileSync(sources, record(readFileSync(sources, 'utf8'), skill, tip, version ?? source.version, digest));
  return true;
}

/** Runs the plugin's skill tests on the copy, with the packages of the repo. */
function test(root: string, copy: string): void {
  const modules = join(copy, 'node_modules');
  symlinkSync(join(root, 'node_modules'), modules, 'junction');
  try {
    say('\nRunning the skill tests on the result...');
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      [join(modules, 'vitest', 'vitest.mjs'), 'run', 'test/skills.test.ts'],
      { cwd: copy, encoding: 'utf8', env: { ...env, NO_COLOR: '1', FORCE_COLOR: '0' }, windowsHide: true },
    );
    if (status !== 0) {
      say(`${stdout}\n${stderr}`);
      throw new Refusal('the skill tests fail on the result, so nothing was changed. Update the other skills alone, or see docs/detailed-design.md.');
    }
  } finally {
    // Only the link goes, never what it points to.
    unlinkSync(modules);
  }
}

async function approved(): Promise<boolean> {
  process.stdout.write('Commit this? [y/N] ');
  const input = createInterface({ input: process.stdin });
  const answer = await new Promise<string>((done) => {
    input.once('line', done);
    input.once('close', () => done(''));
  });
  input.close();
  say();
  return ['y', 'yes'].includes(answer.trim().toLowerCase());
}

const uncommitted = (root: string) =>
  git(root, 'status', '--porcelain', '--ignored', '--untracked-files=all', '--', 'skills', 'upstream');

/** Takes the update from the copy into the working tree and commits it, or leaves both as they were. */
function land(root: string, copy: string, skills: string[]): void {
  const folders = skills.flatMap(foldersOf);
  const paths = [...folders, 'upstream/sources.json'];
  try {
    for (const folder of folders) replaceFolder(join(copy, folder), join(root, folder));
    cpSync(join(copy, 'upstream', 'sources.json'), join(root, 'upstream', 'sources.json'));
    git(root, 'add', '--all', '--force', '--', ...paths);
    git(root, 'commit', '--quiet', '-m', `Update skills from their originals: ${skills.join(', ')}`, '--', ...paths);
  } catch (error) {
    // All of these were clean before, so the last commit is how they were.
    git(root, 'reset', '--quiet', 'HEAD', '--', ...paths);
    git(root, 'checkout', 'HEAD', '--', ...paths);
    git(root, 'clean', '--quiet', '-fdx', '--', ...folders);
    throw new Refusal(`could not commit, so everything was left as it was.\n${(error as Error).message}`);
  }
}

async function update(tmp: string, args: string[]): Promise<void> {
  const check = args.includes('--check');
  const named = args.filter((arg) => arg !== '--check');
  if (named.some((arg) => arg.startsWith('-'))) throw new Refusal(USAGE);

  const root = git(process.cwd(), 'rev-parse', '--show-toplevel');
  const sources = JSON.parse(readFileSync(join(root, 'upstream', 'sources.json'), 'utf8')) as Source[];
  const copied = sources.filter((source): source is Copied => !source.origin);
  for (const name of named) {
    if (!copied.some(({ skill }) => skill === name)) {
      throw new Refusal(`there is no copied skill "${name}". They are: ${copied.map(({ skill }) => skill).join(', ')}.`);
    }
  }
  if (uncommitted(root)) {
    throw new Refusal(`skills/ or upstream/ have uncommitted changes. Commit or remove them first.\n${uncommitted(root)}`);
  }
  if (!check && !existsSync(join(root, 'node_modules', 'vitest', 'vitest.mjs'))) {
    throw new Refusal('the skill tests cannot run. Run "npm install" first.');
  }
  const head = git(root, 'rev-parse', 'HEAD');

  const fetch = fetcher(tmp);
  const chosen = copied.filter(({ skill }) => named.length === 0 || named.includes(skill));
  // Everything is fetched before anything is told, so that a run without network does nothing.
  const fetched = chosen.map((source) => [source, fetch(source)] as const);
  const changed = fetched.flatMap(([source, repo]) => compare(source, repo) ?? []);
  if (check) return;

  const copy = join(tmp, 'copy');
  if (changed.length > 0) git(root, '-c', 'core.autocrlf=false', 'clone', '--quiet', '--', root, copy);
  const updated = changed.filter((original) => apply(tmp, copy, original)).map(({ source }) => source.skill);
  if (updated.length === 0) return say('\nNothing to update.');

  test(root, copy);
  git(copy, 'add', '--all', '--force', '--', 'skills', 'upstream');
  say(`\nThe update of ${updated.join(', ')}:\n`);
  say(git(copy, 'diff', '--cached', '--no-color', '--no-ext-diff', '--no-textconv'));
  say();
  if (!(await approved())) return say('Nothing was committed, and everything is as it was.');

  if (git(root, 'rev-parse', 'HEAD') !== head || uncommitted(root)) {
    throw new Refusal('the repo changed while you were asked, so nothing was done. Run this again.');
  }
  land(root, copy, updated);
  say(`Committed the update of ${updated.join(', ')}.`);
}

const tmp = realpathSync.native(mkdtempSync(join(tmpdir(), 'factory-update-')));
process.on('exit', () => rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
process.on('SIGINT', () => process.exit(130));

try {
  await update(tmp, process.argv.slice(2));
} catch (error) {
  process.stderr.write(`${error instanceof Refusal ? '' : 'update-skills failed: '}${(error as Error).message}\n`);
  process.exitCode = 1;
}

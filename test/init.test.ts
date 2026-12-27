import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { commit, factory, git, ok, repo, stateOf, tempDir, write } from './support.ts';

describe('init', () => {
  it('makes the Feature folder with a clone of each repo, named by path or by URL', async () => {
    const web = repo('web', { 'package.json': '{}\n' }, 'trunk');
    const library = repo('library');
    write(web.checkout, '.env', 'SECRET=1\n');
    write(web.checkout, 'README.md', 'edited\n');
    const before = git(web.checkout, 'status', '--porcelain', '--branch');
    const work = tempDir();

    const output = await ok(work, 'init', 'greeting', web.checkout, pathToFileURL(library.remote).href);

    const folder = join(work, 'greeting');
    expect(output).toContain(folder);
    expect(git(join(folder, 'web'), 'symbolic-ref', '--short', 'HEAD')).toBe('trunk');
    expect(git(join(folder, 'web'), 'remote', 'get-url', 'origin')).toBe(web.remote);
    expect(readFileSync(join(folder, 'web/README.md'), 'utf8')).toBe('web\n');
    expect(existsSync(join(folder, 'web/.env'))).toBe(false);
    expect(readFileSync(join(folder, 'library/README.md'), 'utf8')).toBe('library\n');
    expect(git(web.checkout, 'status', '--porcelain', '--branch')).toBe(before);
    expect(stateOf(folder).repos).toMatchObject([
      { name: 'web', main: 'trunk' },
      { name: 'library', main: 'main' },
    ]);
  });

  it('keeps the documents in a git repo that ignores the clones, the worktrees and the state file', async () => {
    const web = repo('web');
    const work = tempDir();

    await ok(work, 'init', 'greeting', web.checkout);

    const folder = join(work, 'greeting');
    write(folder, 'worktrees/01/file', 'x\n');
    write(folder, '.archify/greeting/out.finalize.json', '{}\n');
    write(folder, 'reports/01/report.md', 'x\n');
    write(folder, 'sessions/01-implementer.json', '{}\n');
    write(folder, 'factory-state.json.lock', '1');
    expect(git(folder, 'status', '--porcelain')).toBe('');
    write(folder, 'docs/spec.md', '# Spec\n');
    expect(git(folder, 'status', '--porcelain')).toBe('?? docs/spec.md');
    expect(git(folder, 'ls-files').split('\n').sort()).toEqual([
      '.claude/settings.json',
      '.gitignore',
      'CLAUDE.md',
      'docs/agents/domain.md',
      'docs/agents/issue-tracker.md',
    ]);
    expect(readFileSync(join(folder, 'docs/agents/issue-tracker.md'), 'utf8')).toContain('docs/spec.md');
    expect(git(join(folder, 'web'), 'status', '--porcelain')).toBe('');
    expect(readdirSync(join(folder, 'web')).sort()).toEqual(['.git', 'README.md']);
  });

  it('makes the folder where it is told to', async () => {
    const web = repo('web');
    const elsewhere = tempDir();

    await ok(tempDir(), 'init', 'greeting', web.checkout, '--in', elsewhere);

    expect(existsSync(join(elsewhere, 'greeting/web/README.md'))).toBe(true);
  });
});

describe('init refuses', () => {
  it('a repo without a remote, and leaves nothing', async () => {
    const alone = tempDir();
    git(alone, 'init');
    write(alone, 'README.md', 'alone\n');
    commit(alone, 'Initial commit');
    const work = tempDir();

    const { code, stderr } = await factory(work, 'init', 'greeting', alone);

    expect(code).not.toBe(0);
    expect(stderr).toContain(`${alone} has no remote`);
    expect(stderr).toContain('git remote add origin');
    expect(readdirSync(work)).toEqual([]);
  });

  it('names every repo that failed and removes what it made', async () => {
    const web = repo('web');
    const empty = join(tempDir(), 'empty.git');
    git(tempDir(), 'init', '--bare', empty);
    const notARepo = tempDir();
    const missing = join(tempDir(), 'missing.git');
    const work = tempDir();

    const { code, stderr } = await factory(work, 'init', 'greeting', web.checkout, notARepo, missing, empty);

    expect(code).not.toBe(0);
    expect(stderr).toContain(`${notARepo} is not a git repo`);
    expect(stderr).toContain(`${missing}: git clone failed`);
    expect(stderr).toContain(`${empty} has no default branch`);
    expect(stderr).not.toContain('web.git');
    expect(readdirSync(work)).toEqual([]);
  });

  it.each(['../escape', 'two words', '.hidden', 'a..b', 'x.lock', 'con', '-x'])('the name %s', async (name) => {
    const web = repo('web');
    const work = tempDir();

    const { code, stderr } = await factory(work, 'init', '--', name, web.checkout);

    expect(code).not.toBe(0);
    expect(stderr).toContain('cannot be the name of a Feature');
    expect(readdirSync(work)).toEqual([]);
  });

  it('a folder that exists already, and leaves it alone', async () => {
    const web = repo('web');
    const work = tempDir();
    write(work, 'greeting/mine.txt', 'mine\n');

    const { code, stderr } = await factory(work, 'init', 'greeting', web.checkout);

    expect(code).not.toBe(0);
    expect(stderr).toContain(`${join(work, 'greeting')} exists already`);
    expect(readdirSync(join(work, 'greeting'))).toEqual(['mine.txt']);
  });

  it('two repos whose clones would share a folder, and a repo named like a folder of the Feature', async () => {
    const first = repo('web');
    const second = repo('Web');
    const docs = repo('docs');
    const work = tempDir();

    const { code, stderr } = await factory(work, 'init', 'greeting', first.checkout, second.checkout, docs.checkout);

    expect(code).not.toBe(0);
    expect(stderr).toContain(`${second.checkout}: its clone would be "Web"`);
    expect(stderr).toContain(`${docs.checkout}: its clone would be "docs"`);
    expect(readdirSync(work)).toEqual([]);
  });

  it('to make the folder inside a checkout it was given', async () => {
    const web = repo('web');

    const { code, stderr } = await factory(web.checkout, 'init', 'greeting', web.checkout);

    expect(code).not.toBe(0);
    expect(stderr).toContain('--in');
    expect(git(web.checkout, 'status', '--porcelain')).toBe('');
    expect(readdirSync(web.checkout).sort()).toEqual(['.git', 'README.md']);
  });
});

import { renameSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { commit, factory, git, ok, repo, stateOf, tempDir, write, type Repo } from './support.ts';

const integration = 'factory/greeting/integration';

/** A Feature of one repo "web" that may change, whose test passes while `check.mjs` on main says so. */
async function feature(code = 0) {
  const web = repo('web', { 'check.mjs': `process.exit(${code});\n` });
  const work = tempDir();
  await ok(work, 'init', 'greeting', web.checkout);
  const folder = join(work, 'greeting');
  await ok(folder, 'confirm-repo', 'web', '--change', '--no-git-network', '--test=node check.mjs');
  return { web, folder, clone: join(folder, 'web') };
}

/** Commits a file in the user's checkout, pushes it, and returns the commit. */
function push({ checkout }: Repo, path: string, content: string): string {
  write(checkout, path, content);
  commit(checkout, `Change ${path}`);
  git(checkout, 'push', 'origin', 'main');
  return git(checkout, 'rev-parse', 'HEAD');
}

const tips = (clone: string) => [git(clone, 'rev-parse', 'main'), git(clone, 'rev-parse', integration)];

describe('prove fetches', () => {
  it('a main branch that was fixed on the remote, and moves both branches to it', async () => {
    const { web, folder, clone } = await feature(1);
    expect((await factory(folder, 'prove')).code).not.toBe(0);
    const fixed = push(web, 'check.mjs', 'process.exit(0);\n');

    await ok(folder, 'prove');

    expect(tips(clone)).toEqual([fixed, fixed]);
    expect(git(clone, 'status', '--porcelain')).toBe('');
    expect(stateOf(folder).repos[0].proof).toEqual({ commit: fixed, ok: true });
  });

  it.each(['main', integration])('and refuses a repo whose %s has a commit of its own', async (branch) => {
    const { web, folder, clone } = await feature();
    await ok(folder, 'prove');
    const own = git(clone, 'commit-tree', 'main^{tree}', '-p', 'main', '-m', 'Own work');
    if (branch === 'main') git(clone, 'merge', '--ff-only', own);
    else git(clone, 'update-ref', `refs/heads/${branch}`, own);
    push(web, 'other.txt', 'x\n');
    const before = tips(clone);

    const { code, stderr } = await factory(folder, 'prove');

    expect(code).not.toBe(0);
    expect(stderr).toContain('Refused: web:');
    expect(stderr).toContain(`${branch} has commits of its own`);
    expect(stderr).toContain('run "prove" again');
    expect(tips(clone)).toEqual(before);
    expect(stateOf(folder).repos[0].proof).toBeNull();
    expect(stateOf(folder).proving).toBeNull();
  });

  it('and refuses a repo whose remote cannot be reached, but still proves the others', async () => {
    const web = repo('web');
    const library = repo('library');
    const work = tempDir();
    await ok(work, 'init', 'greeting', web.checkout, library.checkout);
    const folder = join(work, 'greeting');
    for (const name of ['web', 'library']) {
      await ok(folder, 'confirm-repo', name, '--change', '--no-git-network', '--test=git status');
    }
    renameSync(web.remote, `${web.remote}.away`);

    const { code, stderr } = await factory(folder, 'prove');

    expect(code).not.toBe(0);
    expect(stderr).toContain('Refused: web: could not fetch main');
    expect(stateOf(folder).repos[0].proof).toBeNull();
    expect(stateOf(folder).repos[1].proof).toMatchObject({ ok: true });
  });
});

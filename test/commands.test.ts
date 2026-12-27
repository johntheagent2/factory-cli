import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { factory, git, ok, repo, stateOf, tempDir } from './support.ts';

/** A check that passes or fails as told, and leaves a line in "ran.log" above the clone to say it ran. */
const check = `import { appendFileSync } from 'node:fs';
const [name, code] = process.argv.slice(2);
appendFileSync('../ran.log', name + '\\n');
console.log(name + ' says hello');
process.exit(Number(code ?? 0));
`;

const integration = 'factory/greeting/integration';

async function feature(...names: string[]) {
  const repos = names.map((name) => repo(name, { 'check.mjs': check }));
  const work = tempDir();
  await ok(work, 'init', 'greeting', ...repos.map((each) => each.checkout));
  return join(work, 'greeting');
}

const branches = (clone: string) => git(clone, 'branch', '--format=%(refname:short)').split('\n').sort();

const ran = (folder: string) => readFileSync(join(folder, 'ran.log'), 'utf8').trim().split('\n');

const confirmed = ['--change', '--no-git-network', '--test=node check.mjs test'];

describe('confirm-repo', () => {
  it('records what the user confirmed, found from anywhere inside the Feature folder', async () => {
    const folder = await feature('web', 'library');

    const output = await ok(
      join(folder, 'web'),
      'confirm-repo',
      'web',
      '--change',
      '--git-network',
      '--install=node check.mjs install',
      '--typecheck=node check.mjs typecheck',
      '--test=node check.mjs test',
    );
    await ok(join(folder, 'docs'), 'confirm-repo', 'library', '--read-only', '--no-git-network');

    expect(output).toContain('node check.mjs typecheck');
    expect(stateOf(folder).repos).toMatchObject([
      {
        name: 'web',
        role: 'change',
        gitNetwork: true,
        commands: {
          install: 'node check.mjs install',
          typecheck: 'node check.mjs typecheck',
          test: 'node check.mjs test',
        },
        proof: null,
      },
      { name: 'library', role: 'read-only', gitNetwork: false, commands: { install: '', typecheck: '', test: '' } },
    ]);
  });

  it('gives a repo that may change its integration branch, without checking it out', async () => {
    const folder = await feature('web', 'library');
    const web = join(folder, 'web');

    await ok(folder, 'confirm-repo', 'web', ...confirmed);
    await ok(folder, 'confirm-repo', 'library', '--read-only', '--no-git-network');

    expect(branches(web)).toEqual([integration, 'main']);
    expect(git(web, 'rev-parse', integration)).toBe(git(web, 'rev-parse', 'origin/main'));
    expect(git(web, 'symbolic-ref', '--short', 'HEAD')).toBe('main');
    expect(branches(join(folder, 'library'))).toEqual(['main']);

    await ok(folder, 'confirm-repo', 'web', '--read-only', '--no-git-network');

    expect(branches(web)).toEqual(['main']);
  });

  it.each([
    [['confirm-repo', 'web', '--no-git-network'], 'either --change or --read-only'],
    [['confirm-repo', 'web', '--change', '--read-only', '--no-git-network'], 'either --change or --read-only'],
    [['confirm-repo', 'web', '--change'], 'either --git-network or --no-git-network'],
    [['confirm-repo', 'wbe', ...confirmed], 'The repos are: web'],
    [['confirm-repo', 'web', ...confirmed, '--tset=x'], 'Usage: confirm-repo <name>'],
    [['frobnicate'], 'There is no command "frobnicate"'],
  ])('refuses %j', async (args, reason) => {
    const folder = await feature('web');
    const before = stateOf(folder);

    const { code, stderr } = await factory(folder, ...args);

    expect(code).not.toBe(0);
    expect(stderr).toContain('Refused:');
    expect(stderr).toContain(reason);
    expect(stateOf(folder)).toEqual(before);
  });

  it('refuses outside a Feature folder', async () => {
    const { code, stderr } = await factory(tempDir(), 'confirm-repo', 'web', ...confirmed);

    expect(code).not.toBe(0);
    expect(stderr).toContain('is in no Feature folder');
  });
});

describe('prove', () => {
  it('runs the commands on the main branch and records that they passed', async () => {
    const folder = await feature('web');
    await ok(folder, 'confirm-repo', 'web', ...confirmed, '--install=node check.mjs install', '--typecheck=node check.mjs typecheck');

    const output = await ok(folder, 'prove');

    expect(ran(folder)).toEqual(['install', 'typecheck', 'test']);
    expect(output).toContain('Nothing stands in the way of the Build');
    expect(stateOf(folder).repos[0].proof).toEqual({ commit: git(join(folder, 'web'), 'rev-parse', 'main'), ok: true });
  });

  it('records a failure with its output, so that the Build cannot start, and can be run again', async () => {
    const folder = await feature('web', 'library');
    await ok(folder, 'confirm-repo', 'web', '--change', '--no-git-network', '--typecheck=node check.mjs typecheck 3', '--test=node check.mjs test');
    await ok(folder, 'confirm-repo', 'library', '--read-only', '--no-git-network', '--test=node check.mjs library');

    const failed = await factory(folder, 'prove');

    expect(failed.code).not.toBe(0);
    expect(failed.stdout).toContain('typecheck says hello');
    expect(failed.stdout).toContain('The Build cannot start');
    // The first failure ends the repo's commands, and the other repos are still run.
    expect(ran(folder)).toEqual(['typecheck', 'library']);
    expect(stateOf(folder).repos[0].proof).toMatchObject({
      ok: false,
      failure: { command: 'node check.mjs typecheck 3', exitCode: 3, output: 'typecheck says hello' },
    });
    expect(stateOf(folder).repos[1].proof).toMatchObject({ ok: true });

    await ok(folder, 'confirm-repo', 'web', ...confirmed);
    await ok(folder, 'prove');

    expect(stateOf(folder).repos[0].proof).toMatchObject({ ok: true });
  });

  it('says that the Build cannot start while a repo that may change has no test command', async () => {
    const folder = await feature('web');
    const recorded = await ok(folder, 'confirm-repo', 'web', '--change', '--no-git-network');

    const { code, stdout } = await factory(folder, 'prove');

    expect(recorded).toContain('web: may change and has no test command');
    expect(code).not.toBe(0);
    expect(stdout).toContain('web: may change and has no test command');
  });

  it('says that the Build cannot start while a repo is not confirmed', async () => {
    const folder = await feature('web', 'library');
    await ok(folder, 'confirm-repo', 'web', ...confirmed);

    const { code, stdout } = await factory(folder, 'prove');

    expect(code).not.toBe(0);
    expect(stdout).toContain('library: not confirmed yet');
  });

  it('keeps the proof when the same commands are recorded again, and drops it for new ones', async () => {
    const folder = await feature('web');
    await ok(folder, 'confirm-repo', 'web', ...confirmed);
    await ok(folder, 'prove');

    await ok(folder, 'confirm-repo', 'web', '--change', '--git-network', '--test=node check.mjs test');
    expect(stateOf(folder).repos[0].proof).toMatchObject({ ok: true });

    await ok(folder, 'confirm-repo', 'web', '--change', '--git-network', '--test=node check.mjs other');
    expect(stateOf(folder).repos[0].proof).toBeNull();
  });

  it('refuses when nothing is recorded, and when a clone has left its main branch', async () => {
    const folder = await feature('web');

    expect((await factory(folder, 'prove')).stderr).toContain('No commands are recorded');

    await ok(folder, 'confirm-repo', 'web', ...confirmed);
    git(join(folder, 'web'), 'switch', '-c', 'elsewhere');
    const { code, stderr } = await factory(folder, 'prove');

    expect(code).not.toBe(0);
    expect(stderr).toContain('switch main');
    expect(existsSync(join(folder, 'ran.log'))).toBe(false);
  });
});

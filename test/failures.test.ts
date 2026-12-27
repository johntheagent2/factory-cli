import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import { builder, built, checksOf, deslopped, reviewer } from './builds.ts';
import { commit, factoryWith, git, ok, startFactory, stateOf, write } from './support.ts';

/** A Build whose first Ticket has reported a commit, so that its checks are due. No other has. */
async function reported(path = 'hello.txt', content = 'hello\n', tickets: Parameters<typeof built>[0] = { '01-say-hello': {} }) {
  const setup = await built(tickets);
  await setup.run('next');
  const implementer = builder(setup.folder, '01-say-hello', setup.fake);
  implementer.commit(path, content);
  await implementer.report();
  await deslopped(setup.folder, setup.fake, '01-say-hello');
  return { ...setup, implementer, clone: join(setup.folder, 'web') };
}

const integration = 'factory/greeting/integration';

/** A commit on the integration branch, as the merge of another Ticket makes it. */
function moveIntegration(clone: string, folder: string, path: string, content: string) {
  const other = join(folder, 'worktrees/other');
  git(clone, 'worktree', 'add', '--detach', other, integration);
  write(other, path, content);
  commit(other, `Add ${path}`);
  git(clone, 'branch', '-f', integration, git(other, 'rev-parse', 'HEAD'));
  git(clone, 'worktree', 'remove', other);
}

const until = async (holds: () => boolean) => {
  while (!holds()) await delay(50);
};

describe('a Ticket whose checks fail', () => {
  it('goes back to the build Step, merges nothing and keeps its place', async () => {
    const four = { '01-say-hello': {}, '02-wave': {}, '03-nod': {}, '04-bow': {} };
    const { folder, clone, run, fake } = await reported('broken', '', four);
    const before = git(clone, 'rev-parse', integration);

    const output = await run('next');

    expect(output).toContain('01-say-hello: running, step build');
    expect(output).toContain('sent back: "node check.js" exited 1');
    expect(output).toContain('04-bow: ready');
    expect(output).toContain('Places taken: 3 of 3');
    expect(git(clone, 'rev-parse', integration)).toBe(before);
    await run('next');
    expect(checksOf(folder)).toEqual(['01-say-hello']);
    // Three Implementers and the deslop of the first.
    expect(fake.terminals()).toHaveLength(4);
    expect(await run('status')).toContain('fix attempts: 1 of 3');
  });
});

describe('the merge', () => {
  it('leaves a conflict on the Ticket, with both branches as they were', async () => {
    const { folder, clone, run, implementer } = await reported('hello.txt', 'hello\n');
    moveIntegration(clone, folder, 'hello.txt', 'hallo\n');
    const before = [git(clone, 'rev-parse', integration), git(implementer.worktree, 'rev-parse', 'HEAD')];

    const output = await run('next');

    expect(output).toContain('conflicts');
    expect(output).toContain('01-say-hello: running, step build');
    expect([git(clone, 'rev-parse', integration), git(implementer.worktree, 'rev-parse', 'HEAD')]).toEqual(before);
    expect(git(implementer.worktree, 'status', '--porcelain')).toBe('');
    expect(checksOf(folder)).toEqual([]);
  });

  it('takes the merged result of the integration branch and the Ticket, and checks again when the branch moved', async () => {
    const { folder, clone, fake, run } = await reported();
    write(folder, '../hold', '');
    const running = factoryWith(fake.env, folder, 'next');
    await until(() => checksOf(folder).length === 1);
    moveIntegration(clone, folder, 'other.txt', 'other\n');
    rmSync(join(folder, '../hold'));

    await running;
    // The merge finds that the branch moved, and the checks after it do not bring the Reviewer back.
    const stdout = await run('next');

    expect(stdout).toContain('moved since its checks');
    expect(checksOf(folder)).toEqual(['01-say-hello', '01-say-hello']);
    expect(git(clone, 'show', `${integration}:other.txt`)).toBe('other');
    expect(git(clone, 'show', `${integration}:hello.txt`)).toBe('hello');
  });
});

describe('next beside another command', () => {
  it('does not run the checks twice, and says they are running', async () => {
    const { folder, fake, run } = await reported();
    write(folder, '../hold', '');
    const first = factoryWith(fake.env, folder, 'next');
    await until(() => checksOf(folder).length === 1);

    const second = await run('next');

    expect(second).toContain('waits for: the checks, which are running');
    rmSync(join(folder, '../hold'));
    await first;
    expect(checksOf(folder).filter((name) => name === '01-say-hello')).toHaveLength(1);
  });

  it('runs the checks again after one that was ended', async () => {
    const { folder, run } = await reported();
    write(folder, '../hold', '');
    const ended = startFactory(folder, 'next');
    await until(() => checksOf(folder).length === 1);
    ended.kill('SIGKILL');
    await new Promise((done) => ended.on('exit', done));
    rmSync(join(folder, '../hold'));

    expect(await run('next')).toContain('01-say-hello: merged');
  });

  it('moves nothing on when the worktree has another commit than the one that was checked', async () => {
    const { folder, fake, run, implementer } = await reported();
    write(folder, '../hold', '');
    const running = factoryWith(fake.env, folder, 'next');
    await until(() => checksOf(folder).length === 1);
    implementer.commit('more.txt', 'more\n');
    rmSync(join(folder, '../hold'));

    const { stdout } = await running;

    expect(stdout).toContain('their result is dropped');
    await run('next');
    expect(git(join(folder, 'web'), 'show', `${integration}:more.txt`)).toBe('more');
    expect(checksOf(folder).slice(0, 2)).toEqual(['01-say-hello', '01-say-hello']);
  });
});

describe('a Baseline that is not approved as it is', () => {
  it('lets nothing merge or start, and says why, until it is put back', async () => {
    const waiting = { '01-say-hello': {}, '02-wave': { 'Blocked by': '01' } };
    const { folder, run, fake } = await reported('hello.txt', 'hello\n', waiting);
    const spec = readFileSync(join(folder, 'docs/spec.md'), 'utf8');
    // Its review is handed over before the Spec is changed, so that only the merge is left.
    await factoryWith(fake.env, folder, 'next');
    write(folder, 'docs/spec.md', `${spec}\nMore.\n`);
    await reviewer(folder, '01-say-hello', fake).review();

    const output = await run('next');

    expect(output).toContain('Nothing starts or merges');
    expect(output).toContain('The Spec is lapsed');
    expect(stateOf(folder).tickets[0]).toMatchObject({ state: 'running', step: 'merge' });
    // The Implementer, deslop and Reviewer of the first Ticket, and nothing for the second.
    expect(fake.terminals()).toHaveLength(3);

    write(folder, 'docs/spec.md', spec);
    const after = await run('next');

    expect(after).toContain('01-say-hello: merged');
    expect(after).toContain('02-wave: running, step build');
  });
});

describe('Tickets that depend on each other', () => {
  it('are built in that order, each on what was merged before', async () => {
    const { folder, fake, run } = await built({ '01-wave': { 'Blocked by': '02' }, '02-say-hello': {} });

    const first = await run('next');
    expect(first).toContain('01-wave: waiting');
    expect(first).toContain('waits for: 02-say-hello to be merged');
    const hello = builder(folder, '02-say-hello', fake);
    hello.commit('hello.txt', 'hello\n');
    await hello.report();
    await deslopped(folder, fake, '02-say-hello');
    const second = await run('next');

    expect(second).toContain('02-say-hello: merged');
    expect(second).toContain('01-wave: running, step build');
    expect(git(join(folder, 'worktrees/01-wave'), 'show', 'HEAD:hello.txt')).toBe('hello');
    await ok(folder, 'status');
  });
});

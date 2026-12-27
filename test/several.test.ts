import { existsSync, readFileSync, rmSync, writeFileSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import { builder, built, checksOf, deslopped, reviewer } from './builds.ts';
import { factoryWith, git, stateOf, write, type Herdr } from './support.ts';

const integration = 'factory/greeting/integration';

const until = async (holds: () => boolean) => {
  while (!holds()) await delay(50);
};

/** Holds the check of a Ticket until it is released. */
const hold = (folder: string, name: string) => write(folder, `../hold-${name}`, '');
const release = (folder: string, name: string) => rmSync(join(folder, `../hold-${name}`));

const ticketOf = (folder: string, name: string) =>
  stateOf(folder).tickets.find((ticket: { name: string }) => ticket.name === name);

/** Plays each Implementer, which commits a file of its own and reports, and then its deslop. */
async function report(folder: string, fake: Herdr, ...names: string[]) {
  for (const name of names) {
    const implementer = builder(folder, name, fake);
    implementer.commit(`${name}.txt`, `${name}\n`);
    await implementer.report();
  }
  await deslopped(folder, fake, ...names);
}

/** The Tickets an Implementer was started for. */
const opened = (fake: Herdr) =>
  fake
    .terminals()
    .filter((each) => each.labels['factory.role'] === 'implementer')
    .map((each) => each.labels['factory.ticket'])
    .sort();

/**
 * Makes git wait, while the file "hold-merge" is there, at the moment it moves the integration branch of the clone, which
 * it has locked by then.
 */
function holdMerges(folder: string, repo: string) {
  const beside = join(folder, '..').replaceAll('\\', '/');
  const hook = join(folder, repo, '.git/hooks/reference-transaction');
  writeFileSync(
    hook,
    `#!/bin/sh
[ "$1" = prepared ] || exit 0
while read old new ref; do
  [ "$ref" = refs/heads/${integration} ] || continue
  echo held >> "${beside}/merging.log"
  while [ -e "${beside}/hold-merge" ]; do sleep 0.1; done
done
`,
  );
  chmodSync(hook, 0o755);
  write(folder, '../hold-merge', '');
}

describe('three Tickets at once', () => {
  it('starts three, says the fourth waits for a free place, and starts it as soon as one is merged', async () => {
    const { folder, fake, run } = await built({ '01-a': {}, '02-b': {}, '03-c': {}, '04-d': {} });

    const first = await run('next');

    expect(opened(fake)).toEqual(['01-a', '02-b', '03-c']);
    expect(first).toContain('Places taken: 3 of 3');
    expect(first).toMatch(/04-d: ready\r?\n {4}waits for: a free place/);

    await report(folder, fake, '02-b');
    const second = await run('next');

    expect(second).toContain('02-b: merged');
    expect(second).toContain('04-d: running, step build');
    expect(second).toContain('Places taken: 3 of 3');
  });

  it('starts none while a document is not approved as it is', async () => {
    const { folder, fake, run } = await built({ '01-a': {}, '02-b': {} });
    write(folder, 'docs/spec.md', `${readFileSync(join(folder, 'docs/spec.md'), 'utf8')}\nMore.\n`);

    const output = await run('next');

    expect(opened(fake)).toEqual([]);
    expect(output).toContain('Places taken: 0 of 3');
    expect(output).toContain('waits for: the documents to be approved as they are');
  });

  it('fills a free place and merges another Ticket while the checks of one run', async () => {
    const { folder, fake, run } = await built({ '01-a': {}, '02-b': {}, '03-c': {}, '04-d': {} });
    await run('next');
    // 02-b is at its review while 01-a comes to its checks.
    await report(folder, fake, '02-b');
    await factoryWith(fake.env, folder, 'next');
    await report(folder, fake, '01-a');
    hold(folder, '01-a');
    await reviewer(folder, '02-b', fake).review();

    const running = run('next');
    await until(() => ticketOf(folder, '04-d').sessions.implementer?.tab);

    expect(ticketOf(folder, '02-b').state).toBe('merged');
    expect(ticketOf(folder, '01-a')).toMatchObject({ state: 'running', step: 'checks' });
    release(folder, '01-a');
    const output = await running;
    expect(output).toContain('01-a: merged');
  });
});

describe('Tickets of one repo', () => {
  it('merge one after the other, the second checked again on what the first merged', async () => {
    const { folder, fake, run } = await built({ '01-a': {}, '02-b': {} });
    await run('next');
    await report(folder, fake, '01-a', '02-b');

    await run('next');

    const clone = join(folder, 'web');
    expect(git(clone, 'show', `${integration}:01-a.txt`)).toBe('01-a');
    expect(git(clone, 'show', `${integration}:02-b.txt`)).toBe('02-b');
    expect(checksOf(folder).sort()).toEqual(['01-a', '02-b', '02-b']);
  });

  it('leaves both branches as they were on a conflict, and status names the Ticket and the files', async () => {
    const { folder, fake, run } = await built({ '01-a': {}, '02-b': {} });
    await run('next');
    for (const name of ['01-a', '02-b']) {
      const implementer = builder(folder, name, fake);
      implementer.commit('same.txt', `${name}\n`);
      await implementer.report();
    }
    await deslopped(folder, fake, '01-a', '02-b');

    await run('next');

    const clone = join(folder, 'web');
    expect(git(clone, 'show', `${integration}:same.txt`)).toBe('01-a');
    expect(git(clone, 'show', 'factory/greeting/02-b:same.txt')).toBe('02-b');
    expect(git(join(folder, 'worktrees/02-b'), 'status', '--porcelain')).toBe('');
    const status = await run('status');
    expect(status).toContain('02-b: running, step build');
    expect(status).toMatch(/02-b: running[\s\S]*sent back: merging [^\n]* conflicts/);
    expect(fake.calls().some((call) => call[1] === 'send' && call[3]!.includes('same.txt'))).toBe(true);
  });
});

describe('several repos', () => {
  const repos = ['web', 'api'];

  it('starts a Ticket only when what it depends on in another repo is merged, and says where to read that', async () => {
    const { folder, fake, run } = await built({ '01-a': {}, '02-b': { Repo: 'api', 'Blocked by': '01' } }, { repos });

    const first = await run('next');

    expect(opened(fake)).toEqual(['01-a']);
    expect(first).toContain('waits for: 01-a to be merged');
    expect(fake.terminals()[0]!.argv.at(-1)).not.toContain('git grep');

    await report(folder, fake, '01-a');
    await run('next');

    const message = fake.terminals().find((each) => each.labels['factory.ticket'] === '02-b')!.argv.at(-1)!;
    expect(message).toContain('01-a');
    expect(message).toContain(join(folder, 'web'));
    expect(message).toContain(`git show ${integration}:<file>`);
    expect(message).toContain(`git grep <text> ${integration}`);
  });

  it('merges Tickets of different repos at the same time, and one of a repo at a time, between two next', async () => {
    const { folder, fake, run } = await built({ '01-a': {}, '02-b': {}, '03-c': { Repo: 'api' } }, { repos });
    await run('next');
    await report(folder, fake, '01-a');
    holdMerges(folder, 'web');
    const first = run('next');
    await until(() => existsSync(join(folder, '../merging.log')));
    await report(folder, fake, '02-b', '03-c');

    const second = await run('next');

    expect(ticketOf(folder, '03-c').state).toBe('merged');
    expect(ticketOf(folder, '02-b')).toMatchObject({ state: 'running', step: 'merge', job: null });
    expect(second).toMatch(/01-a: left to another "next"/);
    expect(second).toContain('waits for: its turn to merge in web, after 01-a');
    rmSync(join(folder, '../hold-merge'));
    await first;
    expect(ticketOf(folder, '02-b').state).toBe('merged');
    const clone = join(folder, 'web');
    expect(git(clone, 'show', `${integration}:01-a.txt`)).toBe('01-a');
    expect(git(clone, 'show', `${integration}:02-b.txt`)).toBe('02-b');
  });
});

describe('two next at once', () => {
  it('starts no Ticket twice and merges none twice', async () => {
    const { folder, fake, run } = await built({ '01-a': {}, '02-b': {}, '03-c': {} });

    await Promise.all([run('next'), run('next')]);

    expect(opened(fake)).toEqual(['01-a', '02-b', '03-c']);
    await report(folder, fake, '01-a', '02-b', '03-c');
    await Promise.all([run('next'), run('next')]);
    // Whatever one of them left to the other is done by now.
    await run('next');

    const merges = git(join(folder, 'web'), 'log', '--first-parent', '--format=%s', integration)
      .split('\n')
      .filter((subject) => subject.startsWith('Merge '));
    expect(merges.sort()).toEqual(['Merge 01-a: A Ticket', 'Merge 02-b: A Ticket', 'Merge 03-c: A Ticket']);
  });

  it('leaves what the first has in hand, says so, and does what is in nobody\'s hands', async () => {
    const { folder, fake, run } = await built({ '01-a': {}, '02-b': {} });
    await run('next');
    await report(folder, fake, '01-a');
    hold(folder, '01-a');
    const first = run('next');
    await until(() => checksOf(folder).length === 1);
    await report(folder, fake, '02-b');

    const second = await run('next');

    expect(second).toMatch(/01-a: left to another "next" \(process \d+\), which runs its checks/);
    expect(second).toContain('02-b: merged');
    release(folder, '01-a');
    await first;
    expect(ticketOf(folder, '01-a').state).toBe('merged');
    expect(checksOf(folder).filter((name) => name === '02-b')).toHaveLength(1);
  });
});

describe('an unexpected error', () => {
  it('is told with the Ticket, lets the other actions end, and shows in the exit code', async () => {
    const { folder, fake, run } = await built({ '01-a': {}, '02-b': { Repo: 'api' } }, { repos: ['web', 'api'] });
    await run('next');
    await report(folder, fake, '01-a', '02-b');
    await factoryWith(fake.env, folder, 'next');
    for (const name of ['01-a', '02-b']) await reviewer(folder, name, fake).review();
    // The lock a git that was ended leaves behind.
    const lock = join(folder, `web/.git/refs/heads/${integration}.lock`);
    writeFileSync(lock, '');

    const { code, stdout, stderr } = await factoryWith(fake.env, folder, 'next');

    expect(code).toBe(1);
    expect(stderr).toContain('01-a: could not be merged');
    expect(stderr.split(/\r?\n/).filter(Boolean).every((line) => line.startsWith('01-a: '))).toBe(true);
    expect(stdout).toContain('02-b: merged');
    expect(ticketOf(folder, '01-a')).toMatchObject({ step: 'merge', job: null });
    rmSync(lock);
    expect(await run('next')).toContain('01-a: merged');
  });
});

import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { builder, built, checksOf, deslopped } from './builds.ts';
import { commit, factoryWith, git, startFactoryWith, stateOf, write, type Herdr } from './support.ts';

const integration = 'factory/greeting/integration';

/** The terminal of the Implementer of the first Ticket. */
const session = 't101';

/** A Build whose only Ticket has reported a commit, so that its checks are due. */
async function reported(path = 'hello.txt', content = 'hello\n') {
  const setup = await built({ '01-say-hello': {} });
  await setup.run('next');
  const implementer = builder(setup.folder, '01-say-hello', setup.fake);
  implementer.commit(path, content);
  await implementer.report();
  await deslopped(setup.folder, setup.fake, '01-say-hello');
  return { ...setup, implementer, clone: join(setup.folder, 'web') };
}

/** What the script has sent to the Implementer. */
const sent = (fake: Herdr) =>
  fake
    .calls()
    .filter(([program, verb, to]) => program === 'hc' && verb === 'send' && to === session)
    .map((call) => call[3]!);

const ticketOf = (folder: string) => stateOf(folder).tickets[0];

describe('a failed check', () => {
  it('is sent to the Implementer, whose next report is checked again and merged', async () => {
    const { folder, fake, run, implementer, clone } = await reported();
    write(folder, '../fail', '');
    // It ended its turn after its report, and has not yet taken up what is sent to it.
    fake.set(session, { status: { state: 'done' } });

    const output = await run('next');

    expect(output).not.toContain('without a report');

    expect(output).toContain('sent to its Implementer, as fix attempt 1 of 3');
    expect(output).toContain('01-say-hello: running, step build');
    expect(output).toContain("waits for: the Implementer's report");
    const [message] = sent(fake);
    expect(message).toMatch(/^The factory's script, about your Ticket 01-say-hello: fix attempt 1 of 3\./);
    expect(message).toContain('"node check.js" exited 1');
    expect(message).toContain('the check says no');
    expect(message).toContain(join(implementer.reports, 'failure-1.txt'));
    expect(message).toContain('report-done');
    expect(message).toContain('Blocker');

    rmSync(join(folder, '../fail'));
    implementer.commit('fix.txt', 'fixed\n');
    await implementer.report();
    expect(await run('next')).toContain('01-say-hello: merged');
    expect(git(clone, 'show', 'factory/greeting/integration:fix.txt')).toBe('fixed');
    expect(checksOf(folder)).toEqual(['01-say-hello', '01-say-hello']);
    expect(sent(fake)).toHaveLength(1);
  });
});


describe('the fix attempts', () => {
  it('are three for a Ticket, also over a new Orchestrator, and the next failure raises a Blocker', async () => {
    const { folder, fake, run, implementer } = await reported('broken', '');
    for (const attempt of [1, 2, 3]) {
      // A new Orchestrator, in another terminal, finds the count in the state.
      const output = attempt === 3 ? (await factoryWith({ ...fake.env, HC_TERMINAL_ID: 't1b' }, folder, 'next')).stdout : await run('next');
      expect(output).toContain(`fix attempt ${attempt} of 3`);
      implementer.commit(`try-${attempt}.txt`, 'no\n');
      await implementer.report();
    }

    const fourth = await run('next');

    expect(sent(fake)).toHaveLength(3);
    expect(sent(fake)[2]).toContain('fix attempt 3 of 3');
    expect(fourth).toContain('raised Blocker 1');
    expect(fourth).toContain('01-say-hello: paused, step checks');
    expect(ticketOf(folder)).toMatchObject({ state: 'paused' });
    await run('next');
    expect(sent(fake)).toHaveLength(3);
    expect(checksOf(folder)).toHaveLength(4);
    expect(ticketOf(folder).attempts).toBe(3);
    expect(await run('status')).toContain('"node check.js" exited 1, after 3 fix attempts');
  });
});

describe('a conflict', () => {
  it('is sent with the files and the branch to merge, and is resolved in the worktree', async () => {
    const { folder, fake, run, implementer, clone } = await reported();
    const other = join(folder, 'worktrees/other');
    git(clone, 'worktree', 'add', '--detach', other, integration);
    write(other, 'hello.txt', 'hallo\n');
    commit(other, 'Say hallo');
    git(clone, 'branch', '-f', integration, git(other, 'rev-parse', 'HEAD'));

    await run('next');

    const [message] = sent(fake);
    expect(message).toContain('conflicts in these files:\nhello.txt');
    expect(message).toContain(`git merge ${integration}`);
    expect(() => git(implementer.worktree, 'merge', integration)).toThrow();
    implementer.commit('hello.txt', 'hello and hallo\n');
    await implementer.report();
    expect(await run('next')).toContain('01-say-hello: merged');
    expect(git(clone, 'show', `${integration}:hello.txt`)).toBe('hello and hallo');
  });
});

describe('a worktree with changes that are not committed', () => {
  it('is sent back to the Implementer', async () => {
    const { fake, run, implementer } = await reported();
    write(implementer.worktree, 'left.txt', 'behind\n');

    expect(await run('next')).toContain('fix attempt 1 of 3');

    expect(sent(fake)[0]).toContain('not committed');
    expect(sent(fake)[0]).toContain('left.txt');
  });
});

describe('a failure that cannot be sent', () => {
  it('is kept when Herdr refuses, takes no attempt, and is sent by a later next', async () => {
    const { folder, fake, run } = await reported('broken', '');
    fake.answer(`hc send ${session}`, { code: 1, output: 'not now' });

    const output = await run('next');

    expect(output).toContain('its failure is not sent');
    expect(output).toContain('not now');
    expect(output).toContain('"next", to send its failure as fix attempt 1 of 3');
    expect(ticketOf(folder)).toMatchObject({ step: 'build', attempts: 0, job: null, failure: { kind: 'command' } });
    fake.answer(`hc send ${session}`, undefined);
    expect(await run('next')).toContain('sent to its Implementer, as fix attempt 1 of 3');
    expect(ticketOf(folder)).toMatchObject({ attempts: 1, failure: null });
    expect(checksOf(folder)).toHaveLength(1);
  });

  it('is kept while the session has ended and cannot be opened again, which status says', async () => {
    const { folder, fake, run } = await reported('broken', '');
    fake.set(session, { state: 'finished' });
    fake.answer('hc run', { code: 1, output: 'spawn_failed' });

    const output = await run('next');
    await run('next');

    expect(output).toContain('no tab could be opened');
    expect(sent(fake)).toEqual([]);
    expect(ticketOf(folder).attempts).toBe(0);
    expect(await run('status')).toContain('waits for: "next", to open its session again');
  });

  it('is not typed into a session that is at a prompt', async () => {
    const { fake, run } = await reported('broken', '');
    fake.set(session, { status: { state: 'blocked', msg: 'permission' } });

    expect(await run('next')).toContain('at a prompt');

    expect(sent(fake)).toEqual([]);
  });

  it('is taken as sent when the report that answers it arrives', async () => {
    const { folder, fake, run, implementer } = await reported('broken', '');
    fake.answer(`hc send ${session}`, { code: 1, output: 'not now' });
    await run('next');

    implementer.commit('more.txt', 'more\n');
    await implementer.report();

    expect(ticketOf(folder)).toMatchObject({ step: 'checks', attempts: 1, failure: null });
  });
});

describe('two next at once', () => {
  it('send a failure once', async () => {
    const { folder, fake, run } = await reported('broken', '');
    fake.answer(`hc send ${session}`, { stall: 3000 });
    const first = run('next');
    while (sent(fake).length === 0) await delay(50);

    const second = await run('next');
    await first;

    expect(second).toMatch(/left to another "next" \(process \d+\), which is sending its failure/);
    expect(sent(fake)).toHaveLength(1);
    expect(ticketOf(folder).attempts).toBe(1);
  });
});

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const until = async (holds: () => boolean) => {
  while (!holds()) await delay(50);
};

/** Waits until the check has started a process of its own and the script has recorded which command runs. */
async function lingering(folder: string) {
  const file = join(folder, '../pids.log');
  await until(() => existsSync(file) && readFileSync(file, 'utf8').includes(' ') && ticketOf(folder).job?.command);
  return readFileSync(file, 'utf8').split(' ').map(Number);
}

describe('a check that is ended', () => {
  it('leaves none of its processes behind when next is interrupted', async () => {
    const { folder, fake } = await reported();
    write(folder, '../linger', '');
    const flag = join(folder, '../interrupt');
    const preload = pathToFileURL(join(import.meta.dirname, 'interrupted.mjs')).href;
    const extra = { ...fake.env, NODE_OPTIONS: `--import ${preload}`, FACTORY_TEST_INTERRUPT: flag };
    const running = factoryWith(extra, folder, 'next');
    const pids = await lingering(folder);
    expect(pids.filter(isAlive)).toHaveLength(2);

    write(folder, '../interrupt', '');
    const { code } = await running;

    expect(code).toBe(130);
    await until(() => !pids.some(isAlive));
    expect(ticketOf(folder)).toMatchObject({ step: 'checks', failure: null, attempts: 0 });
  });

  it('is ended by the next next when the script was killed, and takes no attempt', async () => {
    const { folder, fake, run } = await reported();
    write(folder, '../linger', '');
    const killed = startFactoryWith(fake.env, folder, 'next');
    const pids = await lingering(folder);
    killed.kill('SIGKILL');
    await new Promise((done) => killed.on('exit', done));
    // What the command of the repo started lives on.
    expect(pids.filter(isAlive).length).toBeGreaterThan(0);

    expect(await run('next')).toContain('01-say-hello: merged');

    await until(() => !pids.some(isAlive));
    expect(ticketOf(folder).attempts).toBe(0);
    expect(sent(fake)).toEqual([]);
  });
});

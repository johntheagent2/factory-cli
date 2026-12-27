import { setTimeout as delay } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import { builder, built, deslopped } from './builds.ts';
import { factoryWith, startFactoryWith, stateOf, type Herdr } from './support.ts';

/** A Build whose Ticket has reported, so that "next" checks, merges and closes. */
async function reported() {
  const setup = await built({ '01-say-hello': {} });
  await setup.run('next');
  const implementer = builder(setup.folder, '01-say-hello', setup.fake);
  implementer.commit('hello.txt', 'hello\n');
  await implementer.report();
  await deslopped(setup.folder, setup.fake, '01-say-hello');
  return { ...setup, tab: setup.fake.tabs()[1]!.id };
}

const closes = (calls: string[][]) => calls.filter((call) => call[3] === 'tab.close' || call[2] === 'tab.close');

describe('the tab of a merged Ticket', () => {
  it('is left open while it holds a terminal that the script did not start', async () => {
    const { fake, run, tab } = await reported();
    fake.join(tab, 't7');

    const output = await run('next');

    expect(output).toContain('left open');
    expect(fake.tabs().map((each) => each.id)).toContain(tab);
    expect(closes(fake.calls()).filter((call) => call.at(-1)!.includes(`"${tab}"`))).toEqual([]);
  });

  it('is closed by a later next when Herdr could not close it', async () => {
    const { folder, fake, run, tab } = await reported();
    fake.answer('herdr-app do tab.close', { code: 1, output: 'no window' });

    expect(await run('next')).toContain('could not be closed');
    expect(stateOf(folder).tickets[0]).toMatchObject({ state: 'merged', job: null });
    fake.answer('herdr-app do tab.close', undefined);
    await run('next');

    expect(fake.tabs().map((each) => each.id)).not.toContain(tab);
  });
});

describe('a tab that cannot be opened', () => {
  it('leaves the Ticket ready, says why, and is opened by the next next', async () => {
    const { folder, fake, run } = await built({ '01-say-hello': {} });
    fake.answer('hc run', { code: 1, output: 'spawn_failed' });

    const output = await run('next');

    expect(output).toContain('no tab could be opened');
    expect(output).toContain('spawn_failed');
    expect(stateOf(folder).tickets[0]).toMatchObject({ state: 'ready', step: null, job: null });
    fake.answer('hc run', undefined);
    await run('next');
    expect(fake.terminals()).toHaveLength(1);
  });

  it('is not named, which is no reason to fail', async () => {
    const { folder, fake, run } = await built({ '01-say-hello': {} });
    fake.answer('herdr-app do tab.rename', { code: 1, output: 'no' });

    const output = await run('next');

    expect(output).toContain('could not be named');
    expect(output).toContain('01-say-hello: running, step build');
    expect(stateOf(folder).tickets[0].sessions.implementer.terminal).not.toBeNull();
  });
});

describe('a session that may need somebody', () => {
  it('is named by status and next, with what it waits for', async () => {
    const { fake, run } = await built({ '01-say-hello': {} });
    await run('next');
    const [terminal] = fake.terminals();
    const stands = async (change: Parameters<typeof fake.set>[1]) => {
      fake.set(terminal!.address, { state: 'live', ...change });
      return run('status');
    };

    expect(await stands({ status: { state: 'working' } })).not.toContain('session:');
    expect(await stands({ status: { state: 'blocked', msg: 'trust this folder' } })).toContain('whether to trust the folder');
    expect(await stands({ status: { state: 'blocked', msg: 'Bash' } })).toContain('is at a prompt (Bash)');
    expect(await stands({ status: { state: 'error', msg: 'no such model' } })).toContain('failed: no such model');
    expect(await stands({ status: { state: 'done' } })).toContain('finished its turn without a report');
    expect(await stands({ state: 'finished' })).toContain('has ended without a report');
    expect(await run('next')).toContain('opened a tab for its Implementer');
    fake.answer('hc get', { code: 1, output: 'no core' });
    expect(await run('status')).toContain('could not be asked');
  });
});

/** Runs "next" and ends it while the call that starts so is under way. */
async function endedDuring(folder: string, fake: Herdr, call: string) {
  fake.answer(call, { stall: 5000 });
  const running = startFactoryWith(fake.env, folder, 'next');
  const started = () => fake.calls().some((each) => each.join(' ').startsWith(call));
  while (!started() || fake.terminals().length === 0) await delay(50);
  running.kill('SIGKILL');
  await new Promise((done) => running.on('exit', done));
  fake.answer(call, undefined);
}

describe('opening a tab', () => {
  it.each(['hc run', 'herdr-app do tab.rename'])('is not done twice when the command was ended during %s', async (call) => {
    const { folder, fake, run } = await built({ '01-say-hello': {} });
    await endedDuring(folder, fake, call);

    const output = await run('next');

    expect(fake.terminals()).toHaveLength(1);
    expect(output).toContain('01-say-hello: running, step build');
    expect(stateOf(folder).tickets[0]).toMatchObject({
      job: null,
      sessions: { implementer: { terminal: fake.terminals()[0]!.address, tab: fake.tabs()[1]!.id } },
    });
  });

  it('is done once by two next at once', async () => {
    const { folder, fake } = await built({ '01-say-hello': {} });

    const results = await Promise.all([1, 2].map(() => factoryWith(fake.env, folder, 'next')));

    expect(results.map((result) => result.code)).toEqual([0, 0]);
    expect(fake.terminals()).toHaveLength(1);
  });
});

describe('the Orchestrator', () => {
  it('is the terminal that last ran next, which the next report is sent to', async () => {
    const { folder, fake, run } = await built({ '01-say-hello': {} });
    await run('next');
    await factoryWith({ ...fake.env, HC_TERMINAL_ID: 't5' }, folder, 'next');
    const implementer = builder(folder, '01-say-hello', fake);
    implementer.commit('hello.txt', 'hello\n');

    await implementer.report();

    expect(fake.calls().findLast((each) => each[1] === 'send')![2]).toBe('t5');
  });
});

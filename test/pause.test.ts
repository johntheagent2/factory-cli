import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import { builder, built, checksOf, deslopped, deslopper, reviewer } from './builds.ts';
import { factory, factoryFed, factoryWith, startFactoryWith, stateFile, stateOf, type Herdr } from './support.ts';

const ticketOf = (folder: string, name: string) =>
  stateOf(folder).tickets.find((each: { name: string }) => each.name === name);

const terminalOf = (folder: string, name: string, role = 'implementer'): string => ticketOf(folder, name).sessions[role].terminal;

const interrupted = (fake: Herdr) =>
  fake
    .calls()
    .filter(([program, verb]) => program === 'hc' && verb === 'interrupt')
    .map((call) => call[2]!);

const sentTo = (fake: Herdr, terminal: string) =>
  fake
    .calls()
    .filter(([program, verb, to]) => program === 'hc' && verb === 'send' && to === terminal)
    .map((call) => call[3]!);

async function until(holds: () => boolean) {
  for (const end = Date.now() + 60_000; !holds(); await delay(50)) {
    if (Date.now() > end) throw new Error('it did not come to pass');
  }
}

/** Changes the state file as time or another command would have. */
function alter(folder: string, change: (state: ReturnType<typeof stateOf>) => void) {
  const state = stateOf(folder);
  change(state);
  writeFileSync(stateFile(folder), JSON.stringify(state));
}

describe('pause and resume', () => {
  it('interrupts the sessions at work, does nothing meanwhile, and tells each once to go on', async () => {
    const { folder, fake, run } = await built({ '01-a': {}, '02-b': {} });
    await run('next');
    const [first, second] = [terminalOf(folder, '01-a'), terminalOf(folder, '02-b')];
    fake.set(second, { status: { state: 'done' } });

    expect(await run('pause')).toContain('The Build is paused');

    expect(interrupted(fake)).toEqual([first]);
    fake.set(first, { status: { state: 'idle' } });
    expect(ticketOf(folder, '01-a')).toMatchObject({ state: 'running', step: 'build' });
    expect(await run('status')).toContain('The Build is paused');

    const calls = fake.calls().length;
    await run('next');
    expect(fake.calls().slice(calls).filter(([, verb]) => verb === 'send' || verb === 'run' || verb === 'interrupt')).toEqual([]);

    await run('resume');
    expect(sentTo(fake, first)).toEqual([]);
    await run('next');
    await run('next');

    expect(sentTo(fake, first)).toHaveLength(1);
    expect(sentTo(fake, first)[0]).toContain('Go on where you were');
    expect(sentTo(fake, second)).toEqual([]);
  });

  it('refuses what does not fit, and only the Orchestrator may run them', async () => {
    const { folder, fake, run } = await built({ '01-a': {} });
    await expect(run('resume')).rejects.toThrow('is not paused');
    await run('pause');
    await expect(run('pause')).rejects.toThrow('is paused already');

    for (const command of ['pause', 'resume', 'news']) {
      const call = { tool_name: 'Bash', tool_input: { command: `node "${join(import.meta.dirname, '../src/factory.ts')}" ${command}` }, cwd: folder };
      for (const role of ['implementer', 'deslop', 'reviewer']) {
        const { code, stderr } = await factoryFed(JSON.stringify(call), folder, 'guard', role, '01-a', '--in', folder);
        expect([command, role, code]).toEqual([command, role, 2]);
        expect(stderr).toContain(`Do not run "${command}"`);
      }
      expect((await factoryFed(JSON.stringify(call), folder, 'guard', 'orchestrator', '--in', folder)).code).toBe(0);
    }
    expect((await factoryWith(fake.env, folder, 'status')).code).toBe(0);
  });

  it('takes hand-overs, Blockers and answers, and nothing follows until the Build is resumed', async () => {
    const { folder, fake, run } = await built({ '01-a': {}, '02-b': {}, '03-c': { 'Blocked by': '01' } });
    await run('next');
    await run('pause');

    const a = builder(folder, '01-a', fake);
    a.commit('a.txt', 'a\n');
    await a.report();
    await builder(folder, '02-b', fake).raise();
    await run('answer', '1', 'Go on');
    const calls = fake.calls().length;
    await run('next');

    expect(ticketOf(folder, '01-a')).toMatchObject({ state: 'running', step: 'deslop' });
    expect(ticketOf(folder, '02-b')).toMatchObject({ state: 'ready' });
    expect(fake.calls().slice(calls).filter(([, verb]) => verb === 'send' || verb === 'run')).toEqual([]);

    await run('resume');
    await run('next');

    expect(fake.terminals().map((each) => each.labels['factory.role'])).toContain('deslop');
    // It handed over, so there is nothing to go on with, and the answer is what the other is told.
    expect(sentTo(fake, terminalOf(folder, '01-a'))).toEqual([]);
    expect(sentTo(fake, terminalOf(folder, '02-b'))).toHaveLength(1);
    expect(sentTo(fake, terminalOf(folder, '02-b'))[0]).toContain("The user's answer: Go on");
  });

  it('leaves a session that asks whether to trust the folder alone, and one that is starting for later', async () => {
    const { folder, fake, run } = await built({ '01-a': {}, '02-b': {} });
    await run('next');
    const [first, second] = [terminalOf(folder, '01-a'), terminalOf(folder, '02-b')];
    fake.set(first, { status: { state: 'blocked', msg: 'trust this folder' } });
    fake.set(second, { status: undefined });

    await run('pause');
    await run('next');
    expect(interrupted(fake)).toEqual([]);

    fake.set(second, { status: { state: 'working' } });
    await run('next');
    expect(interrupted(fake)).toEqual([second]);
  });

  it('finishes an interrupt that Herdr refused', async () => {
    const { folder, fake, run } = await built({ '01-a': {} });
    await run('next');
    fake.answer('hc interrupt', { code: 1, output: 'not now' });
    expect(await run('pause')).toContain('not interrupted');
    fake.answer('hc interrupt', undefined);

    await run('next');
    await run('next');

    expect(interrupted(fake)).toEqual([terminalOf(folder, '01-a'), terminalOf(folder, '01-a')]);
  });

  it('interrupts a session that was being started while the Build was paused', async () => {
    const { folder, fake, run } = await built({ '01-a': {} });
    fake.answer('hc run', { stall: 4000 });
    const child = startFactoryWith(fake.env, folder, 'next');
    const ended = new Promise((done) => child.on('exit', done));
    await until(() => fake.terminals().length === 1);

    await run('pause');
    await ended;

    expect(interrupted(fake)).toEqual([terminalOf(folder, '01-a')]);
  });

  it('cuts the checks short, which run again and take no fix attempt', async () => {
    const { folder, fake, run } = await built({ '01-a': {} });
    await run('next');
    const a = builder(folder, '01-a', fake);
    a.commit('a.txt', 'a\n');
    await a.report();
    await deslopped(folder, fake, '01-a');
    writeFileSync(join(folder, '../hold'), '');
    const child = startFactoryWith(fake.env, folder, 'next');
    const ended = new Promise((done) => child.on('exit', done));
    await until(() => checksOf(folder).length === 1 && Boolean(ticketOf(folder, '01-a').job?.command));

    await run('pause');
    await ended;

    expect(ticketOf(folder, '01-a')).toMatchObject({ state: 'running', step: 'checks', failure: null, job: null, attempts: 0 });
    rmSync(join(folder, '../hold'));
    await run('next');
    expect(checksOf(folder)).toHaveLength(1);
    await run('resume');
    await run('next');
    expect(checksOf(folder)).toHaveLength(2);
    expect(ticketOf(folder, '01-a')).toMatchObject({ state: 'merged', attempts: 0 });
  });

  it('ends a reading, which is asked for again', async () => {
    const { folder, fake, run } = await built({ '01-a': {} }, { reviews: 'by hand' });
    await run('next');
    const a = builder(folder, '01-a', fake);
    a.commit('a.txt', 'a\n');
    await a.report();
    await deslopped(folder, fake, '01-a');
    await run('next');
    const terminal = terminalOf(folder, '01-a', 'reviewer');
    fake.set(terminalOf(folder, '01-a'), { status: { state: 'done' } });

    await run('pause');

    expect(interrupted(fake)).toEqual([terminal]);
    expect(ticketOf(folder, '01-a').review.reading).toBeNull();
    expect((await reviewer(folder, '01-a', fake).tryReview()).stderr).toContain('No review is expected');
    await run('resume');
    await run('next');
    expect(sentTo(fake, terminal)).toHaveLength(1);
    expect(sentTo(fake, terminal)[0]).toContain('read again');
  });

  it('takes the findings of a Reviewer that it could not interrupt, and sends them after "resume"', async () => {
    const { folder, fake, run } = await built({ '01-a': {} }, { reviews: 'by hand' });
    await run('next');
    const a = builder(folder, '01-a', fake);
    a.commit('a.txt', 'a\n');
    await a.report();
    await deslopped(folder, fake, '01-a');
    await run('next');
    fake.set(terminalOf(folder, '01-a'), { status: { state: 'done' } });
    const reading = terminalOf(folder, '01-a', 'reviewer');
    fake.set(reading, { status: { state: 'blocked', msg: 'Bash' } });
    await run('pause');
    expect(interrupted(fake)).toEqual([]);
    fake.set(reading, { status: { state: 'working' } });

    await reviewer(folder, '01-a', fake).review({ mustFix: ['No greeting'] });
    await run('next');
    expect(sentTo(fake, terminalOf(folder, '01-a'))).toEqual([]);

    await run('resume');
    await run('next');
    expect(sentTo(fake, terminalOf(folder, '01-a'))).toHaveLength(1);
    expect(sentTo(fake, terminalOf(folder, '01-a'))[0]).toContain('Fix round 1');
  });

  it('does not count the time of the pause for a deslop', async () => {
    const { folder, fake, run } = await built({ '01-a': {} });
    await run('next');
    const a = builder(folder, '01-a', fake);
    a.commit('a.txt', 'a\n');
    await a.report();
    await run('next');
    await run('pause');
    const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
    alter(folder, (state) => {
      state.tickets[0].deslop.startedAt = minutesAgo(70);
      state.paused.at = minutesAgo(60);
    });

    await run('resume');
    await run('next');

    expect(ticketOf(folder, '01-a').deslop.outcome).toBeNull();
    const passed = Date.now() - Date.parse(ticketOf(folder, '01-a').deslop.startedAt);
    expect(passed).toBeGreaterThan(9 * 60_000);
    expect(passed).toBeLessThan(12 * 60_000);
    const terminal = terminalOf(folder, '01-a', 'deslop');
    expect(sentTo(fake, terminal)[0]).toContain('deslop-done');
    await deslopper(folder, '01-a', fake).done();
  });

  it('lets a merge that has begun complete', async () => {
    const { folder, fake, run } = await built({ '01-a': {} }, { reviews: 'by hand' });
    await run('next');
    const a = builder(folder, '01-a', fake);
    a.commit('a.txt', 'a\n');
    await a.report();
    await deslopped(folder, fake, '01-a');
    await run('next');
    await reviewer(folder, '01-a', fake).review();
    await run('pause');
    // As a "next" that was ended during its merge leaves it.
    alter(folder, (state) => {
      const [ticket] = state.tickets;
      ticket.merge = { onto: ticket.checked.base, commit: ticket.checked.commit };
    });

    await run('next');

    expect(ticketOf(folder, '01-a').state).toBe('merged');
    expect(fake.calls().filter((call) => call.join(' ').includes('tab.close') && call.join(' ').includes('tb-101'))).toEqual([]);
  });
});

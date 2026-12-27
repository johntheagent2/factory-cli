import { writeFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import { builder, built, deslopped, reviewer } from './builds.ts';
import { factoryWith, startFactoryWith, stateFile, stateOf, type Herdr } from './support.ts';

const ticketOf = (folder: string, name: string) =>
  stateOf(folder).tickets.find((each: { name: string }) => each.name === name);

const terminalOf = (folder: string, name: string, role = 'implementer'): string => ticketOf(folder, name).sessions[role].terminal;

const sentTo = (fake: Herdr, terminal: string) =>
  fake
    .calls()
    .filter(([program, verb, to]) => program === 'hc' && verb === 'send' && to === terminal)
    .map((call) => call[3]!);

/** No prompt is answered: nothing is sent to or interrupted in this terminal. */
const touched = (fake: Herdr, terminal: string) =>
  fake.calls().filter(([program, verb, to]) => program === 'hc' && (verb === 'send' || verb === 'interrupt') && to === terminal);

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

function alter(folder: string, change: (state: ReturnType<typeof stateOf>) => void) {
  const state = stateOf(folder);
  change(state);
  writeFileSync(stateFile(folder), JSON.stringify(state));
}

/** Makes the session as old as if it had been started this long ago. */
const aged = (folder: string, name: string, role = 'implementer') =>
  alter(folder, (state) => {
    state.tickets.find((each: { name: string }) => each.name === name).sessions[role].startedAt = minutesAgo(5);
  });

async function news(folder: string, fake: Herdr): Promise<string> {
  const { code, stdout, stderr } = await factoryWith(fake.env, folder, 'news');
  if (code !== 0) throw new Error(`news exited ${code}\n${stderr}`);
  return stdout;
}

/** A "news" that waits, with what it prints once it ends. */
function waiting(folder: string, fake: Herdr) {
  const child = startFactoryWith(fake.env, folder, 'news');
  let ended = false;
  const exit = new Promise<number | null>((done) => child.on('exit', (code) => ((ended = true), done(code))));
  return { child, exit, ended: () => ended };
}

async function started(tickets: Record<string, Record<string, string>> = { '01-a': {} }) {
  const setup = await built(tickets);
  await setup.run('next');
  return { ...setup, terminal: terminalOf(setup.folder, '01-a') };
}

describe('news', () => {
  it('names each session that needs somebody, with its Ticket and tab, once until it is over and back', async () => {
    const { folder, fake, terminal } = await started();
    fake.set(terminal, { status: { state: 'blocked', msg: 'Bash' } });

    const said = await news(folder, fake);
    expect(said).toContain('01-a: its session in the tab "01-a" is at a prompt (Bash)');
    expect(said.trim().split('\n')).toHaveLength(1);
    expect(stateOf(folder).told).toHaveLength(1);
    expect(touched(fake, terminal)).toEqual([]);

    const second = waiting(folder, fake);
    await delay(5000);
    expect(second.ended()).toBe(false);
    // It is over, which is noticed, and comes back.
    fake.set(terminal, { status: { state: 'working' } });
    await delay(5000);
    expect(stateOf(folder).told).toEqual([]);
    fake.set(terminal, { status: { state: 'error', msg: 'no such model' } });
    expect(await second.exit).toBe(0);
    expect(stateOf(folder).told).toEqual([`${terminal} failed`]);
  });

  it('hears of a session that ended, or finished its turn without handing over', async () => {
    const { folder, fake, terminal } = await started({ '01-a': {}, '02-b': {} });
    fake.set(terminal, { state: 'finished' });
    fake.set(terminalOf(folder, '02-b'), { status: { state: 'done' } });

    const said = await news(folder, fake);

    expect(said).toContain('01-a: "next" has something to do, to open the session in the tab "01-a" again');
    expect(said).toContain('02-b: its session in the tab "02-b" finished its turn without a report');
  });

  it('is taken over by a second one, and the first ends quietly', async () => {
    const { folder, fake, terminal } = await started();
    const first = waiting(folder, fake);
    await delay(2000);
    const second = waiting(folder, fake);
    expect(await first.exit).toBe(0);
    expect(second.ended()).toBe(false);
    fake.set(terminal, { state: 'finished' });
    await second.exit;
  });

  it('says that "next" has something to do while none runs, and that all is merged or paused', async () => {
    const { folder, fake } = await started();
    const a = builder(folder, '01-a', fake);
    a.commit('a.txt', 'a\n');
    await a.report();

    expect(await news(folder, fake)).toContain('01-a: "next" has something to do');
    await deslopped(folder, fake, '01-a');
    expect(stateOf(folder).told).toEqual([]);
  });

  it('says that every Ticket is merged, and that the Build is paused', async () => {
    const { folder, fake, run } = await built({ '01-a': {} });
    await run('next');
    await run('pause');
    expect(await news(folder, fake)).toContain('The Build is paused');
    await run('resume');
    await run('next');
    const a = builder(folder, '01-a', fake);
    a.commit('a.txt', 'a\n');
    await a.report();
    await deslopped(folder, fake, '01-a');
    await run('next');
    expect(await news(folder, fake)).toContain('Every Ticket is merged');
    // It goes on after the last merge, as the final diff is still to come.
    const later = waiting(folder, fake);
    await delay(5000);
    expect(later.ended()).toBe(false);
    later.child.kill();
    await later.exit;

    await reviewer(folder, 'final_web', fake).review();
    expect(await news(folder, fake)).toContain('web: it waits for the user. Run "show final web"');
    await run('next');
    const shown = /Fingerprint: (\w+)/.exec(await run('show', 'final', 'web'))![1]!;
    await run('approve', 'final', 'web', shown);
    expect(await news(folder, fake)).toContain('Every changed repo is approved. The landing is next.');
    // Told already, and there is nothing to wait for.
    expect(await news(folder, fake)).toBe('');
  });

  it('tells of a deslop over its time, and of an interrupted session after a minute, but not while paused', async () => {
    const { folder, fake, run, terminal } = await started();
    fake.set(terminal, { status: { state: 'idle' }, turn: 2 } as object);
    aged(folder, '01-a');
    expect(await news(folder, fake)).toContain('was interrupted');

    await run('pause');
    alter(folder, (state) => void (state.told = []));
    expect(await news(folder, fake)).not.toContain('was interrupted');
    await run('resume');

    const a = builder(folder, '01-a', fake);
    a.commit('a.txt', 'a\n');
    await a.report();
    await run('next');
    alter(folder, (state) => void (state.tickets[0].deslop.startedAt = minutesAgo(25)));
    expect(await news(folder, fake)).toContain('has run for more than 20 minutes');
  });
});

describe('a session with no turn yet', () => {
  it('that was idle for more than a minute gets its first message again, once, and is then for the user', async () => {
    const { folder, fake, run, terminal } = await started();
    const first = fake.terminals()[0]!.argv.at(-1)!;
    fake.set(terminal, { status: { state: 'idle' } });
    // Only just started.
    await run('next');
    expect(sentTo(fake, terminal)).toEqual([]);

    aged(folder, '01-a');
    expect(await news(folder, fake)).toContain('never got its first message');
    expect(await run('next')).toContain('is sent again');
    expect(sentTo(fake, terminal)).toEqual([first]);

    aged(folder, '01-a');
    alter(folder, (state) => void (state.tickets[0].sessions.implementer.sentAt = minutesAgo(5)));
    expect(await news(folder, fake)).toContain('did not take up its first message');
    await run('next');
    expect(sentTo(fake, terminal)).toHaveLength(1);
    expect(await run('status')).toContain('did not take up its first message');
  });

  it('that has had no status for more than a minute waits for the user in its tab, and nothing is typed', async () => {
    const { folder, fake, run, terminal } = await started();
    fake.set(terminal, { status: undefined });
    expect(await run('status')).not.toContain('session:');

    aged(folder, '01-a');
    const said = 'has had no status since it started';
    expect(await run('status')).toContain(said);
    expect(await run('next')).toContain(said);
    expect(await news(folder, fake)).toContain(`01-a: its session in the tab "01-a" ${said}`);
    await run('pause');
    expect(touched(fake, terminal)).toEqual([]);
  });
});

describe('news of an Impact check', () => {
  const contracts = ['Greeting'];

  /** "01-a" raises a Blocker that names a Contract, and "02-b" has passed its checks and review. No "next" has run since. */
  async function checkDue() {
    const setup = await built({ '01-a': {}, '02-b': {} }, { contracts, reviews: 'by hand' });
    const { folder, fake, run } = setup;
    await run('next');
    await builder(folder, '01-a', fake).raise({ inQuestion: contracts });
    const b = builder(folder, '02-b', fake);
    b.commit('b.txt', 'b\n');
    await b.report();
    await deslopped(folder, fake, '02-b');
    await run('next');
    await reviewer(folder, '02-b', fake).review();
    return setup;
  }

  const impactKeys = (folder: string) => stateOf(folder).told.filter((key: string) => key.startsWith('impact '));

  it('is told once, unless "next" has printed the check, and not while paused', async () => {
    const { folder, fake, run } = await checkDue();

    await run('pause');
    expect(await news(folder, fake)).not.toContain('Impact check');
    expect(await run('next')).not.toContain('an Impact check is due');
    await run('resume');
    const said = await news(folder, fake);
    expect(said).toContain('02-b: an Impact check is due. Run "next"');
    expect(impactKeys(folder)).toHaveLength(1);

    alter(folder, (state) => void (state.told = []));
    expect(await run('next')).toContain('an Impact check is due');
    expect(impactKeys(folder)).toHaveLength(1);
    const later = waiting(folder, fake);
    await delay(5000);
    expect(later.ended()).toBe(false);
    later.child.kill();
    await later.exit;
  });

  it('takes a verdict while the Build is paused, and merges nothing until it is resumed', async () => {
    const { folder, run } = await checkDue();
    const id = /impact 02-b ([0-9a-f]{12}) /.exec(await run('next'))![1]!;
    await run('pause');

    await run('impact', '02-b', id, '1', 'not-affected', 'It adds a file of its own.');
    await run('next');
    expect(ticketOf(folder, '02-b')).toMatchObject({ state: 'running', step: 'merge' });

    await run('resume');
    await run('next');
    expect(ticketOf(folder, '02-b').state).toBe('merged');
  });
});

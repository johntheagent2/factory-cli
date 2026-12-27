import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import { builder, built, checksOf, deslopped, deslopper, reviewer } from './builds.ts';
import { factoryFed, factoryWith, git, startFactoryWith, stateFile, stateOf, write, type Herdr, type Terminal } from './support.ts';

const ticketOf = (folder: string, name = '01-a') =>
  stateOf(folder).tickets.find((each: { name: string }) => each.name === name);

const sessionOf = (folder: string, role = 'implementer', name = '01-a') => ticketOf(folder, name).sessions[role];

const startedAs = (fake: Herdr, role: string): Terminal[] => fake.terminals().filter((each) => each.labels['factory.role'] === role);

const flag = (terminal: Terminal, name: string) => terminal.argv[terminal.argv.indexOf(name) + 1];

const messageOf = (terminal: Terminal) => terminal.argv.at(-1)!;

/** The command line without what names the session and without the first message. */
function flagsOf({ argv }: Terminal) {
  const rest = argv.slice(0, -1);
  const at = rest.findIndex((each) => each === '--session-id' || each === '--resume');
  rest.splice(at, 2);
  return rest;
}

const end = (fake: Herdr, terminal: string) => fake.set(terminal, { state: 'finished' });

const sent = (fake: Herdr) => fake.calls().filter((call) => call[0] === 'hc' && call[1] === 'send' && call[2] !== 't1');

/** A Ticket whose Implementer has reported, with the check set to say no. */
async function failing() {
  const feature = await built({ '01-a': {} });
  await feature.run('next');
  const implementer = builder(feature.folder, '01-a', feature.fake);
  implementer.commit('broken', '');
  await implementer.report();
  await deslopped(feature.folder, feature.fake, '01-a');
  return { ...feature, implementer };
}

describe('a session that ended while its Ticket waits for it', () => {
  it('is opened again by "next", resumed, with its flags, and told that it had ended', async () => {
    const { folder, fake, run } = await built({ '01-a': {} });
    await run('next');
    const [first] = startedAs(fake, 'implementer');
    write(`${folder}/worktrees/01-a`, 'half.txt', 'half\n');
    end(fake, first!.address);
    expect(await run('status')).toContain('"next" opens it again');

    await run('next');
    await run('next');

    const [, again, ...more] = startedAs(fake, 'implementer');
    expect(more).toEqual([]);
    expect(flag(again!, '--resume')).toBe(flag(first!, '--session-id'));
    expect(again!.argv).not.toContain('--session-id');
    expect(flagsOf(again!)).toEqual(flagsOf(first!));
    expect(messageOf(again!)).toContain("The factory's script, about your Ticket 01-a: your session had ended");
    expect(messageOf(again!)).toContain('Your files are as you left them');
    expect(messageOf(again!)).toContain('report-done');
    // The old tab is gone, and the new one has its name.
    expect(fake.tabs().map((each) => each.name)).toEqual(['1', '01-a']);
    expect(sessionOf(folder).terminal).toBe(again!.address);
    expect(readFileSync(`${folder}/worktrees/01-a/half.txt`, 'utf8')).toBe('half\n');
    expect(await run('status')).not.toContain('session:');
  });

  it('is found when Herdr does not know its terminal, and keeps a tab that holds another terminal', async () => {
    const { folder, fake, run } = await built({ '01-a': {} });
    await run('next');
    fake.join('tb-101', 't999');
    fake.answer('hc get t101', { code: 3, output: '{"error":{"kind":"not_found"}}' });

    await run('next');

    expect(startedAs(fake, 'implementer')).toHaveLength(2);
    expect(fake.tabs().map((each) => each.id)).toContain('tb-101');
    expect(sessionOf(folder).terminal).toBe('t102');
  });

  it('is told a failure that was not sent, which takes one attempt', async () => {
    const { folder, fake, run } = await failing();
    end(fake, 't101');

    await run('next');

    const again = startedAs(fake, 'implementer')[1]!;
    expect(messageOf(again)).toContain('fix attempt 1 of 3');
    expect(messageOf(again)).toContain('the check says no');
    expect(sent(fake)).toEqual([]);
    expect(ticketOf(folder)).toMatchObject({ step: 'build', attempts: 1, failure: null });
  });

  it('is told a failure that was sent before, which takes no second attempt', async () => {
    const { folder, fake, run } = await failing();
    await run('next');
    end(fake, 't101');

    await run('next');

    const again = startedAs(fake, 'implementer')[1]!;
    expect(messageOf(again)).toContain('"node check.js" exited 1');
    expect(messageOf(again)).toContain('failure-1.txt');
    expect(ticketOf(folder).attempts).toBe(1);
    expect(checksOf(folder)).toHaveLength(1);
  });

  it('is told the findings, and a Fix round is taken once', async () => {
    const { folder, fake, run } = await built({ '01-a': {} }, { reviews: 'by hand' });
    await run('next');
    const implementer = builder(folder, '01-a', fake);
    implementer.commit('a.txt', 'a\n');
    await implementer.report();
    await deslopped(folder, fake, '01-a');
    await run('next');
    end(fake, 't101');
    await reviewer(folder, '01-a', fake).review({ mustFix: ['No greeting'] });

    await run('next');

    expect(messageOf(startedAs(fake, 'implementer')[1]!)).toContain('to-fix-1.md');
    expect(ticketOf(folder).review).toMatchObject({ rounds: 1, send: null });
    end(fake, sessionOf(folder).terminal);
    await run('next');
    expect(messageOf(startedAs(fake, 'implementer')[2]!)).toContain('to-fix-1.md');
    expect(ticketOf(folder).review.rounds).toBe(1);
  });

  it('is a Reviewer that reads again what it was in the middle of', async () => {
    const { folder, fake, run } = await built({ '01-a': {} }, { reviews: 'by hand' });
    await run('next');
    const implementer = builder(folder, '01-a', fake);
    implementer.commit('a.txt', 'a\n');
    await implementer.report();
    await deslopped(folder, fake, '01-a');
    await run('next');
    const [first] = startedAs(fake, 'reviewer');
    end(fake, first!.address);

    await run('next');

    const again = startedAs(fake, 'reviewer')[1]!;
    expect(flag(again, '--resume')).toBe(flag(first!, '--session-id'));
    expect(flagsOf(again)).toEqual(flagsOf(first!));
    expect(messageOf(again)).toContain('your session had ended');
    expect(messageOf(again)).toContain('report-review');
    await reviewer(folder, '01-a', fake).review();
    await run('next');
    expect(ticketOf(folder).state).toBe('merged');
  });

  it('is not opened for a Ticket that waits for a Blocker, and is when it goes on, with the answer', async () => {
    const tickets = { '01-a': { Uses: 'Greeter' }, '02-b': { 'Blocked by': '01' }, '03-c': { Uses: 'Greeter' } };
    const { folder, fake, run } = await built(tickets, { contracts: ['Greeter'] });
    await run('next');
    await builder(folder, '01-a', fake).raise({ inQuestion: ['Greeter'] });
    end(fake, 't101');
    end(fake, sessionOf(folder, 'implementer', '03-c').terminal);
    const before = stateOf(folder);

    await factoryWith({ ...fake.env, HC_TERMINAL_ID: 't1' }, folder, 'build');
    await run('next');

    expect(startedAs(fake, 'implementer')).toHaveLength(2);
    expect(stateOf(folder).blockers).toEqual(before.blockers);
    expect(stateOf(folder).tickets.map((each: { state: string }) => each.state)).toEqual(['paused', 'held', 'stopped']);
    await run('answer', '1', 'Keep it casual');
    await run('next');

    const again = startedAs(fake, 'implementer').find((each) => each.labels['factory.ticket'] === '01-a' && each.argv.includes('--resume'))!;
    expect(messageOf(again)).toContain("The user's answer: Keep it casual");
    expect(sent(fake)).toEqual([]);
    expect(ticketOf(folder)).toMatchObject({ state: 'running', step: 'build', untold: [] });
  });

  it('is not opened while the Build is paused', async () => {
    const { fake, run } = await built({ '01-a': {} });
    await run('next');
    await run('pause');
    end(fake, 't101');

    await run('next');
    expect(startedAs(fake, 'implementer')).toHaveLength(1);

    await run('resume');
    await run('next');
    expect(startedAs(fake, 'implementer')).toHaveLength(2);
  });

  it('is started anew once when it ends before its first turn is over, and then left to the user', async () => {
    const { folder, fake, run } = await built({ '01-a': {} });
    await run('next');
    const again = async () => {
      end(fake, sessionOf(folder).terminal);
      await run('next');
      return startedAs(fake, 'implementer');
    };
    const [first, resumed] = await again();
    const [, , anew] = await again();

    expect(flag(resumed!, '--resume')).toBe(flag(first!, '--session-id'));
    expect(flag(anew!, '--session-id')).not.toBe(flag(first!, '--session-id'));
    expect(flagsOf(anew!)).toEqual(flagsOf(first!));
    expect(messageOf(anew!)).toContain('You are the Implementer of the Ticket 01-a');
    expect(messageOf(anew!)).toContain('Another session had begun this work');
    expect(messageOf(anew!)).toContain('may hold notes');

    expect(await again()).toHaveLength(3);
    expect(await run('status')).toContain('has ended without a report');
    const news = await factoryWith(fake.env, folder, 'news');
    expect(news.stdout).toContain('has ended without a report');
    expect(news.stdout).toContain('Tell the user.');

    const way = 'it ended twice before its first turn was over. Read in its tab why, and run "build" and "next" to try again';
    expect(await run('status')).toContain(way);
    expect(news.stdout).toContain(way);
    expect(await run('next')).toContain(way);
    expect(startedAs(fake, 'implementer')).toHaveLength(3);

    expect(await run('build')).toContain('01-a: the session of its Implementer is tried again');
    await run('next');
    const tried = startedAs(fake, 'implementer')[3]!;
    expect(flag(tried, '--resume')).toBe(flag(anew!, '--session-id'));
    // The count is new: it is started anew once more, and then left again.
    expect(flag((await again())[4]!, '--session-id')).not.toBe(flag(anew!, '--session-id'));
    expect(await again()).toHaveLength(5);
  });

  it('counts anew after a hand-over, and a session that had a turn is resumed again', async () => {
    const { folder, fake, run } = await failing();
    const again = async () => {
      end(fake, sessionOf(folder).terminal);
      await run('next');
      return startedAs(fake, 'implementer').at(-1)!;
    };
    await again();
    // Its turn ends, which its "Stop" hook says.
    const settings = JSON.parse(readFileSync(`${folder}/sessions/01-a-implementer.json`, 'utf8'));
    const hook = settings.hooks.Stop[0].hooks[0];
    await factoryWith(fake.env, folder, ...hook.args.slice(1));
    expect(await again()).toHaveProperty('argv', expect.arrayContaining(['--resume']));

    const implementer = builder(folder, '01-a', fake);
    implementer.commit('more.txt', 'more\n');
    await implementer.report();
    await run('next');
    // It was sent the second failure, and ends before any turn: it is resumed, and only then started anew.
    expect((await again()).argv).toContain('--resume');
    expect((await again()).argv).toContain('--session-id');
  });

  it('is said by "news" to be something for "next", not for the user', async () => {
    const { folder, fake, run } = await built({ '01-a': {} });
    await run('next');
    end(fake, 't101');

    const { stdout } = await factoryWith(fake.env, folder, 'news');

    expect(stdout).toContain('"next" has something to do');
    expect(stdout).not.toContain('Tell the user');
  });

  it.each(['hc run', 'herdr-app do tab.rename'])('is not opened twice when "next" was killed during %s', async (call) => {
    const { folder, fake, run } = await failing();
    end(fake, 't101');
    const before = fake.calls().filter((each) => each.join(' ').startsWith(call)).length;
    fake.answer(call, { stall: 5000 });
    const running = startFactoryWith(fake.env, folder, 'next');
    const reached = () => fake.calls().filter((each) => each.join(' ').startsWith(call)).length > before;
    while (!reached() || startedAs(fake, 'implementer').length < 2) await delay(50);
    running.kill('SIGKILL');
    await new Promise((done) => running.on('exit', done));
    fake.answer(call, undefined);

    await run('next');

    expect(startedAs(fake, 'implementer')).toHaveLength(2);
    expect(ticketOf(folder)).toMatchObject({ job: null, attempts: 1, failure: null, sessions: { implementer: { terminal: 't103' } } });
  });
});

describe('a deslop', () => {
  it('whose session ended is discarded and done again, once', async () => {
    const { folder, fake, run } = await built({ '01-a': {} });
    await run('next');
    const implementer = builder(folder, '01-a', fake);
    implementer.commit('a.txt', 'a\n');
    await implementer.report();
    await run('next');
    deslopper(folder, '01-a', fake).commit('half.txt', 'half\n');
    end(fake, sessionOf(folder, 'deslop').terminal);

    await run('next');

    expect(startedAs(fake, 'deslop')).toHaveLength(2);
    expect(startedAs(fake, 'deslop')[1]!.argv).toContain('--session-id');
    expect(() => readFileSync(`${folder}/worktrees/01-a/half.txt`)).toThrow();
    end(fake, sessionOf(folder, 'deslop').terminal);
    await run('next');
    expect(startedAs(fake, 'deslop')).toHaveLength(2);
    expect(ticketOf(folder)).toMatchObject({ state: 'merged', deslop: { outcome: 'dropped', reason: 'its session ended' } });
  });
});

describe('a script that was killed around a merge', () => {
  /** The id of a process that has ended. */
  const gone = () => spawnSync(process.execPath, ['-e', '']).pid;

  it.each(['before it was recorded', 'after it was recorded', 'after the branch moved'])(
    'leaves a state from which the merge is there once, when killed %s',
    async (when) => {
      const { folder, fake, run } = await built({ '01-a': {} }, { reviews: 'by hand' });
      await run('next');
      const implementer = builder(folder, '01-a', fake);
      implementer.commit('a.txt', 'a\n');
      await implementer.report();
      await deslopped(folder, fake, '01-a');
      await run('next');
      await reviewer(folder, '01-a', fake).review();
      const state = stateOf(folder);
      const [ticket] = state.tickets;
      expect(ticket.step).toBe('merge');
      if (when === 'after the branch moved') await run('next');
      if (when !== 'before it was recorded') {
        ticket.merge = { onto: ticket.checked.base, commit: ticket.checked.commit };
        ticket.job = { kind: 'merge', pid: gone() };
      }
      writeFileSync(stateFile(folder), JSON.stringify(state, null, 2));

      await run('next');
      await run('next');

      expect(ticketOf(folder)).toMatchObject({ state: 'merged', merge: null, job: null });
      const merges = git(`${folder}/web`, 'log', '--format=%s', 'factory/greeting/integration').split('\n');
      expect(merges.filter((subject) => subject.startsWith('Merge 01-a:'))).toHaveLength(1);
    },
  );
});

describe('a new Orchestrator', () => {
  it('that runs "build" is told from then on, by the script and the Stop hook', async () => {
    const { folder, fake } = await built({ '01-a': {} });
    await factoryWith(fake.env, folder, 'next');

    await factoryWith({ ...fake.env, HC_TERMINAL_ID: 't7' }, folder, 'build');
    const implementer = builder(folder, '01-a', fake);
    implementer.commit('a.txt', 'a\n');
    await implementer.report();

    expect(fake.calls().findLast((call) => call[1] === 'send')![2]).toBe('t7');
  });

  it('is told anew by "news" what the earlier one was told', async () => {
    const { folder, fake, run } = await built({ '01-a': {} });
    await run('next');
    fake.set('t101', { status: { state: 'blocked', msg: 'Bash' } });
    const news = () => factoryWith({ ...fake.env, HC_TERMINAL_ID: 't7' }, folder, 'news');
    expect((await news()).stdout).toContain('is at a prompt');

    await factoryWith({ ...fake.env, HC_TERMINAL_ID: 't7' }, folder, 'build');

    expect((await news()).stdout).toContain('is at a prompt');
  });
});

describe('a damaged state file', () => {
  it.each<[string, string, string]>([
    ['not JSON', '{ "feature": ', 'is not JSON'],
    ['without what every state has', '{ "feature": "greeting" }', 'has no "repos"'],
    ['with a part of the wrong kind', '', '"tickets" is not a list'],
  ])('that is %s is refused by every command, and left as it is', async (_, text, why) => {
    const { folder, fake } = await built({ '01-a': {} });
    const damaged = text || JSON.stringify({ ...stateOf(folder), tickets: {} });
    writeFileSync(stateFile(folder), damaged);

    for (const command of [['status'], ['next'], ['build'], ['pause'], ['news'], ['answer', '1', 'yes']]) {
      const { code, stderr } = await factoryWith(fake.env, folder, ...command);
      expect([command, code]).toEqual([command, 1]);
      expect(stderr).toContain(`Refused: ${stateFile(folder)}`);
      expect(stderr).toContain(why);
      expect(stderr).toContain('an earlier copy');
    }
    const edit = { tool_name: 'Write', tool_input: { file_path: `${folder}/docs/a.md` }, cwd: folder };
    const guarded = await factoryFed(JSON.stringify(edit), folder, 'guard', 'orchestrator', '--in', folder);
    expect(guarded.code).toBe(2);
    expect(guarded.stderr).toContain(stateFile(folder));

    expect(readFileSync(stateFile(folder), 'utf8')).toBe(damaged);
  });

  it('is never written in a form that cannot be read by eye', async () => {
    const { folder } = await built({ '01-a': {} });
    expect(readFileSync(stateFile(folder), 'utf8')).toContain('\n  "tickets": [\n');
  });
});

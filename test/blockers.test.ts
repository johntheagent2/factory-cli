/** Who a Blocker stops, what stopping keeps, and going on after the answer. The factory's cases, at the command line. */
import { chmodSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import { blockerFile, builder, built, checksOf, deslopped } from './builds.ts';
import { factoryFed, factoryWith, git, stateOf, tempDir, write, type Herdr } from './support.ts';

const integration = 'factory/greeting/integration';
const contracts = ['Greeting', 'Farewell'];
const uses = { Uses: 'greeting' };
const after = (names: string) => ({ 'Blocked by': names });

const until = async (holds: () => boolean) => {
  while (!holds()) await delay(50);
};

const ticketOf = (folder: string, name: string) =>
  stateOf(folder).tickets.find((ticket: { name: string }) => ticket.name === name);

const statesOf = (folder: string) =>
  Object.fromEntries(stateOf(folder).tickets.map((ticket: { name: string; state: string }) => [ticket.name, ticket.state]));

const build = (tickets: Record<string, Record<string, string>>) => built(tickets, { contracts });

/** The terminal of the Implementer of a Ticket. */
const terminalOf = (folder: string, name: string): string => ticketOf(folder, name).sessions.implementer.terminal;

const sentTo = (fake: Herdr, terminal: string) =>
  fake
    .calls()
    .filter(([program, verb, to]) => program === 'hc' && verb === 'send' && to === terminal)
    .map((call) => call[3]!);

const interrupted = (fake: Herdr) => fake.calls().filter((call) => call[1] === 'interrupt').map((call) => call[2]);

const firstMessageOf = (fake: Herdr, name: string) =>
  fake.terminals().find((each) => each.labels['factory.ticket'] === name)!.argv.at(-1)!;

/** Plays each Implementer, which commits a file of its own and reports, and then its deslop. */
async function report(folder: string, fake: Herdr, ...names: string[]) {
  for (const name of names) {
    const implementer = builder(folder, name, fake);
    implementer.commit(`${name}.txt`, `${name}\n`);
    await implementer.report();
  }
  await deslopped(folder, fake, ...names);
}

/** Gives the hook of a Ticket's session a tool call. */
const hook = (folder: string, name: string, tool: string, input: unknown = {}) =>
  factoryFed(
    JSON.stringify({ tool_name: tool, tool_input: input, cwd: join(folder, 'worktrees', name) }),
    folder,
    'guard',
    'implementer',
    name,
    '--in',
    folder,
  );

describe('raising a Blocker', () => {
  /** "01-a" raises it, "02-b" uses the Contract and is not started, "03-c" uses it and runs, "04-d" has no part in it. */
  async function underWay() {
    const setup = await build({ '01-a': {}, '02-b': { ...uses, ...after('01') }, '03-c': uses, '04-d': {} });
    await setup.run('next');
    return setup;
  }

  it('pauses its Ticket, stops the one that uses the Contract, lets the rest carry on, and nothing goes on before the answer', async () => {
    const { folder, fake, run } = await underWay();

    const said = await builder(folder, '01-a', fake).raise({ inQuestion: ['GREETING '] });

    expect(said).toContain('End your turn');
    expect(statesOf(folder)).toEqual({ '01-a': 'paused', '02-b': 'held', '03-c': 'stopped', '04-d': 'running' });
    expect(interrupted(fake)).toEqual([terminalOf(folder, '03-c')]);
    expect(sentTo(fake, 't1')).toEqual(['01-a: its Implementer raised Blocker 1. Run "next".']);
    expect(stateOf(folder).blockers).toMatchObject([
      {
        number: 1,
        ticket: '01-a',
        inQuestion: ['Greeting'],
        affected: [
          { ticket: '02-b', why: 'declared' },
          { ticket: '03-c', why: 'declared' },
        ],
        options: [{ title: 'Keep it formal' }, { title: 'Keep it casual' }],
        recommendation: { option: 'Keep it casual', why: 'as it reads better.' },
        settled: null,
      },
    ]);

    const status = await run('status');
    expect(status).toContain('1: raised by 01-a: The greeting cannot be formal.');
    expect(status).toContain('waiting for it: 02-b (held), 03-c (stopped)');
    expect(status).toMatch(/01-a: paused, step build[\s\S]*?waits for: an answer to Blocker 1/);
    expect(status).toMatch(/02-b: held\r?\n {4}waits for: an answer to Blocker 1/);
    expect(status).toContain('Places taken: 1 of 3');
    const shown = await run('blocker', '1');
    for (const part of ['## Evidence\nThe caller is a child.', '### Keep it casual\nSay "hi".', 'Keep it casual: as it reads better.', '03-c: stopped']) {
      expect(shown).toContain(part);
    }

    for (const name of ['01-a', '03-c']) {
      for (const tool of ['Bash', 'PowerShell', 'Edit', 'Write', 'Skill', 'Agent', 'Monitor', 'ToolSearch']) {
        const { code, stderr } = await hook(folder, name, tool, { command: 'git status', file_path: 'a' });
        expect({ tool, code }).toEqual({ tool, code: 2 });
        expect(stderr).toContain('until Blocker 1 is answered');
        expect(stderr).toContain('You are told');
      }
      for (const tool of ['Read', 'Glob', 'Grep']) expect((await hook(folder, name, tool)).code).toBe(0);
    }
    expect((await hook(folder, '04-d', 'Bash', { command: 'git status' })).code).toBe(0);
    const refused = await builder(folder, '03-c', fake).tryReport('## Choices made alone\n\nNone\n');
    expect(refused.stderr).toContain('No report is expected');

    await report(folder, fake, '04-d');
    // It declares nothing, so it is read before it merges, as the Blocker names a Contract.
    const id = /impact 04-d ([0-9a-f]{12}) /.exec(await run('next'))![1]!;
    await run('impact', '04-d', id, '1', 'not-affected', 'It greets nobody.');
    await run('next');
    expect(statesOf(folder)).toEqual({ '01-a': 'paused', '02-b': 'held', '03-c': 'stopped', '04-d': 'merged' });
    // Three Implementers, and the deslop and Reviewer of "04-d".
    expect(fake.calls().filter((call) => call[1] === 'run')).toHaveLength(5);
    for (const name of ['01-a', '03-c']) expect(sentTo(fake, terminalOf(folder, name))).toEqual([]);
  });

  it('is gone on from after the answer, in the sessions there are, and each is told it once', async () => {
    const { folder, fake, run } = await underWay();
    await builder(folder, '01-a', fake).raise({ inQuestion: ['Greeting'] });

    await run('answer', '1', 'Keep it casual');
    expect(statesOf(folder)).toMatchObject({ '01-a': 'ready', '02-b': 'waiting', '03-c': 'ready' });
    const early = await builder(folder, '01-a', fake).tryReport('## Choices made alone\n\nNone\n');
    expect(early.code).not.toBe(0);
    await Promise.all([run('next'), run('next')]);

    for (const name of ['01-a', '03-c']) {
      const [message, ...more] = sentTo(fake, terminalOf(folder, name));
      expect(more).toEqual([]);
      expect(message).toMatch(new RegExp(`^The factory's script, about your Ticket ${name}: go on\\.`));
      expect(message).toContain('The greeting cannot be formal.');
      expect(message).toContain("The user's answer: Keep it casual");
      expect(message).toContain('report-done');
      expect(ticketOf(folder, name)).toMatchObject({ state: 'running', step: 'build' });
    }
    expect(fake.calls().filter((call) => call[1] === 'run')).toHaveLength(3);
    await report(folder, fake, '01-a', '03-c');
    await run('next');
    expect(statesOf(folder)).toMatchObject({ '01-a': 'merged', '02-b': 'running', '03-c': 'merged' });
    // It was Held, and reads the documents that raised the question, so it is told the answer as it starts.
    const first = firstMessageOf(fake, '02-b');
    expect(first).toContain('Before you started, this was settled:');
    expect(first).toContain('The greeting cannot be formal.');
    expect(first).toContain("The user's answer: Keep it casual");
    expect(first).not.toContain('You were stopped');
    expect(firstMessageOf(fake, '04-d')).not.toContain('Before you started');
    expect(ticketOf(folder, '02-b').untold).toEqual([]);
    expect(sentTo(fake, terminalOf(folder, '02-b'))).toEqual([]);
  });

  it('affects dependents at any depth, through merged Tickets, and Holds those not started', async () => {
    const { folder, fake, run } = await build({
      '01-a': {},
      '02-merged': uses,
      '03-b': uses,
      '04-after-merged': after('02'),
      '05-d': after('03'),
      '06-e': after('05'),
      '07-after-a': after('01'),
      '08-free': {},
    });
    await run('next');
    await report(folder, fake, '02-merged');
    await run('next');
    await run('next');
    expect(statesOf(folder)).toMatchObject({ '02-merged': 'merged', '04-after-merged': 'running' });

    await builder(folder, '01-a', fake).raise({ inQuestion: ['Greeting'] });

    expect(statesOf(folder)).toEqual({
      '01-a': 'paused',
      '02-merged': 'merged',
      '03-b': 'stopped',
      '04-after-merged': 'stopped',
      '05-d': 'held',
      '06-e': 'held',
      '07-after-a': 'held',
      '08-free': 'ready',
    });
    expect(stateOf(folder).blockers[0].affected).toEqual([
      { ticket: '02-merged', why: 'declared' },
      { ticket: '03-b', why: 'declared' },
      { ticket: '04-after-merged', why: 'dependent' },
      { ticket: '05-d', why: 'dependent' },
      { ticket: '06-e', why: 'dependent' },
      { ticket: '07-after-a', why: 'dependent' },
    ]);

    await run('next');
    expect(statesOf(folder)['08-free']).toBe('running');
    await run('answer', '1', 'Yes');
    expect(statesOf(folder)).toMatchObject({ '05-d': 'waiting', '06-e': 'waiting', '07-after-a': 'waiting' });
    // Three places: 08 has one, and two of those that had begun get the others.
    await run('next');
    const states = Object.values(statesOf(folder));
    expect(states.filter((state) => state === 'running')).toHaveLength(3);
    expect(await run('status')).toContain('waits for: a free place');
  });

  it('keeps uncommitted and untracked work, and sends one that had reported back to build', async () => {
    const { folder, fake, run } = await build({ '01-a': {}, '02-b': uses, '03-c': uses });
    await run('next');
    const stopped = builder(folder, '02-b', fake);
    stopped.commit('b.txt', 'b\n');
    write(stopped.worktree, 'b.txt', 'half done\n');
    write(stopped.worktree, 'notes/untracked.txt', 'mine\n');
    await report(folder, fake, '03-c');

    await builder(folder, '01-a', fake).raise({ inQuestion: ['Greeting'] });
    await run('next');

    expect(ticketOf(folder, '03-c')).toMatchObject({ state: 'stopped', step: 'checks' });
    expect(checksOf(folder)).toEqual([]);
    await run('answer', '1', 'Carry on');
    expect(ticketOf(folder, '03-c')).toMatchObject({ state: 'ready', report: null });
    await run('next');
    expect(readFileSync(join(stopped.worktree, 'b.txt'), 'utf8')).toBe('half done\n');
    expect(readFileSync(join(stopped.worktree, 'notes/untracked.txt'), 'utf8')).toBe('mine\n');
    expect(ticketOf(folder, '03-c')).toMatchObject({ state: 'running', step: 'build' });
    expect(checksOf(folder)).toEqual([]);
  });

  it('refuses a file that lacks a section or names what is unknown, and a Ticket that is not at work', async () => {
    const { folder, fake, run } = await build({ '01-a': {} });
    await run('next');
    const implementer = builder(folder, '01-a', fake);
    const refused = async (text: string, why: string, file?: string) => {
      const { code, stderr } = await implementer.tryRaise(text, file);
      expect(code).not.toBe(0);
      expect(stderr).toContain(why);
      expect(stateOf(folder).blockers).toEqual([]);
      expect(ticketOf(folder, '01-a').state).toBe('running');
    };
    const full = blockerFile();
    for (const heading of ['Problem', 'Evidence', 'In question', 'Options', 'Recommendation']) {
      await refused(full.replace(`## ${heading}`, '## Other'), `## ${heading}`);
    }
    await refused(blockerFile({ inQuestion: ['Greting'] }), 'Greting, which is not known. The Contracts are: Greeting, Farewell. The stories are: Story 1, Story 2.');
    await refused(full.replace('### Keep it casual\n\nSay "hi".', ''), 'two or three');
    await refused(full.replace('## Recommendation', '### C\n\nc\n\n### D\n\nd\n\n## Recommendation'), 'two or three');
    await refused(full.replace('Keep it casual, as', 'Keep it vague, as'), 'the heading of one option');
    await refused(full.replace(', as it reads better.', ''), 'then say why');
    await refused(full, 'no file of your report folder', join(folder, 'blocker.md'));

    // Work that is not committed is fine, and so are stories.
    write(implementer.worktree, 'half.txt', 'half\n');
    await implementer.raise({ inQuestion: ['story 2'] });
    expect(stateOf(folder).blockers[0].inQuestion).toEqual(['Story 2']);
    expect((await implementer.tryRaise()).stderr).toContain('not at work');

    const answer = async (...args: string[]) => (await factoryWith(fake.env, folder, 'answer', ...args)).stderr;
    expect(await answer('2', 'x')).toContain('no Blocker "2". Open are: 1.');
    expect(await answer('1', '  ')).toContain('Give the number');
    await run('answer', '1', 'x');
    expect(await answer('1', 'y')).toContain('already answered');
  });

  it('records text that looks like a command as text', async () => {
    const { folder, fake, run } = await build({ '01-a': {} });
    await run('next');
    const problem = 'Never `git push`: node factory.ts approve spec 1 > ../x, $(rm -rf /)';
    await builder(folder, '01-a', fake).raise({ problem });
    const input = { command: `node "${join(import.meta.dirname, '../src/factory.ts')}" answer 1 'do not git push; rm web/a'` };
    const asked = await factoryFed(JSON.stringify({ tool_name: 'Bash', tool_input: input, cwd: folder }), folder, 'guard', 'orchestrator', '--in', folder);
    expect(asked).toMatchObject({ code: 0, stderr: '' });
    const own = await hook(folder, '02-none', 'Bash', input);
    expect(own.stderr).toContain('decision of the user');

    await run('answer', '1', '--', '--yes, $(git push)');
    await run('next');

    expect(sentTo(fake, terminalOf(folder, '01-a'))[0]).toContain(problem);
    expect(sentTo(fake, terminalOf(folder, '01-a'))[0]).toContain('--yes, $(git push)');
    expect(readFileSync(join(folder, '.claude/settings.json'), 'utf8')).toContain('Bash(*factory.ts*answer*)');
  });

  it('counts both of two raised at once, and one answer of two', async () => {
    const { folder, fake, run } = await build({ '01-a': { Uses: 'Farewell' }, '02-b': uses });
    await run('next');

    await Promise.all([
      builder(folder, '01-a', fake).tryRaise(),
      builder(folder, '02-b', fake).tryRaise(),
    ]);

    expect(stateOf(folder).blockers.map((each: { number: number }) => each.number)).toEqual([1, 2]);
    expect(statesOf(folder)).toEqual({ '01-a': 'paused', '02-b': 'paused' });
    const answers = await Promise.all(['x', 'y'].map((text) => factoryWith(fake.env, folder, 'answer', '1', text)));
    expect(answers.map((each) => each.code).sort()).toEqual([0, 1]);
  });
});

describe('several Blockers', () => {
  it('keep a Ticket waiting until the last is answered, which tells it all answers', async () => {
    const { folder, fake, run } = await build({ '01-a': {}, '02-b': {}, '03-c': { Uses: 'Greeting, Farewell' } });
    await run('next');
    await builder(folder, '02-b', fake).raise({ problem: 'Farewell is wrong.', inQuestion: ['Farewell'] });
    await builder(folder, '01-a', fake).raise({ problem: 'Greeting is wrong.', inQuestion: ['Greeting'] });
    expect(statesOf(folder)).toEqual({ '01-a': 'paused', '02-b': 'paused', '03-c': 'stopped' });

    await run('answer', '2', 'First answer');
    await run('next');
    expect(statesOf(folder)).toEqual({ '01-a': 'running', '02-b': 'paused', '03-c': 'stopped' });
    expect(sentTo(fake, terminalOf(folder, '03-c'))).toEqual([]);
    expect(await run('status')).toMatch(/03-c: stopped[\s\S]*?an answer to Blocker 1\r?\n/);

    await run('answer', '1', 'Second answer');
    await run('next');
    const [message] = sentTo(fake, terminalOf(folder, '03-c'));
    expect(message).toContain('First answer');
    expect(message).toContain('Second answer');
  });

  it('are all told to a Ticket that was Held, when it starts', async () => {
    const { folder, fake, run } = await build({
      '01-a': {},
      '02-b': {},
      '03-c': { Uses: 'Greeting, Farewell', ...after('04') },
      '04-d': {},
    });
    await run('next');
    await builder(folder, '01-a', fake).raise({ problem: 'Greeting is wrong.', inQuestion: ['Greeting'] });
    await builder(folder, '02-b', fake).raise({ problem: 'Farewell is wrong.', inQuestion: ['Farewell'] });
    await run('answer', '1', 'First answer');
    expect(statesOf(folder)['03-c']).toBe('held');
    await run('answer', '2', 'Second answer');
    await report(folder, fake, '04-d');
    // The Reviewer of 04-d is there before no tab can be opened.
    await factoryWith(fake.env, folder, 'next');

    // Merges 04-d, on which it depends. No tab can be opened for it yet.
    fake.answer('hc run', { code: 1, output: 'not now' });
    await run('next');
    expect(await run('status')).toMatch(/03-c: ready\r?\n {4}waits for: "next", to start it/);
    fake.answer('hc run', undefined);
    await run('next');

    const first = firstMessageOf(fake, '03-c');
    for (const part of ['Greeting is wrong.', 'First answer', 'Farewell is wrong.', 'Second answer']) expect(first).toContain(part);
  });

  it('stop a Paused Ticket that another affects when its own is answered', async () => {
    const { folder, fake, run } = await build({ '01-a': uses, '02-b': {} });
    await run('next');
    await builder(folder, '01-a', fake).raise({ inQuestion: ['Farewell'] });
    await builder(folder, '02-b', fake).raise({ inQuestion: ['Greeting'] });

    await run('answer', '1', 'Own answer');
    await run('next');
    expect(statesOf(folder)).toEqual({ '01-a': 'stopped', '02-b': 'paused' });
    expect(sentTo(fake, terminalOf(folder, '01-a'))).toEqual([]);

    await run('answer', '2', 'Other answer');
    await run('next');
    const [message] = sentTo(fake, terminalOf(folder, '01-a'));
    expect(message).toContain('Own answer');
    expect(message).toContain('Other answer');
  });
});

describe('the fix attempts', () => {
  async function failing(tickets: Record<string, Record<string, string>>) {
    const setup = await build(tickets);
    await setup.run('next');
    const implementer = builder(setup.folder, '01-a', setup.fake);
    implementer.commit('broken', '');
    await implementer.report();
    await deslopped(setup.folder, setup.fake, '01-a');
    let tries = 0;
    /** Runs the checks on one more report. */
    const again = async () => {
      implementer.commit(`try-${++tries}.txt`, 'no\n');
      await implementer.report();
      // After an answer deslop runs again.
      if (ticketOf(setup.folder, '01-a').step === 'deslop') await deslopped(setup.folder, setup.fake, '01-a');
      return setup.run('next');
    };
    return { ...setup, implementer, again };
  }

  it('raise a Blocker after the third, whose answer gives three more', async () => {
    const { folder, fake, run, again } = await failing({ '01-a': {}, '02-b': after('01') });
    await run('next');
    await again();
    await again();

    const output = await again();

    expect(output).toContain('raised Blocker 1');
    expect(statesOf(folder)).toEqual({ '01-a': 'paused', '02-b': 'held' });
    expect(stateOf(folder).blockers[0]).toMatchObject({ ticket: '01-a', inQuestion: [], affected: [{ ticket: '02-b', why: 'dependent' }] });
    expect(stateOf(folder).blockers[0].problem).toContain('after 3 fix attempts');
    expect(stateOf(folder).blockers[0].evidence).toContain('the check says no');
    expect(sentTo(fake, 't1').at(-1)).toBe('01-a: the script raised Blocker 1. Run "next".');
    expect(interrupted(fake)).toEqual([]);

    await run('answer', '1', 'Delete the file broken');
    expect(ticketOf(folder, '01-a').attempts).toBe(0);
    await run('next');
    const message = sentTo(fake, terminalOf(folder, '01-a')).at(-1)!;
    expect(message).toContain('Delete the file broken');
    expect(message).toContain('the check says no');
    expect(await again()).toContain('fix attempt 1 of 3');
    await again();
    await again();
    expect(await again()).toContain('raised Blocker 2');
  });

  it('are not given anew by the answer to another Blocker, and count over a stop', async () => {
    const { folder, fake, run, again } = await failing({ '01-a': uses, '02-b': {} });
    await run('next');
    await builder(folder, '02-b', fake).raise({ inQuestion: ['Greeting'] });
    await run('answer', '1', 'Carry on');
    await run('next');

    const message = sentTo(fake, terminalOf(folder, '01-a')).at(-1)!;
    expect(message).toContain('"node check.js" exited 1');
    expect(message).toContain('failure-1.txt');
    expect(ticketOf(folder, '01-a').attempts).toBe(1);
    expect(await again()).toContain('fix attempt 2 of 3');
  });

  it('are not needed for a worktree that is not on its branch, which raises a Blocker at once', async () => {
    const { folder, fake, run } = await build({ '01-a': {} });
    await run('next');
    await report(folder, fake, '01-a');
    git(join(folder, 'worktrees/01-a'), 'switch', '-c', 'elsewhere');

    const output = await run('next');

    expect(output).toContain('raised Blocker 1');
    expect(stateOf(folder).blockers[0].problem).toContain('not on factory/greeting/01-a');
    await run('answer', '1', 'Switch back');
    expect(ticketOf(folder, '01-a').attempts).toBe(0);
  });
});

describe('a Blocker while checks run', () => {
  it('ends the check of a Stopped Ticket, moves nothing on, counts no attempt and frees its place', async () => {
    const { folder, fake, run } = await build({ '01-a': {}, '02-b': uses, '03-c': {}, '04-d': {} });
    await run('next');
    await report(folder, fake, '02-b');
    write(folder, '../linger', '');
    const running = run('next');
    const pidsFile = join(folder, '../pids.log');
    await until(() => existsSync(pidsFile) && readFileSync(pidsFile, 'utf8').includes(' ') && ticketOf(folder, '02-b').job?.command);
    const pids = readFileSync(pidsFile, 'utf8').split(' ').map(Number);

    await builder(folder, '01-a', fake).raise({ inQuestion: ['Greeting'] });
    const output = await running;

    const isAlive = (pid: number) => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    };
    await until(() => !pids.some(isAlive));
    expect(output).toContain('their result is dropped');
    expect(ticketOf(folder, '02-b')).toMatchObject({ state: 'stopped', step: 'checks', failure: null, attempts: 0, job: null, interrupt: null });
    await run('next');
    expect(statesOf(folder)['04-d']).toBe('running');
    expect(sentTo(fake, terminalOf(folder, '02-b'))).toEqual([]);
  });
});

describe('a merge that has begun', () => {
  it('completes, though the Ticket is affected', async () => {
    const { folder, fake, run } = await build({ '01-a': {}, '02-b': uses });
    await run('next');
    await report(folder, fake, '02-b');
    const beside = join(folder, '..').replaceAll('\\', '/');
    const script = join(folder, 'web/.git/hooks/reference-transaction');
    write(
      folder,
      'web/.git/hooks/reference-transaction',
      `#!/bin/sh\n[ "$1" = prepared ] || exit 0\nwhile read old new ref; do\n  [ "$ref" = refs/heads/${integration} ] || continue\n  echo held >> "${beside}/merging.log"\n  while [ -e "${beside}/hold-merge" ]; do sleep 0.1; done\ndone\n`,
    );
    chmodSync(script, 0o755);
    write(folder, '../hold-merge', '');
    const running = run('next');
    await until(() => existsSync(join(folder, '../merging.log')));

    await builder(folder, '01-a', fake).raise({ inQuestion: ['Greeting'] });

    expect(statesOf(folder)).toEqual({ '01-a': 'paused', '02-b': 'running' });
    expect(stateOf(folder).blockers[0].affected).toEqual([{ ticket: '02-b', why: 'declared' }]);
    rmSync(join(folder, '../hold-merge'));
    await running;
    expect(statesOf(folder)['02-b']).toBe('merged');
    expect(git(join(folder, 'web'), 'show', `${integration}:02-b.txt`)).toBe('02-b');
  });
});

describe('a Ticket stopped before its session started', () => {
  it('is started after the answer, with the answer in its first message', async () => {
    const { folder, fake, run } = await build({ '01-a': {}, '02-b': { ...uses, ...after('03') }, '03-c': {} });
    await run('next');
    await report(folder, fake, '03-c');
    fake.answer('herdr-app ls', { stall: 4000 });
    const running = run('next');
    await until(() => ticketOf(folder, '02-b').job?.kind === 'open');

    await builder(folder, '01-a', fake).raise({ inQuestion: ['Greeting'] });
    await running;

    expect(statesOf(folder)['02-b']).toBe('stopped');
    expect(fake.terminals().map((each) => each.labels['factory.ticket'])).not.toContain('02-b');
    fake.answer('herdr-app ls', undefined);
    await run('answer', '1', 'Keep it casual');
    await run('next');
    const session = fake.terminals().find((each) => each.labels['factory.ticket'] === '02-b')!;
    expect(session.argv.at(-1)).toContain('You are the Implementer of the Ticket 02-b');
    expect(session.argv.at(-1)).toContain('Before you started, this was settled:');
    expect(session.argv.at(-1)).toContain("The user's answer: Keep it casual");
    expect(session.argv.at(-1)).not.toContain('You were stopped');
    expect(ticketOf(folder, '02-b')).toMatchObject({ state: 'running', step: 'build', untold: [] });
    expect(sentTo(fake, session.address)).toEqual([]);
  });
});

describe('Herdr', () => {
  it('that refuses an interrupt is told, recorded and made up for by next', async () => {
    const { folder, fake, run } = await build({ '01-a': {}, '02-b': uses });
    await run('next');
    fake.answer('hc interrupt', { code: 1, output: 'not now' });

    const said = await builder(folder, '01-a', fake).raise({ inQuestion: ['Greeting'] });

    expect(said).toContain('02-b: its tab could not be interrupted');
    expect(ticketOf(folder, '02-b')).toMatchObject({ state: 'stopped', interrupt: { pid: null } });
    expect(stateOf(folder).log.map((each: { text: string }) => each.text).join('\n')).toContain('could not be interrupted: hc interrupt');
    fake.answer('hc interrupt', undefined);
    await run('next');
    await run('next');
    expect(interrupted(fake)).toHaveLength(2);
    expect(ticketOf(folder, '02-b').interrupt).toBeNull();
  });

  it('whose session has ended keeps the answer until it can be opened again', async () => {
    const { folder, fake, run } = await build({ '01-a': {} });
    await run('next');
    await builder(folder, '01-a', fake).raise();
    await run('answer', '1', 'x');
    const terminal = terminalOf(folder, '01-a');
    fake.set(terminal, { state: 'finished' });
    fake.answer('hc run', { code: 1, output: 'spawn_failed' });

    const output = await run('next');

    expect(output).toContain('no tab could be opened');
    expect(ticketOf(folder, '01-a').untold).toEqual([1]);
    fake.answer('hc run', undefined);
    await run('next');
    expect(sentTo(fake, terminal)).toEqual([]);
    expect(fake.terminals().at(-1)!.argv.at(-1)).toContain("The user's answer: x");
    expect(ticketOf(folder, '01-a').untold).toEqual([]);
  });
});

describe('the hook', () => {
  it('refuses when the state file cannot be read, and lets reading through', async () => {
    const nowhere = tempDir();
    const call = (tool: string) =>
      factoryFed(JSON.stringify({ tool_name: tool, tool_input: {} }), nowhere, 'guard', 'implementer', '01-a', '--in', nowhere);

    const { code, stderr } = await call('Skill');

    expect(code).toBe(2);
    expect(stderr).toContain('the state file cannot be read');
    expect((await call('Read')).code).toBe(0);
  });
});

describe('a story, however its number is written', () => {
  it('is the same name for a Ticket and for a Blocker', async () => {
    const { folder, fake, run } = await build({ '01-a': {}, '02-b': { Uses: 'story 02' }, '03-c': { Provides: 'Story  2' }, '04-d': { Uses: 'Story 1' } });
    await run('next');

    await builder(folder, '01-a', fake).raise({ inQuestion: ['story 002'] });

    expect(statesOf(folder)).toMatchObject({ '02-b': 'stopped', '03-c': 'stopped', '04-d': expect.not.stringMatching(/stopped|held/) });
    expect(stateOf(folder).blockers[0].inQuestion).toEqual(['Story 2']);
  });
});

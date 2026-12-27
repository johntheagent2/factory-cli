import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { blockerFile, builder, built, checksOf, deslopped, reviewer } from './builds.ts';
import { commit, factory, factoryFed, factoryWith, git, stateFile, stateOf, write, type Herdr } from './support.ts';

const plugin = resolve(import.meta.dirname, '..');
const integration = 'factory/greeting/integration';
const name = '01-say-hello';

const ticketOf = (folder: string) => stateOf(folder).tickets[0];

/** A Build whose only Ticket is built, deslopped and checked, so that it is at review. */
async function atReview() {
  const setup = await built({ [name]: {} }, { reviews: 'by hand' });
  await setup.run('next');
  const implementer = builder(setup.folder, name, setup.fake);
  implementer.commit('hello.txt', 'hello\n');
  await implementer.report();
  await deslopped(setup.folder, setup.fake, name);
  const output = await setup.run('next');
  return { ...setup, output, implementer, review: reviewer(setup.folder, name, setup.fake), clone: join(setup.folder, 'web') };
}

/** What the script has sent to the session in this terminal. */
const sent = (fake: Herdr, terminal: string) =>
  fake
    .calls()
    .filter(([program, verb, to]) => program === 'hc' && verb === 'send' && to === terminal)
    .map((call) => call[3]!);

describe('a Ticket whose checks pass', () => {
  it('is read by a Reviewer in a tab of its own, and one with nothing to fix is merged', async () => {
    const { folder, fake, run, output, review, implementer, clone } = await atReview();

    expect(output).toContain(`${name}: running, step review`);
    expect(output).toContain('waits for: the end of its review');
    const session = fake.terminals()[2]!;
    expect(fake.tabs().at(-1)).toMatchObject({ name: `${name} reviewer`, terminals: [session.address] });
    expect(session.cwd).toBe(implementer.worktree);
    const after = (flag: string) => session.argv[session.argv.indexOf(flag) + 1];
    expect(after('--model')).toBe('opus');
    expect(after('--effort')).toBe('high');
    expect(after('--tools')).toBe('Read,Glob,Grep,Write,Bash,PowerShell,Skill,Agent');
    expect(after('--settings')).toBe(join(folder, `sessions/${name}-reviewer.json`));
    const message = session.argv.at(-1)!;
    for (const pointer of [
      `git diff ${integration}...HEAD`,
      join(folder, 'docs/spec.md'),
      join(folder, 'docs/design.md'),
      join(folder, `docs/issues/${name}.md`),
      join(review.reports, 'report.md'),
      `Report folder: ${review.reports}`,
      `node "${join(plugin, 'src/factory.ts')}" report-review`,
    ]) {
      expect(message).toContain(pointer);
    }

    await review.review({ notes: ['A shorter name'] });
    expect(sent(fake, 't101')).toEqual([]);
    const merged = await run('next');

    expect(merged).toContain(`${name}: merged`);
    expect(merged).toContain('review note: A shorter name: In hello.txt: A shorter name.');
    expect(await run('status')).toContain('review note: A shorter name');
    expect(git(clone, 'show', `${integration}:hello.txt`)).toBe('hello');
    expect(fake.tabs().map((tab) => tab.name)).toEqual(['1', 'web final review']);
    expect(ticketOf(folder).attempts).toBe(0);
  });
});

const script = join(plugin, 'src/factory.ts');
const answers = (...lines: string[]) => `Done.\n\n## Findings\n\n${lines.join('\n')}\n\n## Choices made alone\n\nNone\n`;

/** Has "next" bring the reported work through the checks to the Reviewer again. */
const again = (run: (...args: string[]) => Promise<string>) => run('next');

/** A commit on the integration branch, as the merge of another Ticket makes it. */
function onIntegration(folder: string, path: string, content: string) {
  const clone = join(folder, 'web');
  const other = join(folder, 'worktrees/other');
  git(clone, 'worktree', 'add', '--detach', other, integration);
  write(other, path, content);
  commit(other, `Add ${path}`);
  git(clone, 'branch', '-f', integration, git(other, 'rev-parse', 'HEAD'));
  git(clone, 'worktree', 'remove', '--force', other);
}

/** A Ticket whose first reading found two things to fix, which are with its Implementer. */
async function found() {
  const setup = await atReview();
  const output = await setup.review.tryReview({ mustFix: ['No greeting', 'No test'] });
  return { ...setup, handed: output };
}

describe('findings that must be fixed', () => {
  it('go to the Implementer in the command that hands them over, who answers each, and the same Reviewer reads the result', async () => {
    const { folder, fake, run, handed, implementer, review, clone } = await found();

    expect(handed.code).toBe(0);
    expect(handed.stdout).toContain('its findings are sent to its Implementer, as Fix round 1 of 2');
    const [message, ...more] = sent(fake, 't101');
    expect(more).toEqual([]);
    expect(message).toContain(`The factory's script, about your Ticket ${name}`);
    expect(message).toContain('Fix round 1 of 2');
    expect(message).toContain('1.1, 1.2');
    const file = join(review.reports, 'to-fix-1.md');
    expect(message).toContain(file);
    expect(readFileSync(file, 'utf8')).toContain('## 1.2: No test\n\nIn hello.txt: No test.');
    expect(ticketOf(folder)).toMatchObject({ step: 'build', attempts: 0, review: { rounds: 1, send: null } });

    const missing = await implementer.tryReport(answers('1.1: fixed, added it'));
    expect(missing.code).toBe(1);
    expect(missing.stderr).toContain('needs a line in "## Findings" for 1.2');
    const unchanged = await implementer.tryReport(answers('1.1: fixed, added it', '1.2: disputed, there is one'));
    expect(unchanged.stderr).toContain('1.1 is fixed, and there is no commit since the review');

    const before = git(implementer.worktree, 'rev-parse', '--short', 'HEAD');
    implementer.commit('greeting.txt', 'hello\n');
    await implementer.report(answers('1.1: fixed, added it', '1.2: disputed, there is one'));
    const output = await again(run);

    expect(output).toContain('its Reviewer reads again');
    expect(checksOf(folder)).toHaveLength(2);
    expect(fake.terminals()).toHaveLength(3);
    const [asked] = sent(fake, 't103');
    expect(asked).toContain(`The factory's script, about your Ticket ${name}: read again.`);
    expect(asked).toContain('Add greeting.txt');
    expect(asked).not.toContain(before);
    expect(asked).toContain('1.1: fixed, added it');
    expect(asked).toContain('1.2: disputed, there is one');

    const silent = await review.tryReview({ earlier: ['1.1: settled, it is there'] });
    expect(silent.code).toBe(1);
    expect(silent.stderr).toContain('what became of 1.2');
    await review.review({ earlier: ['1.1: settled, it is there', '1.2: settled, the reason holds'] });
    expect(await run('next')).toContain(`${name}: merged`);
    expect(git(clone, 'show', `${integration}:greeting.txt`)).toBe('hello');
  });

  it('may all be disputed without a new commit', async () => {
    const { run, implementer } = await found();

    await implementer.report(answers('1.1: disputed, no', '1.2: disputed, no'));

    expect(await again(run)).toContain('its Reviewer reads again');
  });

  it('are sent by "next" when they could not be sent, and never at a prompt', async () => {
    const { folder, fake, run, review } = await atReview();
    fake.set('t101', { status: { state: 'blocked', msg: 'permission' } });

    const handed = await review.tryReview({ mustFix: ['No greeting'] });

    expect(handed.code).toBe(0);
    expect(handed.stdout).toContain('its findings are not sent, as its session is at a prompt');
    expect(sent(fake, 't101')).toEqual([]);
    expect(ticketOf(folder)).toMatchObject({ step: 'build', job: null, review: { rounds: 0 } });
    expect(await run('status')).toContain('to send the findings to its Implementer');
    fake.set('t101', { status: { state: 'done' } });
    expect(await run('next')).toContain('Fix round 1 of 2');
    expect(sent(fake, 't101')).toHaveLength(1);
    expect(ticketOf(folder).review).toMatchObject({ rounds: 1, send: null });
  });
});

/** A Ticket whose findings are disputed, after two Fix rounds, and are left for the Orchestrator. */
async function left() {
  const setup = await found();
  const { run, implementer, review } = setup;
  await implementer.report(answers('1.1: disputed, no need', '1.2: disputed, no need'));
  await run('next');
  await review.review({ earlier: ['1.1: open, it is needed', '1.2: settled, fine'] });
  await implementer.report(answers('1.1: disputed, still no need'));
  await run('next');
  await review.review({ earlier: ['1.1: open, it is needed all the same'] });
  return setup;
}

describe('findings that are left after two Fix rounds', () => {
  it('are not sent, and wait for a judgement of the Orchestrator that "next" and "status" give the grounds for', async () => {
    const { folder, fake, run } = await left();

    expect(sent(fake, 't101')).toHaveLength(2);
    expect(ticketOf(folder)).toMatchObject({ state: 'running', step: 'review', review: { judge: true, rounds: 2 } });
    for (const output of [await run('next'), await run('status')]) {
      expect(output).toContain('waits for: your judgement');
      expect(output).toContain('1.1: No greeting');
      expect(output).toContain('the Implementer: disputed, still no need');
      expect(output).toContain('the Reviewer: open, it is needed all the same');
      expect(output).not.toContain('1.2: No test');
    }
    expect(sent(fake, 't103')).toHaveLength(2);
  });

  it('can be accepted with a reason, which is logged and shown, and the Ticket is merged', async () => {
    const { folder, run } = await left();

    expect((await factory(folder, 'accept-review', name)).stderr).toContain('why each open finding can stay');
    await run('accept-review', name, 'The greeting is in the header.');
    const output = await run('next');

    expect(output).toContain(`${name}: merged`);
    expect(output).toContain('review accepted by the Orchestrator: The greeting is in the header.');
    expect(stateOf(folder).log.map((entry: { text: string }) => entry.text)).toContain(
      `accept-review ${name}: 1.1 accepted: The greeting is in the header.`,
    );
  });

  it('can be put to the user as a Blocker, whose answer gives two new Fix rounds and reaches both', async () => {
    const { folder, fake, run, implementer, review } = await left();

    expect(await run('escalate-review', name)).toContain('Blocker 1 is raised');

    const shown = await run('blocker', '1');
    expect(shown).toContain('it is needed all the same');
    expect(shown).toContain('still no need');
    expect(shown).toContain('### Fix as you say');
    expect(shown).toContain('### Accept as it is');
    expect(shown).toContain('## In question\nNone');
    expect(ticketOf(folder)).toMatchObject({ state: 'paused', step: 'review' });
    expect((await factory(folder, 'accept-review', name, 'late')).stderr).toContain('wait for a judgement');

    await run('answer', '1', 'Fix as you say');
    await run('next');
    const told = sent(fake, 't101').at(-1)!;
    expect(told).toContain("The user's answer: Fix as you say");
    expect(told).toContain(join(review.reports, 'to-fix-3.md'));
    expect((await implementer.tryReport(answers())).stderr).toContain('for 1.1');
    implementer.commit('greeting.txt', 'hello\n');
    await implementer.report(answers('1.1: fixed, added'));
    await deslopped(folder, fake, name);
    await run('next');
    expect(sent(fake, 't103').at(-1)).toContain("The user's answer: Fix as you say");

    await review.review({ mustFix: ['A typo'], earlier: ['1.1: settled, there now'] });
    expect(sent(fake, 't101').at(-1)).toContain('Fix round 1 of 2');
  });
});

describe('an escalated review that an Amendment settles', () => {
  it('gets two new Fix rounds, and the Reviewer is told what changed', async () => {
    const { folder, fake, run, implementer } = await left();
    await run('escalate-review', name);
    await run('draft-amendment', '1');
    const draft = join(folder, 'drafts/blocker-1/docs/spec.md');
    writeFileSync(draft, `${readFileSync(draft, 'utf8')}\nThe greeting is in the header.\n`);
    const fingerprint = /Fingerprint: (\w+)/.exec(await run('propose-amendment', '1'))![1]!;

    await run('approve', 'amendment', '1', fingerprint, 'Say where it is');

    expect(ticketOf(folder).review.rounds).toBe(0);
    await run('next');
    implementer.commit('greeting.txt', 'hello\n');
    await implementer.report(answers('1.1: fixed, added'));
    await deslopped(folder, fake, name);
    await run('next');
    const asked = sent(fake, 't103').at(-1)!;
    expect(asked).toContain("The user's answer: Say where it is");
    expect(asked).toContain(join(folder, 'docs/spec.md'));
    expect(asked).toContain('The documents were changed');
  });
});

describe('a review that cannot be taken', () => {
  it('is refused when the worktree has changes, when it moved, when the file says too little and when none is expected', async () => {
    const { folder, review, implementer } = await atReview();

    write(implementer.worktree, 'stray.txt', 'x');
    expect((await review.tryReview()).stderr).toContain('The worktree has changes');
    rmSync(join(implementer.worktree, 'stray.txt'));
    implementer.commit('late.txt', 'late\n');
    expect((await review.tryReview()).stderr).toContain('moved since your reading began');
    expect((await review.tryReview('## Must fix\n\n## Notes\n\nNone\n')).stderr).toContain('needs a section "## Must fix"');
    expect((await implementer.tryReport('Done.\n\n## Choices made alone\n\nNone\n')).stderr).toContain('No report is expected');
    await review.review();
    expect((await review.tryReview()).stderr).toContain('No review is expected');
    expect(ticketOf(folder).step).toBe('merge');
  });
});

describe('whatever the Implementer does after the review began', () => {
  it('goes to the same Reviewer again, but not a merge of the integration branch that passes the checks', async () => {
    const { folder, fake, run, review, implementer } = await atReview();
    await review.review();
    onIntegration(folder, 'other.txt', 'other\n');

    const output = await run('next');

    expect(output).toContain(`${name}: merged`);
    expect(checksOf(folder)).toHaveLength(2);
    expect(sent(fake, 't103')).toEqual([]);
  });

  it('also when it is the fix of a conflict', async () => {
    const { folder, fake, run, review, implementer } = await atReview();
    await review.review();
    onIntegration(folder, 'hello.txt', 'other\n');
    expect(await run('next')).toContain('fix attempt 1 of 3');
    expect(() => git(implementer.worktree, 'merge', integration)).toThrow();
    implementer.commit('hello.txt', 'hello other\n');
    await implementer.report();

    expect(await run('next')).toContain('its Reviewer reads again');

    expect(sent(fake, 't103')[0]).toContain('Add hello.txt');
    await review.review();
    expect(await run('next')).toContain(`${name}: merged`);
  });

  it("also when deslop's commits are dropped", async () => {
    const { folder, fake, run, review, implementer } = await atReview();
    const state = stateOf(folder);
    // A deslop that runs again is played by the state it leaves: its commit is in the branch and was reviewed.
    implementer.commit('broken-later.txt', 'x');
    const before = git(implementer.worktree, 'rev-parse', 'HEAD~1');
    const after = git(implementer.worktree, 'rev-parse', 'HEAD');
    Object.assign(state.tickets[0].deslop, { outcome: 'kept', before, after });
    Object.assign(state.tickets[0], { step: 'checks' });
    state.tickets[0].review.due = false;
    state.tickets[0].review.reading = null;
    writeFileSync(stateFile(folder), JSON.stringify(state));
    write(folder, '../fail', '');

    await run('next');

    expect(ticketOf(folder).review.due).toBe(true);
  });
});

describe('a document that is not approved as it is', () => {
  it('has no Reviewer asked', async () => {
    const { folder, fake, run } = await built({ [name]: {} }, { reviews: 'by hand' });
    await run('next');
    const implementer = builder(folder, name, fake);
    implementer.commit('hello.txt', 'hello\n');
    await implementer.report();
    await deslopped(folder, fake, name);
    write(folder, 'docs/spec.md', `${readFileSync(join(folder, 'docs/spec.md'), 'utf8')}\nMore.\n`);

    const output = await run('next');

    expect(output).toContain('waits for: the documents to be approved as they are');
    expect(ticketOf(folder)).toMatchObject({ step: 'review', review: null });
    expect(fake.terminals()).toHaveLength(2);
  });
});

describe('a Blocker while a Ticket is at review', () => {
  it('may lead to starting the Ticket over, which has no review then and gets a new Reviewer', async () => {
    const { folder, fake, run, review } = await atReview();
    write(review.reports, 'blocker.md', blockerFile());
    await factoryWith(fake.env, review.worktree, 'raise-blocker', join(review.reports, 'blocker.md'));

    await run('start-over', name);

    expect(ticketOf(folder)).toMatchObject({ state: 'paused', step: 'build', review: null });
    expect(ticketOf(folder).sessions.reviewer).toBeUndefined();
    expect(fake.terminals()[2]!.state).toBe('finished');
    await run('answer', '1', 'Keep it');
    await run('next');
    const implementer = builder(folder, name, fake);
    implementer.commit('hello.txt', 'hello\n');
    await implementer.report();
    await deslopped(folder, fake, name);
    await run('next');
    const reviewers = fake.terminals().filter((each) => each.labels['factory.role'] === 'reviewer');
    expect(reviewers).toHaveLength(2);
    expect(reviewers[1]!.argv.at(-1)).toContain(`You are the Reviewer of the Ticket ${name}`);
  });

  it('may be raised by the Reviewer, and after the answer the Ticket goes on at build and is read again', async () => {
    const { folder, fake, run, implementer, review } = await atReview();
    write(review.reports, 'blocker.md', blockerFile({ problem: 'The greeting breaks callers.' }));
    const as = (role: string) =>
      factoryWith({ ...fake.env, FACTORY_ROLE: role }, review.worktree, 'raise-blocker', join(review.reports, 'blocker.md'));
    expect((await as('implementer')).stderr).toContain('not at work');

    expect((await as('reviewer')).code).toBe(0);

    expect(sent(fake, 't1').at(-1)).toContain('its Reviewer raised Blocker 1');
    expect(ticketOf(folder)).toMatchObject({ state: 'paused', step: 'review', review: { reading: null } });
    expect((await review.tryReview()).stderr).toContain('No review is expected');
    await run('answer', '1', 'Keep it');
    await run('next');
    expect(sent(fake, 't101').at(-1)).toContain('raised by your Reviewer');
    expect(ticketOf(folder)).toMatchObject({ state: 'running', step: 'build' });
    await implementer.report();
    await deslopped(folder, fake, name);
    await run('next');
    const asked = sent(fake, 't103').at(-1)!;
    expect(asked).toContain('Your reading does not count');
    expect(asked).toContain(`blocker <number>`);
    await review.review();
    expect(await run('next')).toContain(`${name}: merged`);
  });

  it("of another Ticket stops it, and interrupts the Reviewer's tab too", async () => {
    const other = '02-say-bye';
    const { folder, fake, run } = await built(
      { [name]: { uses: 'Greeter' }, [other]: { uses: 'Greeter' } },
      { reviews: 'by hand', contracts: ['Greeter'] },
    );
    await run('next');
    const first = builder(folder, name, fake);
    first.commit('hello.txt', 'hello\n');
    await first.report();
    await deslopped(folder, fake, name);
    await run('next');
    const session = stateOf(folder).tickets[0].sessions.reviewer.terminal;

    await builder(folder, other, fake).raise({ inQuestion: ['Greeter'] });

    expect(ticketOf(folder)).toMatchObject({ state: 'stopped', step: 'review', review: { reading: null }, interrupt: null });
    const interrupted = fake.calls().filter((call) => call[1] === 'interrupt').map((call) => call[2]);
    expect(interrupted).toEqual(['t101', session]);
    expect((await reviewer(folder, name, fake).tryReview()).stderr).toContain('No review is expected');
  });
});

describe('the Reviewer', () => {
  const guard = (folder: string, role: string, command: string) =>
    factoryFed(
      JSON.stringify({ tool_name: 'Bash', tool_input: { command: `node "${script}" ${command}` }, cwd: join(folder, 'worktrees', name) }),
      folder,
      ...['guard', role, ...(role === 'orchestrator' ? [] : [name]), '--in', folder],
    );

  it('alone hands over a review, and no other command that does, and only the Orchestrator judges one', async () => {
    const { folder } = await atReview();
    for (const [role, command, code] of [
      ['reviewer', 'report-review review.md', 0],
      ['reviewer', 'raise-blocker blocker.md', 0],
      ['reviewer', 'report-done report.md', 2],
      ['reviewer', 'deslop-done', 2],
      ['reviewer', 'accept-review 01 x', 2],
      ['implementer', 'report-review review.md', 2],
      ['implementer', 'escalate-review 01', 2],
      ['deslop', 'report-review review.md', 2],
      ['deslop', 'accept-review 01 x', 2],
      ['orchestrator', 'report-review review.md', 2],
      ['orchestrator', 'accept-review 01 x', 0],
      ['orchestrator', 'escalate-review 01', 0],
    ] as const) {
      expect((await guard(folder, role, command)).code, `${role}: ${command}`).toBe(code);
    }
  });

  it('is named when its turn ends without a review, and when its session has ended', async () => {
    const { folder, fake, run, review } = await atReview();
    const settings = JSON.parse(readFileSync(join(folder, `sessions/${name}-reviewer.json`), 'utf8'));
    const hook = settings.hooks.Stop[0].hooks[0];
    expect(hook.args).toEqual([script, 'turn-ended', 'reviewer', name, '--in', folder]);
    const ended = () => factoryWith(fake.env, folder, ...hook.args.slice(1));

    await ended();
    expect(sent(fake, 't1').at(-1)).toContain('its Reviewer ended its turn without "report-review"');
    fake.set('t103', { state: 'finished' });
    expect(await run('status')).toContain('session: has ended without "report-review"');

    fake.set('t103', { state: 'live' });
    await review.review();
    const lines = sent(fake, 't1').length;
    await ended();
    expect(sent(fake, 't1')).toHaveLength(lines);
  });
});

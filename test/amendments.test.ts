/** Changing the approved design with an Amendment, and starting a Ticket over. The factory's cases, at the command line. */
import { chmodSync, existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import { builder, built, deslopped, deslopper, reviewer } from './builds.ts';
import { design, spec, ticket } from './documents.ts';
import { factoryFed, factoryWith, git, startFactoryWith, stateOf, write, type Herdr } from './support.ts';

const contracts = ['Greeting', 'Farewell'];
const uses = { Uses: 'greeting' };
const after = (names: string) => ({ 'Blocked by': names });
const build = (tickets: Record<string, Record<string, string>>) => built(tickets, { contracts });

/** The design of these Tests' Features, where "Greeting" holds this text too. */
const changed = (greeting = 'It is casual.', farewell = '') =>
  design(
    contracts.map((name) => `### ${name}\n\nExists in: web, contracts.txt\n\n${name === 'Greeting' ? greeting : farewell}\n`).join('\n'),
  );

const ticketOf = (folder: string, name: string) => stateOf(folder).tickets.find((each: { name: string }) => each.name === name);
const statesOf = (folder: string) =>
  Object.fromEntries(stateOf(folder).tickets.map((each: { name: string; state: string }) => [each.name, each.state]));
const terminalOf = (folder: string, name: string): string => ticketOf(folder, name).sessions.implementer.terminal;
const sentTo = (fake: Herdr, terminal: string) =>
  fake
    .calls()
    .filter(([program, verb, to]) => program === 'hc' && verb === 'send' && to === terminal)
    .map((call) => call[3]!);
const interrupted = (fake: Herdr) => fake.calls().filter((call) => call[1] === 'interrupt').map((call) => call[2]);
const messagesOf = (fake: Herdr, name: string) => fake.terminals().filter((each) => each.labels['factory.ticket'] === name).map((each) => each.argv.at(-1)!);

const draftDocs = (folder: string, number = 1) => join(folder, 'drafts', `blocker-${number}`);
const draft = (folder: string, path: string, content: string, number = 1) => write(draftDocs(folder, number), path, content);
const head = (folder: string) => git(folder, 'rev-parse', 'HEAD');
const committed = (folder: string) => git(folder, 'show', '--name-only', '--format=', 'HEAD').split('\n').filter(Boolean);

/** Plays the Implementers and then the deslops, so that the checks come next. */
async function report(folder: string, fake: Herdr, ...names: string[]) {
  for (const name of names) {
    const implementer = builder(folder, name, fake);
    implementer.commit(`${name}.txt`, `${name}\n`);
    await implementer.report();
  }
  await deslopped(folder, fake, ...names);
}

type Run = (...args: string[]) => Promise<string>;

const refused = async (folder: string, fake: Herdr, ...args: string[]) => {
  const { code, stderr } = await factoryWith(fake.env, folder, ...args);
  expect(code, args.join(' ')).not.toBe(0);
  return stderr;
};

const propose = async (run: Run, number = '1') => /Fingerprint: (\w+)/.exec(await run('propose-amendment', number))![1]!;

/** "01-a" raises it, "02-b" uses the Contract and waits for it, "03-c" runs, "04-d" runs and depends on "03-c" not. */
async function raised(tickets: Record<string, Record<string, string>> = { '01-a': {}, '02-b': { ...uses, ...after('01') }, '03-c': uses, '04-d': {} }, inQuestion: string[] = []) {
  const setup = await build(tickets);
  await setup.run('next');
  await builder(setup.folder, '01-a', setup.fake).raise({ inQuestion });
  await setup.run('draft-amendment', '1');
  return setup;
}

describe('draft-amendment', () => {
  it('copies the approved documents apart from them, where git ignores them, and leaves a draft as it is', async () => {
    const { folder, run } = await raised();
    const root = draftDocs(folder);

    expect(readFileSync(join(root, 'docs/spec.md'), 'utf8')).toBe(spec);
    expect(readFileSync(join(root, 'docs/issues/02-b.md'), 'utf8')).toContain('**Uses:** greeting');
    expect(git(folder, 'status', '--porcelain', '-uall')).toBe('');

    draft(folder, 'docs/design.md', changed());
    expect(await run('draft-amendment', '1')).toContain(join(root, 'docs'));
    expect(readFileSync(join(root, 'docs/design.md'), 'utf8')).toBe(changed());
    // The draft counts for nothing, so the Build goes on.
    expect(await run('status')).not.toContain('Nothing starts or merges');
  });

  it('keeps "answer" from the Blocker until the draft is rejected', async () => {
    const { folder, fake, run } = await raised();

    expect(await refused(folder, fake, 'answer', '1', 'x')).toContain('reject-amendment 1');
    await run('reject-amendment', '1');
    expect(existsSync(draftDocs(folder))).toBe(false);
    await run('answer', '1', 'x');
    expect(await refused(folder, fake, 'draft-amendment', '1')).toContain('settled already');
  });
});

describe('propose-amendment', () => {
  it('shows the exact difference, and stops the Tickets that declare a changed Contract the Blocker did not name', async () => {
    const { folder, fake, run } = await raised();
    expect(statesOf(folder)).toEqual({ '01-a': 'paused', '02-b': 'held', '03-c': 'running', '04-d': 'running' });
    draft(folder, 'docs/design.md', changed());
    draft(folder, 'docs/issues/05-e.md', ticket(after('01')));
    const before = head(folder);

    const said = await run('propose-amendment', '1');

    expect(said).toContain('changed: docs/design.md');
    expect(said).toContain('+It is casual.');
    expect(said).toContain('added: docs/issues/05-e.md');
    expect(said).toContain('+**Blocked by:** 01');
    expect(said).toContain("approve amendment 1");
    expect(statesOf(folder)).toEqual({ '01-a': 'paused', '02-b': 'held', '03-c': 'stopped', '04-d': 'running' });
    expect(interrupted(fake)).toEqual([terminalOf(folder, '03-c')]);
    expect(stateOf(folder).blockers[0].affected).toContainEqual({ ticket: '03-c', why: 'declared' });
    expect(head(folder)).toBe(before);
    expect(readFileSync(join(folder, 'docs/design.md'), 'utf8')).not.toContain('casual');
    await run('next');
    expect(sentTo(fake, terminalOf(folder, '03-c'))).toEqual([]);
    expect(await run('blocker', '1')).toContain('03-c: stopped, as it declares');
  });

  it('frees those that a new proposal no longer touches, or a rejection, and tells them to go on', async () => {
    const { folder, fake, run } = await raised({ '01-a': {}, '02-b': uses, '03-c': { Uses: 'Farewell' }, '04-d': { ...uses, ...after('01') } });
    draft(folder, 'docs/design.md', changed());
    await run('propose-amendment', '1');
    expect(statesOf(folder)).toMatchObject({ '02-b': 'stopped', '03-c': 'running', '04-d': 'held' });

    draft(folder, 'docs/design.md', changed('', 'It waves.'));
    await run('propose-amendment', '1');
    expect(statesOf(folder)).toMatchObject({ '02-b': 'ready', '03-c': 'stopped', '04-d': 'held' });
    await run('next');
    const [first] = sentTo(fake, terminalOf(folder, '02-b'));
    expect(first).toContain('Nothing keeps you stopped');
    expect(first).toContain('does not touch your Ticket');
    expect(first).toContain('report-done');

    await run('reject-amendment', '1');
    expect(statesOf(folder)).toEqual({ '01-a': 'paused', '02-b': 'running', '03-c': 'ready', '04-d': 'held' });
    expect(stateOf(folder).blockers[0]).toMatchObject({ settled: null, affected: [{ ticket: '04-d', why: 'dependent' }] });
    await run('next');
    expect(sentTo(fake, terminalOf(folder, '03-c'))).toHaveLength(1);
    expect(await refused(folder, fake, 'approve', 'amendment', '1', 'abc', 'x')).toContain('No Amendment is drafted');
  });

  it('stops the Tickets whose own file or story changes, and names merged ones that declare what changes', async () => {
    const setup = await build({ '01-a': {}, '02-b': { Provides: 'Story 1' }, '03-c': {}, '04-d': { Uses: 'Story 2' }, '05-e': after('03') });
    const { folder, fake, run } = setup;
    await run('next');
    await report(folder, fake, '02-b');
    await run('next');
    await run('next');
    await builder(folder, '01-a', fake).raise();
    await run('draft-amendment', '1');
    draft(folder, 'docs/spec.md', spec.replace('I want a greeting.', 'I want a loud greeting.').replace('I want a wave.', 'I want a big wave.'));
    draft(folder, 'docs/issues/03-c.md', `${ticket()}\nMore.\n`);

    const said = await run('propose-amendment', '1');

    expect(statesOf(folder)).toEqual({ '01-a': 'paused', '02-b': 'merged', '03-c': 'stopped', '04-d': 'stopped', '05-e': 'held' });
    expect(said).toContain('02-b is merged or being merged, and declares something the draft changes');
  });

  it('refuses a draft that cannot be built, naming all that is wrong, and changes nothing', async () => {
    const { folder, fake, run } = await build({ '01-a': {}, '02-b': {}, '03-c': {} });
    await run('next');
    await report(folder, fake, '02-b');
    await run('next');
    await run('next');
    await builder(folder, '01-a', fake).raise();
    expect(await refused(folder, fake, 'propose-amendment', '1')).toContain('draft-amendment 1');
    await run('draft-amendment', '1');
    expect(await refused(folder, fake, 'propose-amendment', '1')).toContain('changes nothing');

    draft(folder, 'docs/design.md', '# Design\n\n## Contracts\n\nNone\n');
    draft(folder, 'docs/issues/02-b.md', `${ticket()}\nMore.\n`);
    rmSync(join(draftDocs(folder), 'docs/issues/03-c.md'));
    draft(folder, 'docs/issues/04-d.md', ticket({ Repo: 'library' }));
    draft(folder, 'docs/issues/05-e.md', ticket(uses));
    const before = stateOf(folder);

    const said = await refused(folder, fake, 'propose-amendment', '1');

    for (const part of [
      '## Breaking changes',
      'removes or renames the Ticket 03-c',
      'changes the Ticket 02-b',
      'names the repo library',
      'Ticket 05-e names greeting',
    ]) {
      expect(said).toContain(part);
    }
    expect(stateOf(folder)).toEqual(before);
  });

  it('refuses a begun Ticket moved to another repo, and a Ticket for a repo that may not change', async () => {
    const { folder, fake, run } = await built({ '01-a': {} }, { repos: ['web', 'library'] });
    await run('next');
    await builder(folder, '01-a', fake).raise();
    await run('draft-amendment', '1');
    draft(folder, 'docs/issues/01-a.md', ticket({ Repo: 'library' }));

    expect(await refused(folder, fake, 'propose-amendment', '1')).toContain('moves the Ticket 01-a, which has begun');
  });

  it('refuses a draft that another Amendment has overtaken, until it is brought in', async () => {
    const { folder, fake, run } = await build({ '01-a': {}, '02-b': {} });
    await run('next');
    await builder(folder, '01-a', fake).raise();
    await builder(folder, '02-b', fake).raise();
    await run('draft-amendment', '1');
    await run('draft-amendment', '2');
    draft(folder, 'docs/design.md', changed('It is casual.'), 1);
    draft(folder, 'docs/spec.md', `${spec}\nMore.\n`, 2);
    await run('approve', 'amendment', '1', await propose(run), 'First');

    const said = await refused(folder, fake, 'propose-amendment', '2');
    expect(said).toContain('docs/design.md');
    expect(said).toContain('git -C');
    expect(await refused(folder, fake, 'propose-amendment', '2')).toContain('amended since');

    draft(folder, 'docs/design.md', changed('It is casual.'), 2);
    await run('approve', 'amendment', '2', await propose(run, '2'), 'Second');
    expect(committed(folder)).toEqual(['docs/spec.md']);
    expect(readFileSync(join(folder, 'docs/design.md'), 'utf8')).toBe(changed('It is casual.'));
  });
});

describe('approve amendment', () => {
  it('first commits the glossary, the ADRs and the research notes as they are', async () => {
    const { folder, run } = await raised();
    draft(folder, 'docs/design.md', changed('It is formal.'));
    write(folder, 'docs/adr/0001-formal.md', 'Formal.\n');

    await run('approve', 'amendment', '1', await propose(run), 'Formal');

    expect(committed(folder)).toEqual(['docs/design.md']);
    expect(git(folder, 'show', '--name-only', '--format=', 'HEAD~1')).toBe('docs/adr/0001-formal.md');
  });

  it('commits just the change, approves the Baseline as a whole and tells each that waited what changed', async () => {
    const { folder, fake, run } = await raised();
    draft(folder, 'docs/design.md', changed());
    draft(folder, 'docs/issues/05-e.md', ticket());
    draft(folder, 'docs/issues/03-c.md', ticket({ ...uses, ...after('05') }));
    const fingerprint = await propose(run);
    write(folder, 'docs/other.md', 'other\n');

    const said = await run('approve', 'amendment', '1', fingerprint, 'Be casual');

    expect(said).toContain('docs/design.md');
    expect(committed(folder).sort()).toEqual(['docs/design.md', 'docs/issues/03-c.md', 'docs/issues/05-e.md']);
    expect(git(folder, 'status', '--porcelain', '-uall')).toBe('?? docs/other.md');
    expect(existsSync(draftDocs(folder))).toBe(false);
    const status = await run('status');
    expect(status).not.toContain('Nothing starts or merges');
    for (const kind of ['spec', 'design', 'breakdown']) expect(stateOf(folder).approvals[kind].commit).toBe(head(folder));
    expect(stateOf(folder).blockers[0].settled).toMatchObject({ how: 'amendment', answer: 'Be casual' });
    expect(ticketOf(folder, '03-c')).toMatchObject({ state: 'waiting', dependencies: ['05-e'] });
    expect(statesOf(folder)).toMatchObject({ '01-a': 'ready', '05-e': 'ready' });
    expect(await refused(folder, fake, 'approve', 'amendment', '1', fingerprint, 'x')).toContain('settled already');

    await run('next');
    const [message] = sentTo(fake, terminalOf(folder, '01-a'));
    expect(message).toContain("The user's answer: Be casual");
    expect(message).toContain(join(folder, 'docs/design.md'));
    expect(message).toContain(join(folder, 'docs/issues/05-e.md'));
    expect(message).not.toContain('unchanged');
    expect(message).toContain('Read these again:');
    expect(ticketOf(folder, '01-a')).toMatchObject({ state: 'running', step: 'build' });
    expect(sentTo(fake, terminalOf(folder, '03-c'))).toEqual([]);

    await run('next');
    expect(statesOf(folder)['02-b']).toBe('waiting');
    await report(folder, fake, '05-e', '01-a');
    await run('next');
    await run('next');
    expect(statesOf(folder)).toMatchObject({ '05-e': 'merged', '01-a': 'merged', '02-b': 'running', '03-c': 'running' });
    expect(sentTo(fake, terminalOf(folder, '03-c'))[0]).toContain('docs');
    // Held until then, so it is told as it starts.
    const [first] = messagesOf(fake, '02-b');
    expect(first).toContain('Before you started, this was settled:');
    expect(first).toContain(join(folder, 'docs/design.md'));
    expect(first).not.toContain('unchanged');
    expect(first).toContain('These documents were changed:');
    expect(first).not.toContain('again:');
  });

  it('builds a new Ticket that repairs merged work, and Holds one that another Blocker affects', async () => {
    const { folder, fake, run } = await build({ '01-a': {}, '02-b': uses, '03-c': {} });
    await run('next');
    await report(folder, fake, '02-b');
    await run('next');
    await run('next');
    await builder(folder, '01-a', fake).raise({ inQuestion: ['Greeting'] });
    await builder(folder, '03-c', fake).raise({ inQuestion: ['Farewell'] });
    await run('draft-amendment', '1');
    draft(folder, 'docs/issues/04-repair.md', ticket({ ...uses, ...after('02') }));
    draft(folder, 'docs/issues/05-wave.md', ticket({ Uses: 'Farewell' }));

    await run('approve', 'amendment', '1', await propose(run), 'Repair it');

    expect(statesOf(folder)).toMatchObject({ '02-b': 'merged', '04-repair': 'ready', '05-wave': 'held' });
    await run('next');
    expect(statesOf(folder)['04-repair']).toBe('running');
    await run('answer', '2', 'Wave');
    // All three places are taken until the others have merged.
    await run('next');
    await report(folder, fake, '01-a', '03-c', '04-repair');
    await run('next');
    await run('next');
    const [first] = messagesOf(fake, '05-wave');
    expect(first).toContain("The user's answer: Wave");
    expect(first).toContain('unchanged');
  });

  it('refuses what was not proposed, and documents that somebody else changed', async () => {
    const { folder, fake, run } = await raised();
    draft(folder, 'docs/design.md', changed());
    expect(await refused(folder, fake, 'approve', 'amendment', '1', 'abc', 'x')).toContain('not what was proposed');
    const fingerprint = await propose(run);
    draft(folder, 'docs/design.md', changed('It is formal.'));
    expect(await refused(folder, fake, 'approve', 'amendment', '1', fingerprint, 'x')).toContain('not what was proposed');
    draft(folder, 'docs/design.md', changed());
    write(folder, 'docs/spec.md', `${spec}\nMine.\n`);
    const before = head(folder);

    const said = await refused(folder, fake, 'approve', 'amendment', '1', fingerprint, 'x');

    expect(said).toContain('docs/spec.md is not as it was approved');
    expect(head(folder)).toBe(before);
    expect(stateOf(folder).blockers[0].settled).toBeNull();
  });

  it('is made good by running it again when it was ended between the commit and the state', async () => {
    const { folder, fake, run } = await raised();
    draft(folder, 'docs/design.md', changed());
    const fingerprint = await propose(run);
    const beside = join(folder, '..').replaceAll('\\', '/');
    write(folder, '.git/hooks/post-commit', `#!/bin/sh\necho made >> "${beside}/committed.log"\nwhile [ -e "${beside}/hold-commit" ]; do sleep 0.1; done\n`);
    chmodSync(join(folder, '.git/hooks/post-commit'), 0o755);
    write(folder, '../hold-commit', '');
    const running = startFactoryWith(fake.env, folder, 'approve', 'amendment', '1', fingerprint, 'Be casual');
    const ended = new Promise((done) => running.on('exit', done));
    while (!existsSync(join(folder, '../committed.log'))) await delay(50);
    running.kill('SIGKILL');
    await ended;
    rmSync(join(folder, '../hold-commit'));
    const commit = head(folder);
    expect(stateOf(folder).blockers[0].settled).toBeNull();

    await run('approve', 'amendment', '1', fingerprint, 'Be casual');

    expect(head(folder)).toBe(commit);
    expect(stateOf(folder).approvals.design.commit).toBe(commit);
    expect(stateOf(folder).blockers[0].settled).toMatchObject({ how: 'amendment', changed: ['docs/design.md'] });
    expect(await run('status')).not.toContain('Nothing starts or merges');
  });

  it('leaves a document that is changed in any other way stopping starts and merges', async () => {
    const { folder, fake, run } = await raised({ '01-a': {}, '02-b': {} });
    draft(folder, 'docs/design.md', changed());
    await run('approve', 'amendment', '1', await propose(run), 'x');
    await report(folder, fake, '02-b');
    // Its review is handed over before the document is changed, so that only the merge is left.
    await factoryWith(fake.env, folder, 'next');
    write(folder, 'docs/design.md', changed('It is sly.'));
    await reviewer(folder, '02-b', fake).review();

    await run('next');
    await run('next');

    expect(await run('status')).toContain('Nothing starts or merges');
    expect(statesOf(folder)['02-b']).toBe('running');
    expect(ticketOf(folder, '02-b').step).toBe('merge');
  });
});

describe('start-over', () => {
  it('keeps all the work on a branch, closes the tab and starts the Ticket anew from the integration branch', async () => {
    const { folder, fake, run } = await build({ '01-a': {}, '02-b': uses });
    await run('next');
    const implementer = builder(folder, '02-b', fake);
    implementer.commit('b.txt', 'b\n');
    write(implementer.worktree, 'b.txt', 'half done\n');
    write(implementer.worktree, 'notes/untracked.txt', 'mine\n');
    const first = terminalOf(folder, '02-b');
    expect(await refused(folder, fake, 'start-over', '02-b')).toContain('02-b is running');
    await builder(folder, '01-a', fake).raise({ inQuestion: ['Greeting'] });

    const said = await run('start-over', '02-b');

    const web = join(folder, 'web');
    expect(said).toContain('factory/greeting/02-b-earlier-1');
    expect(said).toContain('without the files that git ignores');
    expect(git(web, 'show', 'factory/greeting/02-b-earlier-1:b.txt')).toBe('half done');
    expect(git(web, 'show', 'factory/greeting/02-b-earlier-1:notes/untracked.txt')).toBe('mine');
    expect(existsSync(implementer.worktree)).toBe(false);
    expect(fake.terminals().find((each) => each.address === first)!.state).toBe('finished');
    expect(ticketOf(folder, '02-b')).toMatchObject({ state: 'stopped', attempts: 0, job: null });
    await run('next');
    expect(messagesOf(fake, '02-b')).toHaveLength(1);

    await run('answer', '1', 'Keep it casual');
    await run('next');

    const messages = messagesOf(fake, '02-b');
    expect(messages).toHaveLength(2);
    expect(messages[1]).toContain('You are the Implementer of the Ticket 02-b');
    expect(messages[1]).toContain("The user's answer: Keep it casual");
    expect(terminalOf(folder, '02-b')).not.toBe(first);
    expect(existsSync(join(implementer.worktree, 'b.txt'))).toBe(false);
    expect(git(implementer.worktree, 'rev-parse', 'HEAD')).toBe(git(web, 'rev-parse', 'factory/greeting/integration'));
  });

  it('takes one that waits to go on, and refuses with nothing changed when a tab cannot be closed', async () => {
    const { folder, fake, run } = await build({ '01-a': {} });
    await run('next');
    await builder(folder, '01-a', fake).raise();
    await run('answer', '1', 'x');
    const before = ticketOf(folder, '01-a');
    fake.answer('herdr-app do tab.close', { code: 1, output: 'not now' });

    expect(await refused(folder, fake, 'start-over', '01-a')).toContain('cannot be closed');

    expect(ticketOf(folder, '01-a')).toEqual(before);
    expect(existsSync(join(folder, 'worktrees/01-a'))).toBe(true);
    fake.answer('herdr-app do tab.close', undefined);
    await run('start-over', '01-a');
    await run('next');
    expect(messagesOf(fake, '01-a')[1]).toContain("The user's answer: x");
  });
});

describe('a Ticket at deslop', () => {
  /** "01-a" has reported and its deslop is at work, halfway through. "02-b" can raise a Blocker. */
  async function atDeslop() {
    const setup = await build({ '01-a': uses, '02-b': {} });
    const { folder, fake, run } = setup;
    await run('next');
    const implementer = builder(folder, '01-a', fake);
    implementer.commit('a.txt', 'a\n');
    await implementer.report();
    await run('next');
    const deslop = deslopper(folder, '01-a', fake);
    deslop.commit('tidy.txt', 'tidy\n');
    write(deslop.worktree, 'half.txt', 'half\n');
    const terminal: string = ticketOf(folder, '01-a').sessions.deslop.terminal;
    return { ...setup, implementer, deslop, terminal };
  }

  const stateOfTerminal = (fake: Herdr, address: string) => fake.terminals().find((each) => each.address === address)!.state;

  /** Reports once more, and expects a new deslop for it. */
  async function deslopsAgain(folder: string, fake: Herdr, run: Run) {
    const implementer = builder(folder, '01-a', fake);
    implementer.commit('after.txt', 'after\n');
    await implementer.report();
    expect(ticketOf(folder, '01-a')).toMatchObject({ step: 'deslop', deslop: null });
    await run('next');
    expect(ticketOf(folder, '01-a').deslop).toMatchObject({ outcome: null });
    expect(fake.terminals().filter((each) => each.labels['factory.role'] === 'deslop')).toHaveLength(2);
  }

  it('that a proposal stops has its deslop cut short, as when a Blocker stops it', async () => {
    const { folder, fake, run, deslop, implementer, terminal } = await atDeslop();
    await builder(folder, '02-b', fake).raise();
    expect(statesOf(folder)['01-a']).toBe('running');
    const before = ticketOf(folder, '01-a').deslop.before;
    await run('draft-amendment', '1');
    draft(folder, 'docs/design.md', changed());

    await run('propose-amendment', '1');

    expect(ticketOf(folder, '01-a')).toMatchObject({ state: 'stopped', step: 'deslop', deslop: null, interrupt: null });
    expect(interrupted(fake)).toEqual([terminalOf(folder, '01-a'), terminal]);
    expect(stateOfTerminal(fake, terminal)).toBe('finished');
    expect(git(implementer.worktree, 'rev-parse', 'HEAD')).toBe(before);
    expect(git(implementer.worktree, 'status', '--porcelain')).toBe('');
    expect((await deslop.tryDone()).stderr).toContain('No deslop of');

    await run('approve', 'amendment', '1', await propose(run), 'x');
    await run('next');
    expect(ticketOf(folder, '01-a')).toMatchObject({ state: 'running', step: 'build' });
    await deslopsAgain(folder, fake, run);
  });

  it('is started over with the tab of its deslop closed, its work kept and a new deslop after the next report', async () => {
    const { folder, fake, run, terminal } = await atDeslop();
    // So that the Blocker leaves the deslop, and its tab, as they are.
    fake.answer('herdr-app do tab.close', { code: 1, output: 'no window' });
    await builder(folder, '02-b', fake).raise({ inQuestion: ['Greeting'] });
    expect(ticketOf(folder, '01-a')).toMatchObject({ state: 'stopped', step: 'deslop', deslop: { unhanded: true } });
    fake.answer('herdr-app do tab.close', undefined);

    await run('start-over', '01-a');

    expect(stateOfTerminal(fake, terminal)).toBe('finished');
    expect(ticketOf(folder, '01-a')).toMatchObject({ state: 'stopped', step: 'build', deslop: null });
    const web = join(folder, 'web');
    expect(git(web, 'show', 'factory/greeting/01-a-earlier-1:tidy.txt')).toBe('tidy');
    expect(git(web, 'show', 'factory/greeting/01-a-earlier-1:half.txt')).toBe('half');
    await run('answer', '1', 'x');
    await run('next');
    await deslopsAgain(folder, fake, run);
  });
});

describe('who may', () => {
  it('only the Orchestrator run the commands, and no other role write in drafts/', async () => {
    const { folder } = await raised({ '01-a': {} });
    const script = join(import.meta.dirname, '../src/factory.ts');
    const hook = (role: string[], tool: string, input: unknown) =>
      factoryFed(JSON.stringify({ tool_name: tool, tool_input: input, cwd: join(folder, 'worktrees/01-a') }), folder, 'guard', ...role, '--in', folder);

    for (const command of ['draft-amendment 1', 'propose-amendment 1', 'reject-amendment 1', 'start-over 01-a', 'approve amendment 1 a b']) {
      const input = { command: `node "${script}" ${command}` };
      expect((await hook(['orchestrator'], 'Bash', input)).code, command).toBe(0);
      expect((await hook(['reviewer', '02-x'], 'Bash', input)).code, command).toBe(2);
      expect((await hook(['deslop', '02-x'], 'Bash', input)).code, command).toBe(2);
    }
    const file = { file_path: join(draftDocs(folder), 'docs/spec.md') };
    expect((await hook(['orchestrator'], 'Edit', file)).code).toBe(0);
    for (const role of ['implementer', 'deslop', 'reviewer']) expect((await hook([role, '02-x'], 'Edit', file)).code).toBe(2);
  });
});

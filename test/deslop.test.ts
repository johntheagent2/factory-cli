import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import { builder, built, checksOf, deslopper, reviewer } from './builds.ts';
import { commit, factory, factoryFed, factoryWith, git, startFactoryWith, stateFile, stateOf, write, type Herdr } from './support.ts';

const plugin = resolve(import.meta.dirname, '..');
const integration = 'factory/greeting/integration';
const name = '01-say-hello';

const ticketOf = (folder: string) => stateOf(folder).tickets[0];

/** A Build whose only Ticket has reported, so that its deslop is due. */
async function reported() {
  const setup = await built({ [name]: {} });
  await setup.run('next');
  const implementer = builder(setup.folder, name, setup.fake);
  implementer.commit('hello.txt', 'hello\nslop\n');
  await implementer.report();
  return { ...setup, implementer, deslop: deslopper(setup.folder, name, setup.fake), clone: join(setup.folder, 'web') };
}

describe('a Ticket that is reported done', () => {
  it('is deslopped in a new session and tab of its own, and what that made of it is checked and merged', async () => {
    const { folder, fake, run, deslop, implementer, clone } = await reported();

    const first = await run('next');

    expect(first).toContain(`${name}: running, step deslop`);
    expect(checksOf(folder)).toEqual([]);
    const [built, session] = fake.terminals();
    expect(fake.tabs()[2]).toMatchObject({ name: `${name} deslop`, terminals: [session!.address] });
    expect(session!.cwd).toBe(implementer.worktree);
    const after = (flag: string) => session!.argv[session!.argv.indexOf(flag) + 1];
    expect(after('--model')).toBe('sonnet');
    expect(after('--effort')).toBe('medium');
    expect(after('--tools')).toBe('Read,Edit,Write,Glob,Grep,Bash,PowerShell,Skill');
    expect(after('--session-id')).not.toBe(built!.argv[built!.argv.indexOf('--session-id') + 1]);
    expect(after('--settings')).toBe(join(folder, `sessions/${name}-deslop.json`));
    const message = session!.argv.at(-1)!;
    expect(message).toContain(`git diff ${integration}...HEAD`);
    expect(message).toContain('node check.js');
    expect(message).toContain(`node "${join(plugin, 'src/factory.ts')}" deslop-done`);
    expect(message).not.toContain('spec.md');

    const before = git(implementer.worktree, 'rev-parse', 'HEAD');
    deslop.commit('hello.txt', 'hello\n');
    await deslop.done();
    expect(ticketOf(folder)).toMatchObject({ step: 'checks', deslop: { outcome: 'kept', before } });
    expect(fake.calls().findLast((call) => call[1] === 'send')).toEqual(['hc', 'send', 't1', expect.stringContaining('deslop')]);

    const second = await run('next');

    expect(second).toContain(`${name}: merged`);
    expect(second).toMatch(/deslop: kept\r?\n {6}[0-9a-f]{7,} Add hello.txt/);
    expect(git(clone, 'show', `${integration}:hello.txt`)).toBe('hello');
    expect(fake.tabs().map((each) => each.name)).toEqual(['1', 'web final review']);
  });

  it('goes on when deslop changes nothing', async () => {
    const { run, deslop } = await reported();
    await run('next');

    await deslop.done();
    const output = await run('next');

    expect(output).toContain(`${name}: merged`);
    expect(output).toContain('deslop: changed nothing');
  });
});

/** What the script has sent to the Implementer. */
const sent = (fake: Herdr) =>
  fake
    .calls()
    .filter(([program, verb, to]) => program === 'hc' && verb === 'send' && to === 't101')
    .map((call) => call[3]!);

/** The same as "reported", with the deslop opened too. */
async function deslopping() {
  const setup = await reported();
  await setup.run('next');
  return setup;
}

const filesOf = (clone: string) => git(clone, 'ls-tree', '-r', '--name-only', integration).split('\n');

describe('checks that fail with deslop in', () => {
  it('drop its commits when they pass without, which takes no fix attempt', async () => {
    const { folder, fake, run, deslop, clone } = await deslopping();
    deslop.commit('broken', '');
    await deslop.done();

    const output = await run('next');

    expect(output).toContain('"node check.js" exited 1 with deslop\'s changes');
    expect(output).toContain(`${name}: merged`);
    expect(output).toContain('deslop: dropped, as "node check.js" exited 1 with its changes');
    expect(output).not.toContain('runs again');
    expect(filesOf(clone)).not.toContain('broken');
    expect(git(clone, 'show', `${integration}:hello.txt`)).toBe('hello\nslop');
    expect(git(clone, 'log', '--format=%s', integration)).not.toContain('Add broken');
    expect(checksOf(folder)).toHaveLength(2);
    expect(ticketOf(folder).attempts).toBe(0);
    expect(sent(fake)).toEqual([]);
  });

  it('drop its commits when they conflict with the integration branch', async () => {
    const { folder, fake, run, deslop, clone } = await deslopping();
    deslop.commit('shared.txt', 'deslop\n');
    await deslop.done();
    const other = join(folder, 'worktrees/other');
    git(clone, 'worktree', 'add', '--detach', other, integration);
    write(other, 'shared.txt', 'one\n');
    commit(other, 'Say one');
    git(clone, 'branch', '-f', integration, git(other, 'rev-parse', 'HEAD'));

    const output = await run('next');

    expect(output).toContain(`${name}: merged`);
    expect(output).toContain('conflicts with its changes');
    expect(git(clone, 'show', `${integration}:shared.txt`)).toBe('one');
    expect(sent(fake)).toEqual([]);
  });

  it('send the Implementer the failure of its own work when they fail without too, and deslop runs again', async () => {
    const { folder, fake, run, deslop, implementer, clone } = await reported();
    implementer.commit('broken', '');
    await run('next');
    deslop.commit('tidy.txt', 'tidy\n');
    await deslop.done();

    const output = await run('next');

    expect(output).toContain('sent to its Implementer, as fix attempt 1 of 3');
    expect(output).toContain('runs again after the next report');
    expect(checksOf(folder)).toHaveLength(2);
    expect(existsSync(join(implementer.worktree, 'tidy.txt'))).toBe(false);
    expect(sent(fake)).toHaveLength(1);
    expect(ticketOf(folder).attempts).toBe(1);

    git(implementer.worktree, 'rm', 'broken');
    commit(implementer.worktree, 'Mend it');
    await implementer.report();
    expect(ticketOf(folder)).toMatchObject({ step: 'deslop', deslop: null });
    await run('next');
    expect(fake.terminals().map((each) => each.labels['factory.role'])).toEqual(['implementer', 'deslop', 'deslop']);
    await deslop.done();
    expect(await run('next')).toContain(`${name}: merged`);
    expect(filesOf(clone)).not.toContain('tidy.txt');
  });

  it('are the Implementer\'s once it has committed on top of deslop, whose commits stay', async () => {
    const { folder, fake, run, deslop, implementer } = await deslopping();
    deslop.commit('tidy.txt', 'tidy\n');
    await deslop.done();
    write(implementer.worktree, 'left.txt', 'behind\n');
    await run('next');
    implementer.commit('broken', '');
    await implementer.report();
    expect(ticketOf(folder).step).toBe('checks');

    const output = await run('next');

    expect(output).toContain('fix attempt 2 of 3');
    expect(output).toContain('deslop: kept');
    expect(existsSync(join(implementer.worktree, 'tidy.txt'))).toBe(true);
    expect(checksOf(folder)).toHaveLength(1);
    expect(sent(fake)).toHaveLength(2);
  });
});

/** Leaves the worktree as a session that was stopped in the middle of its work would. */
function halfway(deslop: ReturnType<typeof deslopper>) {
  deslop.commit('half.txt', 'half\n');
  write(deslop.worktree, 'untracked.txt', 'x\n');
  write(deslop.worktree, 'hello.txt', 'halfway\n');
  write(git(deslop.worktree, 'rev-parse', '--absolute-git-dir'), 'index.lock', '');
}

/** Says in the state that the deslop started this long ago. */
function startedAgo(folder: string, minutes: number) {
  const state = stateOf(folder);
  state.tickets[0].deslop.startedAt = new Date(Date.now() - minutes * 60_000).toISOString();
  writeFileSync(stateFile(folder), JSON.stringify(state));
}

describe('a deslop whose session is over without its command', () => {
  it.each<[string, (fake: Herdr, folder: string) => void, string]>([
    ['ended', (fake) => fake.set('t102', { state: 'finished' }), 'its session ended'],
    ['failed', (fake) => fake.set('t102', { status: { state: 'error', msg: 'overloaded' } }), 'its session failed: overloaded'],
    ['finished its turn', (fake) => fake.set('t102', { status: { state: 'done' } }), 'finished its turn without "deslop-done"'],
    ['ran too long', (_, folder) => startedAgo(folder, 21), 'ran for more than 20 minutes'],
  ])('is dropped when it %s: its tab is closed, the worktree put back, and the Ticket goes on', async (_, happen, reason) => {
    const { folder, fake, run, deslop, implementer, clone } = await deslopping();
    halfway(deslop);
    happen(fake, folder);

    const output = await run('next');

    expect(output).toContain(`deslop is dropped, as`);
    expect(output).toContain(reason);
    expect(output).toContain(`${name}: merged`);
    expect(filesOf(clone)).not.toContain('half.txt');
    expect(git(clone, 'show', `${integration}:hello.txt`)).toBe('hello\nslop');
    expect(git(implementer.worktree, 'status', '--porcelain')).toBe('');
    expect(fake.tabs().map((each) => each.name)).toEqual(['1', 'web final review']);
  });

  it('keeps its worktree until its tab is closed', async () => {
    const { folder, fake, run, deslop, implementer } = await deslopping();
    halfway(deslop);
    fake.set('t102', { status: { state: 'done' } });
    fake.answer('herdr-app do tab.close', { code: 1, output: 'no window' });

    const output = await run('next');

    expect(output).toContain('its deslop tab could not be closed');
    expect(output).toContain('waits for: its deslop tab to be closed');
    expect(existsSync(join(implementer.worktree, 'untracked.txt'))).toBe(true);
    expect(checksOf(folder)).toEqual([]);
    fake.answer('herdr-app do tab.close', undefined);
    expect(await run('next')).toContain(`${name}: merged`);
  });

  it('is not one that is at a prompt or has not long run, which status names', async () => {
    const { folder, fake, run } = await deslopping();
    startedAgo(folder, 19);
    expect(await run('next')).toContain(`${name}: running, step deslop`);

    fake.set('t102', { status: { state: 'blocked', msg: 'Bash' } });
    startedAgo(folder, 21);

    expect(await run('next')).toContain('session: is at a prompt (Bash)');
    expect(await run('status')).toContain(`tab: "${name} deslop"`);
    expect(ticketOf(folder)).toMatchObject({ step: 'deslop', deslop: { outcome: null } });
  });
});

describe('a tab for deslop', () => {
  it('that cannot be opened is opened by the next next', async () => {
    const { folder, fake, run } = await reported();
    fake.answer('hc run', { code: 1, output: 'spawn_failed' });

    expect(await run('next')).toContain('no tab could be opened');
    expect(ticketOf(folder)).toMatchObject({ step: 'deslop', deslop: null, job: null });
    fake.answer('hc run', undefined);
    await run('next');

    expect(fake.terminals()).toHaveLength(2);
    expect(ticketOf(folder).deslop.outcome).toBeNull();
  });

  it('is not opened twice when the command was ended while it opened it', async () => {
    const { folder, fake, run } = await reported();
    fake.answer('hc run', { stall: 5000 });
    const running = startFactoryWith(fake.env, folder, 'next');
    while (fake.terminals().length < 2) await delay(50);
    running.kill('SIGKILL');
    await new Promise((done) => running.on('exit', done));
    fake.answer('hc run', undefined);

    await run('next');

    expect(fake.terminals()).toHaveLength(2);
    expect(ticketOf(folder)).toMatchObject({ job: null, sessions: { deslop: { terminal: 't102' } } });
  });

  it('is not opened on changes that are not committed, which go to the Implementer', async () => {
    const { folder, fake, run, implementer } = await reported();
    write(implementer.worktree, 'left.txt', 'behind\n');

    expect(await run('next')).toContain('fix attempt 1 of 3');

    expect(fake.terminals()).toHaveLength(1);
    expect(sent(fake)[0]).toContain('left.txt');
    implementer.commit('left.txt', 'behind\n');
    await implementer.report();
    expect(ticketOf(folder).step).toBe('deslop');
  });
});

describe('deslop-done', () => {
  it('refuses work that is not committed, commits that are missing, and when none is expected', async () => {
    const { folder, run, deslop, implementer } = await reported();
    const refused = async (why: string) => {
      const { code, stderr } = await deslop.tryDone();
      expect(code).not.toBe(0);
      expect(stderr).toContain(why);
    };
    await refused('No deslop of');
    await run('next');
    expect((await implementer.tryReport('## Choices made alone\n\nNone\n')).stderr).toContain('No report is expected');

    write(deslop.worktree, 'hello.txt', 'changed\n');
    await refused('not committed');
    git(deslop.worktree, 'reset', '--hard', 'HEAD~1');
    await refused('missing');
    expect(ticketOf(folder)).toMatchObject({ step: 'deslop', deslop: { outcome: null } });

    expect((await factory(folder, 'deslop-done')).stderr).toContain('Run "deslop-done" in the worktree');
    expect(readFileSync(stateFile(folder), 'utf8')).not.toContain('"kept"');
  });
});

describe('a Blocker that stops a Ticket with deslop', () => {
  const other = '02-b';

  /** The Ticket has reported, and "02-b", which shares a Contract with it, is at work and can raise a Blocker. */
  async function shared() {
    const uses = { Uses: 'Greeting' };
    const setup = await built({ [name]: uses, [other]: uses }, { contracts: ['Greeting'] });
    await setup.run('next');
    const implementer = builder(setup.folder, name, setup.fake);
    implementer.commit('hello.txt', 'hello\n');
    await implementer.report();
    const raise = () => builder(setup.folder, other, setup.fake).raise({ inQuestion: ['Greeting'] });
    return { ...setup, implementer, raise, deslop: deslopper(setup.folder, name, setup.fake) };
  }

  /** The same with the deslop at work, in terminal "t103". */
  async function atWork() {
    const setup = await shared();
    await setup.run('next');
    halfway(setup.deslop);
    return setup;
  }

  const interrupted = (fake: Herdr) => fake.calls().filter((call) => call[1] === 'interrupt').map((call) => call[2]);
  const told = (fake: Herdr) => sent(fake).filter((line) => line.includes('go on'));
  const tabNames = (fake: Herdr) => fake.tabs().map((each) => each.name);

  it('interrupts and closes the tab of its deslop, puts the worktree back, and deslops again after the answer', async () => {
    const { folder, fake, run, raise, deslop, implementer } = await atWork();
    const before = ticketOf(folder).deslop.before;

    await raise();

    expect(ticketOf(folder)).toMatchObject({ state: 'stopped', step: 'deslop', deslop: null, interrupt: null });
    expect(interrupted(fake)).toEqual(['t101', 't103']);
    expect(tabNames(fake)).not.toContain(`${name} deslop`);
    expect(git(implementer.worktree, 'rev-parse', 'HEAD')).toBe(before);
    expect(git(implementer.worktree, 'status', '--porcelain')).toBe('');
    expect((await deslop.tryDone()).stderr).toContain('No deslop of');
    const call = { tool_name: 'Edit', tool_input: { file_path: 'hello.txt' }, cwd: implementer.worktree };
    const guarded = await factoryFed(JSON.stringify(call), folder, 'guard', 'deslop', name, '--in', folder);
    expect(guarded).toMatchObject({ code: 2, stderr: expect.stringContaining('Stopped') });
    const lines = fake.calls().length;
    await factoryWith(fake.env, folder, 'turn-ended', 'deslop', name, '--in', folder);
    expect(fake.calls()).toHaveLength(lines);

    await run('answer', '1', 'Keep it casual.');
    await run('next');
    expect(told(fake)).toHaveLength(1);
    await implementer.report();
    await run('next');
    expect(ticketOf(folder)).toMatchObject({ step: 'deslop', deslop: { outcome: null } });
    expect(tabNames(fake)).toContain(`${name} deslop`);
  });

  it('tells the Implementer nothing before the tab of its deslop is closed and the worktree put back', async () => {
    const { folder, fake, run, raise, deslop, implementer } = await atWork();
    fake.answer('herdr-app do tab.close', { code: 1, output: 'no window' });

    await raise();

    expect(interrupted(fake)).toContain('t103');
    expect(existsSync(join(implementer.worktree, 'untracked.txt'))).toBe(true);
    expect((await deslop.tryDone()).stderr).toContain('No deslop of');
    await run('answer', '1', 'Keep it casual.');
    const output = await run('next');
    expect(output).toContain('could not be closed');
    expect(output).toContain('waits for: "next", to close the tab of its deslop');
    expect(told(fake)).toEqual([]);
    expect(existsSync(join(implementer.worktree, 'untracked.txt'))).toBe(true);

    fake.answer('herdr-app do tab.close', undefined);
    await run('next');

    expect(told(fake)).toHaveLength(1);
    expect(git(implementer.worktree, 'status', '--porcelain')).toBe('');
    expect(existsSync(join(implementer.worktree, 'half.txt'))).toBe(false);
  });

  it('cuts short a deslop whose tab was being opened', async () => {
    const { folder, fake, raise } = await shared();
    fake.answer('hc run', { stall: 4000 });
    const running = factoryWith(fake.env, folder, 'next');
    while (fake.terminals().length < 3) await delay(50);

    await raise();
    await running;

    expect(ticketOf(folder)).toMatchObject({ state: 'stopped', deslop: null, job: null });
    expect(tabNames(fake)).not.toContain(`${name} deslop`);
  });

  it.each(['checks', 'merge'])('deslops again after the answer when it was stopped at %s, and keeps what was kept', async (step) => {
    const { folder, fake, run, raise, deslop, implementer } = await shared();
    await run('next');
    deslop.commit('tidy.txt', 'tidy\n');
    await deslop.done();
    const spec = readFileSync(join(folder, 'docs/spec.md'), 'utf8');
    if (step === 'checks') {
      write(folder, `../hold-${name}`, '');
      const running = factoryWith(fake.env, folder, 'next');
      while (checksOf(folder).length === 0) await delay(50);
      await raise();
      await running;
    } else {
      // With a changed Spec nothing merges.
      // Its review is handed over before the Spec is changed, as no Reviewer is asked after that.
      await factoryWith(fake.env, folder, 'next');
      write(folder, 'docs/spec.md', `${spec}\nMore.\n`);
      await reviewer(folder, name, fake).review();
      await raise();
      write(folder, 'docs/spec.md', spec);
    }
    expect(ticketOf(folder)).toMatchObject({ state: 'stopped', step });

    await run('answer', '1', 'Keep it casual.');
    await run('next');
    expect(ticketOf(folder)).toMatchObject({ state: 'running', step: 'build', deslop: null });
    await implementer.report();
    expect(ticketOf(folder).step).toBe('deslop');
    expect(existsSync(join(implementer.worktree, 'tidy.txt'))).toBe(true);
  });
});

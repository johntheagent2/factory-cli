/** The Impact check: the reading of a Ticket's diff before it merges while a Blocker is open. */
import { readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { builder, built, checksOf, deslopped } from './builds.ts';
import { design, ticket } from './documents.ts';
import { factoryFed, factoryWith, git, stateOf, write, type Herdr } from './support.ts';

const integration = 'factory/greeting/integration';
const contracts = ['Greeting', 'Farewell'];

const ticketOf = (folder: string, name: string) =>
  stateOf(folder).tickets.find((ticket: { name: string }) => ticket.name === name);

const statesOf = (folder: string) =>
  Object.fromEntries(stateOf(folder).tickets.map((ticket: { name: string; state: string }) => [ticket.name, ticket.state]));

/** Plays each Implementer, which commits a file of its own and reports, and then its deslop. */
async function report(folder: string, fake: Herdr, ...names: string[]) {
  for (const name of names) {
    const implementer = builder(folder, name, fake);
    implementer.commit(`${name}.txt`, `${name}\n`);
    await implementer.report();
  }
  await deslopped(folder, fake, ...names);
}

/** The ids of the checks that "next" says are due, by their Ticket. */
const idsIn = (output: string) =>
  Object.fromEntries([...output.matchAll(/impact (\S+) ([0-9a-f]{12}) /g)].map((match) => [match[1]!, match[2]!]));

/** Runs a command that is to be refused, and returns why. */
async function refused(folder: string, fake: Herdr, ...args: string[]) {
  const { code, stderr } = await factoryWith(fake.env, folder, ...args);
  expect(code).not.toBe(0);
  return stderr;
}

/**
 * "01-a" raises a Blocker that names what is given, and "02-b", which declares nothing, has then passed its checks and
 * review.
 */
async function waiting({ inQuestion = ['Greeting'], tickets = {} as Record<string, Record<string, string>> } = {}) {
  const setup = await built({ '01-a': {}, '02-b': {}, ...tickets }, { contracts });
  const { folder, fake, run } = setup;
  await run('next');
  await builder(folder, '01-a', fake).raise({ inQuestion });
  await report(folder, fake, '02-b');
  const said = await run('next');
  return { ...setup, said, id: idsIn(said)['02-b']! };
}

describe('the Impact check', () => {
  it('holds back the merge of a Ticket that started before or after the Blocker, until it is found not affected', async () => {
    const { folder, run, said, id } = await waiting();

    expect(statesOf(folder)).toEqual({ '01-a': 'paused', '02-b': 'running' });
    expect(ticketOf(folder, '02-b').step).toBe('merge');
    expect(said).toContain('an Impact check for Blocker 1');
    const question = join(folder, 'reports', '02-b', `impact-${id}.md`);
    expect(said).toContain(question);
    expect(said).toContain('<affected|not-affected|unclear>');
    const asked = readFileSync(question, 'utf8');
    for (const part of [
      'Blocker 1',
      'The greeting cannot be formal.',
      'The caller is a child.',
      'Greeting',
      '### Keep it casual',
      join(folder, 'docs', 'spec.md'),
      join(folder, 'docs', 'design.md'),
      join(folder, 'docs', 'issues', '02-b.md'),
      join(folder, 'reports', '02-b', `impact-${id}.diff`),
    ]) {
      expect(asked).toContain(part);
    }
    expect(readFileSync(join(folder, 'reports', '02-b', `impact-${id}.diff`), 'utf8')).toContain('+02-b');
    expect(await run('status')).toMatch(/02-b: running, step merge[\s\S]*waits for: an Impact check for Blocker 1/);

    await run('impact', '02-b', id, '1', 'not-affected', 'It adds a file of its own.');
    expect(statesOf(folder)['02-b']).toBe('running');
    await run('next');
    expect(statesOf(folder)['02-b']).toBe('merged');
  });

  it.each(['affected', 'unclear'])(
    'stops a Ticket found "%s" with its work kept, Holds what depends on it, and it goes on at build after the answer',
    async (verdict) => {
      const { folder, fake, run, id } = await waiting({ tickets: { '03-after-b': { 'Blocked by': '02' } } });
      const worktree = join(folder, 'worktrees', '02-b');
      write(worktree, 'notes.txt', 'mine\n');
      const terminal = ticketOf(folder, '02-b').sessions.implementer.terminal;

      const said = await run('impact', '02-b', id, '1', verdict, 'It greets the caller in 02-b.txt.');

      expect(said).toContain('02-b: stopped');
      expect(statesOf(folder)).toEqual({ '01-a': 'paused', '02-b': 'stopped', '03-after-b': 'held' });
      expect(fake.calls().filter((call) => call[1] === 'interrupt').map((call) => call[2])).toEqual([terminal]);
      const shown = await run('blocker', '1');
      expect(shown).toContain('02-b: stopped, as the Impact check found');
      expect(shown).toContain('It greets the caller in 02-b.txt.');
      expect(shown).toContain('03-after-b: held, as it depends on an affected Ticket');
      expect(await run('impact', '02-b', id, '1', 'not-affected', 'Read again.')).toContain('waits for Blocker 1 already');
      await run('next');
      expect(statesOf(folder)['02-b']).toBe('stopped');
      expect(readFileSync(join(worktree, 'notes.txt'), 'utf8')).toBe('mine\n');

      await run('answer', '1', 'Keep it casual');
      await run('next');
      expect(ticketOf(folder, '02-b')).toMatchObject({ state: 'running', step: 'build' });
      const sent = fake.calls().filter((call) => call[1] === 'send' && call[2] === terminal).map((call) => call[3]!);
      expect(sent).toHaveLength(1);
      expect(sent[0]).toContain("The user's answer: Keep it casual");
      expect(sent[0]).toContain('The Impact check found your work affected: It greets the caller in 02-b.txt.');
      expect(readFileSync(join(worktree, 'notes.txt'), 'utf8')).toBe('mine\n');
    },
  );

  it('lets other Tickets merge while one waits, and reads no diff again that it found not affected', async () => {
    const { folder, fake, run, said, id } = await waiting({ tickets: { '03-c': {} } });
    expect(said).not.toContain('03-c: an Impact check');
    await report(folder, fake, '03-c');
    const other = idsIn(await run('next'))['03-c']!;
    await run('impact', '03-c', other, '1', 'not-affected', 'It adds a file of its own.');
    await run('next');
    expect(statesOf(folder)).toEqual({ '01-a': 'paused', '02-b': 'running', '03-c': 'merged' });

    await run('impact', '02-b', id, '1', 'not-affected', 'It adds a file of its own.');
    const after = await run('next');

    // The integration branch moved, so the checks ran again on the same diff.
    expect(checksOf(folder).filter((name) => name === '02-b')).toHaveLength(2);
    expect(after).not.toContain('an Impact check');
    expect(statesOf(folder)['02-b']).toBe('merged');
    expect(git(join(folder, 'web'), 'ls-tree', '--name-only', integration)).toContain('02-b.txt');
  });

  it('reads a diff that changed again, and refuses the id of the one before', async () => {
    const { folder, fake, run, id } = await waiting({ tickets: { '03-c': {} } });
    await report(folder, fake, '03-c');
    const other = idsIn(await run('next'))['03-c']!;
    await run('impact', '03-c', other, '1', 'not-affected', 'A file of its own.');
    await run('next');
    await run('impact', '02-b', id, '1', 'not-affected', 'A file of its own.');
    // The checks on the integration branch as it moved fail, and the fix changes the diff.
    write(folder, '../fail', '');
    await run('next');
    rmSync(join(folder, '../fail'));
    const implementer = builder(folder, '02-b', fake);
    expect(await refused(folder, fake, 'impact', '02-b', id, '1', 'not-affected', 'Late.')).toContain('out of date');
    implementer.commit('more.txt', 'more\n');
    await implementer.report();
    const again = idsIn(await run('next'))['02-b']!;

    expect(again).not.toBe(id);
    expect(statesOf(folder)['02-b']).toBe('running');
    expect(readFileSync(join(folder, 'reports', '02-b', `impact-${again}.diff`), 'utf8')).toContain('+more');
    expect(await refused(folder, fake, 'impact', '02-b', id, '1', 'not-affected', 'Late.')).toContain('Run "next"');
    await run('impact', '02-b', again, '1', 'not-affected', 'Two files of its own.');
    await run('next');
    expect(statesOf(folder)['02-b']).toBe('merged');
  });

  it('asks one check for all Blockers that name something, none for one that does not, and none once they are settled', async () => {
    const { folder, fake, run } = await built({ '01-a': {}, '02-b': {}, '03-c': {}, '04-d': {} }, { contracts });
    await run('next');
    await builder(folder, '01-a', fake).raise({ problem: 'First.', inQuestion: ['Greeting'] });
    await builder(folder, '02-b', fake).raise({ problem: 'Second.', inQuestion: [] });
    // "04-d" starts after the Blockers, and is asked about all the same.
    await run('next');
    await report(folder, fake, '03-c', '04-d');
    const said = await run('next');

    expect(said).toContain('04-d: an Impact check is due for Blocker 1.');
    const id = idsIn(said)['03-c']!;
    expect(readFileSync(join(folder, 'reports', '03-c', `impact-${id}.md`), 'utf8')).not.toContain('Second.');
    expect(await run('impact', '03-c', id, '2', 'affected', 'Nothing is named.')).toContain('needs no verdict');
    expect(statesOf(folder)['03-c']).toBe('running');

    await run('answer', '1', 'Keep it casual');
    expect(await run('impact', '03-c', id, '1', 'affected', 'Too late.')).toContain('is settled');
    await run('next');
    await run('next');
    expect(statesOf(folder)).toMatchObject({ '03-c': 'merged', '04-d': 'merged' });
    // The one that the integration branch moved under went by way of its checks.
    expect(checksOf(folder).filter((name) => name === '04-d').length + checksOf(folder).filter((name) => name === '03-c').length).toBe(3);
  });

  it('asks none while only a Blocker that names nothing is open', async () => {
    const { folder, run, said } = await waiting({ inQuestion: [] });

    expect(said).not.toContain('Impact check');
    expect(statesOf(folder)['02-b']).toBe('merged');
    expect(readdirSync(join(folder, 'reports', '02-b')).filter((file) => file.startsWith('impact-'))).toEqual([]);
    await run('next');
  });

  it('refuses what is not a verdict with a reason on a Blocker and a Ticket that there are', async () => {
    const { folder, fake, id } = await waiting();

    expect(await refused(folder, fake, 'impact', '02-b', id, '1', 'fine', 'x')).toContain('<affected|not-affected|unclear>');
    expect(await refused(folder, fake, 'impact', '02-b', id, '1', 'not-affected', ' ')).toContain('Usage');
    expect(await refused(folder, fake, 'impact', '09-x', id, '1', 'unclear', 'x')).toContain('no Ticket');
    expect(await refused(folder, fake, 'impact', '02-b', id, '7', 'unclear', 'x')).toContain('no Blocker');
    expect(await refused(folder, fake, 'impact', '02-b', '000000000000', '1', 'unclear', 'x')).toContain('out of date');
    expect(statesOf(folder)['02-b']).toBe('running');
  });

  it('keeps what it found through a draft that had stopped the Ticket too, and through an Amendment', async () => {
    const { folder, fake, run } = await built({ '01-a': {}, '02-b': {}, '03-c': {} }, { contracts });
    await run('next');
    await builder(folder, '01-a', fake).raise({ problem: 'First.', inQuestion: ['Greeting'] });
    await builder(folder, '03-c', fake).raise({ problem: 'Second.', inQuestion: ['Farewell'] });
    await report(folder, fake, '02-b');
    const id = idsIn(await run('next'))['02-b']!;
    const draft = (number: number, path: string, content: string) => write(join(folder, 'drafts', `blocker-${number}`), path, content);
    await run('draft-amendment', '1');
    draft(1, 'docs/issues/02-b.md', `${ticket()}\nMore.\n`);
    await run('propose-amendment', '1');
    expect(statesOf(folder)['02-b']).toBe('stopped');

    await run('impact', '02-b', id, '2', 'affected', 'It waves.');
    await run('impact', '02-b', id, '1', 'affected', 'It greets.');
    await run('reject-amendment', '1');
    expect(statesOf(folder)['02-b']).toBe('stopped');

    // An Amendment for the first computes afresh whom the second affects, with a new Ticket behind the one found.
    await run('draft-amendment', '1');
    draft(1, 'docs/issues/04-d.md', ticket({ 'Blocked by': '02' }));
    const proposed = await run('propose-amendment', '1');
    await run('approve', 'amendment', '1', /Fingerprint: (\w+)/.exec(proposed)![1]!, 'Do it');

    expect(statesOf(folder)).toMatchObject({ '02-b': 'stopped', '04-d': 'held' });
    expect(stateOf(folder).blockers[1].affected).toContainEqual({ ticket: '02-b', why: 'impact', verdict: 'affected', reason: 'It waves.' });
  });

  it('is recorded by the Orchestrator alone', async () => {
    const { folder } = await waiting();
    const guard = (role: string) =>
      factoryFed(
        JSON.stringify({
          tool_name: 'Bash',
          tool_input: { command: `node "${join(import.meta.dirname, '../src/factory.ts')}" impact 02-b abc 1 affected 'x'` },
          cwd: folder,
        }),
        folder,
        ...['guard', role, ...(role === 'orchestrator' ? [] : ['02-b']), '--in', folder],
      );

    expect((await guard('orchestrator')).code).toBe(0);
    for (const role of ['implementer', 'deslop', 'reviewer']) expect((await guard(role)).code, role).toBe(2);
  });
});

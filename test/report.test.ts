import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { builder, built } from './builds.ts';
import { factoryWith, git, stateOf, write } from './support.ts';

describe('report-done', () => {
  let setup: Awaited<ReturnType<typeof built>>;
  beforeAll(async () => {
    setup = await built({ '01-say-hello': {} });
    await setup.run('next');
  });

  const good = 'Done.\n\n## Choices made alone\n\nNone\n';
  const implementer = () => builder(setup.folder, '01-say-hello', setup.fake);
  const refused = async (result: Promise<{ code: number | null; stderr: string }>, why: string) => {
    const { code, stderr } = await result;
    expect(code).not.toBe(0);
    expect(stderr).toContain(why);
    expect(stateOf(setup.folder).tickets[0]).toMatchObject({ step: 'build', report: null });
  };

  it('refuses a branch without a commit of its own, uncommitted work, a file elsewhere and a missing section', async () => {
    const { worktree } = implementer();
    await refused(implementer().tryReport(good), 'no commit of your own');

    implementer().commit('hello.txt', 'hello\n');
    write(worktree, 'left-over.txt', 'x\n');
    await refused(implementer().tryReport(good), 'left-over.txt');
    git(worktree, 'clean', '-fd');

    write(worktree, 'hello.txt', 'changed\n');
    await refused(implementer().tryReport(good), 'not committed');
    git(worktree, 'checkout', '--', '.');

    const elsewhere = join(setup.folder, 'report.md');
    await refused(implementer().tryReport(good, elsewhere), 'no file of your report folder');
    await refused(implementer().tryReport('Done.\n'), '## Choices made alone');
    await refused(implementer().tryReport('## Choices made alone\n\n'), '## Choices made alone');
  });

  it('refuses outside the worktree of a Ticket', async () => {
    const { code, stderr } = await factoryWith(setup.fake.env, setup.folder, 'report-done', 'report.md');

    expect(code).not.toBe(0);
    expect(stderr).toContain('in the worktree of your Ticket');
  });

  it('counts though the Orchestrator cannot be told, and only once', async () => {
    setup.fake.answer('hc send', { code: 1, output: 'gone' });

    const first = await implementer().tryReport(good);

    expect(first.code).toBe(0);
    expect(first.stdout).toContain('could not be told');
    expect(stateOf(setup.folder).tickets[0]).toMatchObject({ step: 'deslop', report: { choices: 'None' } });
    expect(setup.fake.calls().findLast((call) => call[1] === 'send')).toEqual([
      'hc',
      'send',
      't1',
      '01-say-hello: its Implementer reported done. Run "next".',
    ]);
    const second = await implementer().tryReport(good);
    expect(second.stderr).toContain('No report is expected');
  });
});

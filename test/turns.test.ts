import { execFile } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { builder, built, deslopper } from './builds.ts';
import { factory, factoryFed, stateFile, stateOf, type Herdr, type Result } from './support.ts';

const script = resolve(import.meta.dirname, '../src/factory.ts');
const name = '01-say-hello';

interface Hook {
  command: string;
  args: string[];
  timeout: number;
  onFailure?: string;
}

const settingsOf = (folder: string, role: string) =>
  JSON.parse(readFileSync(join(folder, `sessions/${name}-${role}.json`), 'utf8'));

const stopHook = (folder: string, role: string): Hook => settingsOf(folder, role).hooks.Stop[0].hooks[0];

/** Runs the "Stop" hook of a session as Claude Code does, from the worktree. */
function endTurn(folder: string, role: string, fake: Herdr): Promise<Result> {
  const { command, args } = stopHook(folder, role);
  return new Promise((done) => {
    const options = { cwd: join(folder, 'worktrees', name), env: { ...process.env, ...fake.env } };
    const child = execFile(command, args, options, (_error, stdout, stderr) => done({ code: child.exitCode, stdout, stderr }));
    child.stdin!.end(JSON.stringify({ hook_event_name: 'Stop', stop_hook_active: false }));
  });
}

/** The lines the Orchestrator was sent since `from` calls of Herdr. */
const lines = (fake: Herdr, from = 0) =>
  fake
    .calls()
    .slice(from)
    .filter(([program, verb, to]) => program === 'hc' && verb === 'send' && to === 't1')
    .map((call) => call[3]!);

/** What a turn that ends now tells the Orchestrator. The hook never says anything itself, and never keeps the session. */
async function told(folder: string, role: string, fake: Herdr) {
  const from = fake.calls().length;
  expect(await endTurn(folder, role, fake)).toEqual({ code: 0, stdout: '', stderr: '' });
  return lines(fake, from);
}

async function started() {
  const setup = await built({ [name]: {} });
  await setup.run('next');
  return { ...setup, implementer: builder(setup.folder, name, setup.fake), deslop: deslopper(setup.folder, name, setup.fake) };
}

describe('the end of a turn of a session in a tab', () => {
  it('is told to the Orchestrator only while the Ticket waits for that session', async () => {
    const { folder, fake, run, implementer, deslop } = await started();
    const hook = stopHook(folder, 'implementer');
    expect(hook).toMatchObject({ command: process.execPath, args: [script, 'turn-ended', 'implementer', name, '--in', folder] });
    expect(hook.timeout).toBeLessThanOrEqual(30);
    expect(hook.onFailure).toBeUndefined();
    expect(settingsOf(folder, 'implementer').hooks.PreToolUse).toHaveLength(1);

    const [first, ...more] = await told(folder, 'implementer', fake);
    expect(more).toEqual([]);
    expect(first).toContain(`${name}: its Implementer ended its turn without a report`);
    expect(first).toContain('the user may be needed in its tab');
    expect(first).toContain('Run "next"');

    implementer.commit('hello.txt', 'hello\n');
    await implementer.report();
    expect(await told(folder, 'implementer', fake)).toEqual([]);
    await run('next');
    expect(await told(folder, 'implementer', fake)).toEqual([]);
    const [second] = await told(folder, 'deslop', fake);
    expect(second).toContain(`${name}: its deslop ended its turn without "deslop-done". Run "next".`);

    await deslop.done();
    expect(await told(folder, 'deslop', fake)).toEqual([]);
    await run('next');
    expect(await told(folder, 'implementer', fake)).toEqual([]);
  });

  it('is nothing to the session when Herdr or the state cannot be reached', async () => {
    const { folder, fake } = await started();
    fake.answer('hc send', { code: 1, output: 'gone' });
    expect(await endTurn(folder, 'implementer', fake)).toEqual({ code: 0, stdout: '', stderr: '' });
    fake.answer('hc send', undefined);

    writeFileSync(stateFile(folder), 'not JSON');
    expect(await told(folder, 'implementer', fake)).toEqual([]);
    rmSync(stateFile(folder));
    expect(await told(folder, 'implementer', fake)).toEqual([]);
  });

  it.each(['orchestrator', 'implementer', 'deslop', 'reviewer'])('is not a command that the %s may run from a shell', async (role) => {
    const { folder } = await started();
    const call = { tool_name: 'Bash', tool_input: { command: `node "${script}" turn-ended implementer ${name} --in .` }, cwd: folder };

    const { code, stderr } = await factoryFed(
      JSON.stringify(call),
      folder,
      ...['guard', role, ...(role === 'orchestrator' ? [] : [name]), '--in', folder],
    );

    expect(code).toBe(2);
    expect(stderr).toContain('Do not run "turn-ended"');
    expect((await factory(folder, 'status')).code).toBe(0);
  });
});

describe('a session that is idle', () => {
  const said = 'was interrupted or has only just started, and goes on when somebody writes in its tab';

  it('is named by status and next, and a deslop is not dropped for it before its time is up', async () => {
    const { folder, fake, run, implementer } = await started();
    fake.set('t101', { status: { state: 'idle' } });
    expect(await run('status')).toContain(`session: ${said}`);
    expect(await run('next')).toContain(`session: ${said}`);

    implementer.commit('hello.txt', 'hello\n');
    await implementer.report();
    await run('next');
    fake.set('t102', { status: { state: 'idle' } });
    expect(await run('next')).toContain(`session: ${said}`);
    expect(await run('status')).toContain(`session: ${said}`);
    expect(stateOf(folder).tickets[0]).toMatchObject({ step: 'deslop', deslop: { outcome: null } });

    const state = stateOf(folder);
    state.tickets[0].deslop.startedAt = new Date(Date.now() - 21 * 60_000).toISOString();
    writeFileSync(stateFile(folder), JSON.stringify(state));
    expect(await run('next')).toContain('it ran for more than 20 minutes');
  });
});

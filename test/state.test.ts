import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import { factory, ok, repo, startFactory, stateFile, stateOf, tempDir, write } from './support.ts';

/** A check that says it started, and ends when the test puts "go" above the clone. */
const slow = `import { existsSync, writeFileSync } from 'node:fs';
writeFileSync('../started', '');
for (let i = 0; i < 1200 && !existsSync('../go'); i++) await new Promise((done) => setTimeout(done, 50));
`;

const names = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'];

async function feature(...of: string[]) {
  const repos = of.map((name) => repo(name, { 'slow.mjs': slow }));
  const work = tempDir();
  await ok(work, 'init', 'greeting', ...repos.map((each) => each.checkout));
  return join(work, 'greeting');
}

async function appears(file: string) {
  for (let i = 0; !existsSync(file); i++) {
    if (i > 600) throw new Error(`${file} did not appear`);
    await delay(50);
  }
}

const record = (folder: string, name: string, test = 'node slow.mjs') =>
  ok(folder, 'confirm-repo', name, '--change', '--no-git-network', `--test=${test}`);

const lockOf = (folder: string) => `${stateFile(folder)}.lock`;

/** The id of a process that has ended. */
const gone = () => spawnSync(process.execPath, ['-e', '']).pid;

describe('the state', () => {
  it('keeps every change of commands that run at once', async () => {
    const folder = await feature(...names);

    for (let round = 0; round < 3; round++) {
      await Promise.all(names.map((name) => record(folder, name, `echo ${round}`)));

      const tests = stateOf(folder).repos.map((each: { commands: { test: string } }) => each.commands.test);
      expect(tests).toEqual(names.map(() => `echo ${round}`));
    }
    expect(readdirSync(folder).filter((file) => file.startsWith('factory-state'))).toEqual(['factory-state.json']);
  });

  it('is waited for while a running process holds the lock', async () => {
    const folder = await feature('one');
    write(folder, 'factory-state.json.lock', String(process.pid));
    let done = false;
    const recorded = record(folder, 'one').then(() => (done = true));

    await delay(1500);
    expect(done).toBe(false);
    expect(stateOf(folder).repos[0].commands).toBeNull();

    rmSync(lockOf(folder));
    await recorded;
    expect(stateOf(folder).repos[0].commands.test).toBe('node slow.mjs');
  });

  it('takes over a lock whose process is gone', async () => {
    const folder = await feature(...names);
    write(folder, 'factory-state.json.lock', String(gone()));

    await Promise.all(names.map((name) => record(folder, name)));

    expect(stateOf(folder).repos.every((each: { role: string }) => each.role === 'change')).toBe(true);
    expect(existsSync(lockOf(folder))).toBe(false);
  });

  it('is not locked while the commands of a repo run, and a second "prove" is refused then', async () => {
    const folder = await feature('one', 'two');
    await record(folder, 'one');
    const proving = factory(folder, 'prove');
    await appears(join(folder, 'started'));

    await record(folder, 'two', 'echo two');
    const second = await factory(folder, 'prove');
    await record(folder, 'one', 'echo changed');
    write(folder, 'go', '');
    const first = await proving;

    expect(second.code).not.toBe(0);
    expect(second.stderr).toContain('running already');
    expect(first.stdout).toContain('one: new commands were recorded meanwhile');
    expect(stateOf(folder).repos[0].proof).toBeNull();
    expect(stateOf(folder).proving).toBeNull();
  });

  it('lets "prove" run again after one that was killed', async () => {
    const folder = await feature('one');
    await record(folder, 'one');
    const killed = startFactory(folder, 'prove');
    await appears(join(folder, 'started'));
    const ended = new Promise((done) => killed.on('exit', done));
    killed.kill();
    await ended;
    write(folder, 'go', '');

    await ok(folder, 'prove');

    expect(stateOf(folder).repos[0].proof).toMatchObject({ ok: true });
  });
});

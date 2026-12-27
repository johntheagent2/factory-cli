import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import { approve, ticket } from './documents.ts';
import { builder, built, checksOf, deslopped, finalReviewer } from './builds.ts';
import { commit, factory, factoryFed, factoryWith, git, ok, startFactory, stateOf, tempDir, write, type Herdr } from './support.ts';

const integration = 'factory/greeting/integration';
const name = '01-say-hello';

/** Builds, deslops and checks a Ticket that "next" has opened, and merges it with what else is due. */
async function finish(folder: string, fake: Herdr, run: (...args: string[]) => Promise<string>, ticket: string, files: Record<string, string>) {
  const implementer = builder(folder, ticket, fake);
  for (const [path, content] of Object.entries(files)) implementer.commit(path, content);
  await implementer.report();
  await deslopped(folder, fake, ticket);
  return run('next');
}

const fingerprint = (shown: string) => /Fingerprint: (\w+)/.exec(shown)![1]!;

const approveFinal = async (folder: string, repo: string) =>
  ok(folder, 'approve', 'final', repo, fingerprint(await ok(folder, 'show', 'final', repo)));

/** A Build whose only Ticket is merged and whose final diff of "web" the user has approved. */
async function approved({ files = { 'hello.txt': 'hello\n' } as Record<string, string>, contracts = [] as string[] } = {}) {
  const setup = await built({ [name]: {} }, { contracts });
  await setup.run('next');
  await finish(setup.folder, setup.fake, setup.run, name, files);
  await finalReviewer(setup.folder, 'web', setup.fake).review();
  await setup.run('next');
  await approveFinal(setup.folder, 'web');
  const clone = join(setup.folder, 'web');
  return { ...setup, clone, remote: git(clone, 'remote', 'get-url', 'origin') };
}

/** Commits these files on the main branch of the remote, as somebody else does, and returns the commit. */
function moveMain(remote: string, files: Record<string, string>): string {
  const other = join(tempDir(), 'other');
  git(tempDir(), 'clone', remote, other);
  for (const [path, content] of Object.entries(files)) write(other, path, content);
  commit(other, 'Move main');
  git(other, 'push', 'origin', 'main');
  return git(other, 'rev-parse', 'HEAD');
}

const heads = (remote: string) => git(remote, 'for-each-ref', '--format=%(refname)').split('\n');
const tip = (clone: string) => git(clone, 'rev-parse', integration);

describe('the landing, when the main branch has not moved', () => {
  it('is "catch-up" and then "land-repo", which pushes the approved commit to the new branch and nothing else', async () => {
    const { folder, clone, remote } = await approved();
    expect(await ok(folder, 'status')).toContain('Next: catch-up');
    git(clone, 'config', 'push.followTags', 'true');
    git(clone, 'tag', '-a', 'v1', '-m', 'one', integration);
    const main = git(remote, 'rev-parse', 'main');

    expect((await factory(folder, 'land-repo', 'web', 'feature/greeting')).stderr).toContain('Run "catch-up"');
    expect(await ok(folder, 'catch-up')).toContain('web: main has not moved');
    expect(await ok(folder, 'status')).toContain('next: land-repo web <branch>');
    const said = await ok(folder, 'land-repo', 'web', 'feature/greeting');

    expect(said).toContain('web: pushed');
    expect(heads(remote)).toEqual(['refs/heads/feature/greeting', 'refs/heads/main']);
    expect(git(remote, 'rev-parse', 'feature/greeting')).toBe(tip(clone));
    expect(git(remote, 'rev-parse', 'main')).toBe(main);
    expect(await ok(folder, 'status')).toContain(`web: pushed to the branch feature/greeting, commit ${tip(clone).slice(0, 10)}`);
  });
});

describe('"land-repo" refuses', () => {
  it('a branch name that is the main branch, invalid or taken, a repo with nothing to land, and a main that moved', async () => {
    const { folder, clone, remote } = await approved();
    await ok(folder, 'catch-up');
    git(remote, 'branch', 'feature/Taken', 'main');

    for (const [branch, why] of [
      ['main', 'is the main branch'],
      ['Main', 'is the main branch'],
      ['a b', 'is not a name a branch can have'],
      ['-f', 'is not a name a branch can have'],
      ['@{-1}', 'is not a name a branch can have'],
      ['x:main', 'is not a name a branch can have'],
      ['feature/taken', 'already has a branch "feature/Taken"'],
    ] as const) {
      const refused = await factory(folder, 'land-repo', 'web', '--', branch);
      expect(refused.stderr, branch).toContain(why);
    }
    expect((await factory(folder, 'land-repo', 'api', 'x')).stderr).toContain('nothing to land');

    // It holds what would be pushed, so that even a fast-forward of it is not done.
    git(clone, 'push', 'origin', `${integration}~0:refs/heads/same`);
    expect((await factory(folder, 'land-repo', 'web', 'same')).stderr).toContain('already has a branch "same"');

    moveMain(remote, { 'late.txt': 'late\n' });
    expect((await factory(folder, 'land-repo', 'web', 'greeting')).stderr).toContain('moved since "catch-up"');
    expect(heads(remote)).toEqual(['refs/heads/feature/Taken', 'refs/heads/main', 'refs/heads/same']);
  });

  it('nothing goes out, and "catch-up" is refused, while a repo is not approved as it is or the Build is paused', async () => {
    const { folder, run } = await approved();
    await ok(folder, 'catch-up');

    await run('pause');
    for (const args of [['catch-up'], ['land-repo', 'web', 'greeting'], ['save-pr', 'web']]) {
      expect((await factory(folder, ...args)).stderr).toContain('The Build is paused');
    }
    await run('resume');
    await ok(folder, 'send-back', 'web', 'Wave too.');
    for (const args of [['catch-up'], ['land-repo', 'web', 'greeting'], ['save-pr', 'web']]) {
      expect((await factory(folder, ...args)).stderr).toContain('Not every Ticket is merged: fix_1_web');
    }
    expect(await ok(folder, 'status')).not.toContain('Landing');
  });
});

/** Five lines of which the Ticket changes the last and the main branch the second, which the diff shows around it. */
const lines = ['A', 'B', 'C', 'D', 'E'];
const changed = (line: number, to: string) => `${lines.map((each, at) => (at === line ? to : each)).join('\n')}\n`;

describe('the main branch that moved', () => {
  it('is merged in and checked, and the approval stands when the content of the diff is the same', async () => {
    const { folder, clone, remote } = await approved();
    const upstream = moveMain(remote, { 'late.txt': 'late\n' });
    const before = tip(clone);

    expect(await ok(folder, 'catch-up')).toContain('the diff is what the user approved');

    expect(tip(clone)).not.toBe(before);
    expect(git(clone, 'merge-base', integration, upstream)).toBe(upstream);
    expect(git(clone, 'branch', '--show-current')).toBe('main');
    expect(git(clone, 'status', '--porcelain')).toBe('');
    expect(await ok(folder, 'status')).toContain(`web: approved, as of commit ${tip(clone).slice(0, 10)}`);
    await ok(folder, 'land-repo', 'web', 'greeting');
    expect(git(remote, 'rev-parse', 'greeting')).toBe(tip(clone));
  });

  it('makes the approval lapse when the content of the diff changes, and "status" says why', async () => {
    const { folder, clone, remote } = await approved({ files: { 'contracts.txt': changed(4, 'E2') }, contracts: lines });
    const upstream = moveMain(remote, { 'contracts.txt': changed(1, 'B2') });

    expect(await ok(folder, 'catch-up')).toContain('it waits for the user again: show final web');

    expect(git(clone, 'merge-base', integration, upstream)).toBe(upstream);
    expect(await ok(folder, 'status')).toContain(
      `web: waits for you, as the diff changed since you approved it, when the main branch was merged in, at ${upstream.slice(0, 10)}`,
    );
    expect((await factory(folder, 'land-repo', 'web', 'greeting')).stderr).toContain('Not approved as it is: web');
    await approveFinal(folder, 'web');
    await ok(folder, 'land-repo', 'web', 'greeting');
    expect(git(remote, 'rev-parse', 'greeting')).toBe(tip(clone));
  });
});

/** Merges the commit into the branch of a fix Ticket as its Implementer does, and settles a conflict with "content". */
function mergeAsImplementer(worktree: string, upstream: string, content: Record<string, string> = {}): void {
  try {
    git(worktree, 'merge', '--no-edit', upstream);
  } catch {
    // Settled below.
  }
  for (const [path, text] of Object.entries(content)) write(worktree, path, text);
  if (git(worktree, 'status', '--porcelain')) commit(worktree, 'Take main in');
}

describe('a main branch that cannot be taken in', () => {
  it('with a conflict makes one fix Ticket, leaves the integration branch, and "catch-up" goes on after it', async () => {
    const { folder, fake, run, clone, remote } = await approved();
    const upstream = moveMain(remote, { 'hello.txt': 'hi\n' });
    const before = tip(clone);

    const said = await ok(folder, 'catch-up');

    expect(said).toContain('fix_1_web is to put it right');
    expect(tip(clone)).toBe(before);
    const ticket = readFileSync(join(folder, 'reports/fix_1_web/ticket.md'), 'utf8');
    expect(ticket).toContain(`git merge ${upstream}`);
    expect(ticket).toContain('## Files in conflict\n\nhello.txt');
    expect((await factory(folder, 'catch-up')).stderr).toContain('Not every Ticket is merged: fix_1_web');
    expect(stateOf(folder).tickets).toHaveLength(2);

    await run('next');
    mergeAsImplementer(builder(folder, 'fix_1_web', fake).worktree, upstream, { 'hello.txt': 'hi and hello\n' });
    await finish(folder, fake, run, 'fix_1_web', {});

    expect(await ok(folder, 'status')).toContain('web: waits for you, as the diff changed');
    await approveFinal(folder, 'web');
    expect(await ok(folder, 'status')).toContain('Next: catch-up');
    expect(await ok(folder, 'catch-up')).toContain('web: main has not moved');
    await ok(folder, 'land-repo', 'web', 'greeting');
    expect(git(remote, 'show', 'greeting:hello.txt')).toBe('hi and hello');
  });

  it('makes a fix Ticket whose diff is not given what others did on main as its own', async () => {
    const { folder, fake, run, remote } = await approved();
    const upstream = moveMain(remote, { 'hello.txt': 'hi\n', 'theirs.txt': 'theirs\n' });
    await ok(folder, 'catch-up');
    // A Ticket that raises a Blocker, so that the fix Ticket is read before it merges.
    write(folder, 'docs/issues/02-b.md', ticket({}));
    await approve(folder, 'breakdown');
    await run('next');
    await builder(folder, '02-b', fake).raise({ inQuestion: ['Story 1'] });

    const { worktree } = builder(folder, 'fix_1_web', fake);
    mergeAsImplementer(worktree, upstream, { 'hello.txt': 'hi and hello\n' });
    const merge = git(worktree, 'rev-parse', 'HEAD');
    const said = await finish(folder, fake, run, 'fix_1_web', {});

    const messageOf = (role: string) =>
      fake.terminals().find((each) => each.labels['factory.ticket'] === 'fix_1_web' && each.labels['factory.role'] === role)!.argv.at(-1)!;
    for (const role of ['deslop', 'reviewer']) {
      expect(messageOf(role), role).toContain(`git diff ${upstream}...HEAD`);
      expect(messageOf(role), role).toContain(`git show --cc ${merge}`);
      expect(messageOf(role), role).not.toContain(`git diff ${integration}...HEAD`);
    }
    const question = readFileSync(/whole message: (.+\.md)/.exec(said)![1]!.trim(), 'utf8');
    expect(question).toContain(`git show --cc ${merge}`);
    expect(question).not.toContain('against the integration branch');
    const diff = readFileSync(/against [^\n]*?: (.+\.diff)/.exec(question)![1]!.trim(), 'utf8');
    expect(diff).toContain('hi and hello');
    expect(diff).not.toContain('theirs');
  });

  it('with checks that fail after the merge makes a fix Ticket with the end of their output', async () => {
    const { folder, clone, remote } = await approved();
    const upstream = moveMain(remote, { broken: 'yes\n' });
    const before = tip(clone);

    expect(await ok(folder, 'catch-up')).toContain('web: main fails "node check.js" once merged in');

    expect(tip(clone)).toBe(before);
    const ticket = readFileSync(join(folder, 'reports/fix_1_web/ticket.md'), 'utf8');
    expect(ticket).toContain(upstream);
    expect(ticket).toContain('the check says no');
    expect(stateOf(folder).landings[0].caughtUp).toBeNull();
  });
});

describe('a "catch-up" that is running', () => {
  it('is the only one, and "pause" ends its checks, after which nothing is changed', async () => {
    const { folder, fake, run, clone, remote } = await approved();
    moveMain(remote, { 'late.txt': 'late\n' });
    const hold = join(folder, '../hold-final_web');
    writeFileSync(hold, '');
    const before = tip(clone);
    const ran = checksOf(folder).length;
    const first = factoryWith(fake.env, folder, 'catch-up');
    while (checksOf(folder).length === ran) await delay(50);

    expect((await factory(folder, 'catch-up')).stderr).toContain('"catch-up" is running already');
    await run('pause');

    expect((await first).stdout).toContain('the Build was paused meanwhile, so nothing is changed');
    expect(tip(clone)).toBe(before);
    expect(stateOf(folder)).toMatchObject({ catchingUp: null, tickets: [{ state: 'merged' }] });
    expect(stateOf(folder).tickets).toHaveLength(1);
    rmSync(hold);
    await run('resume');
    expect(await ok(folder, 'catch-up')).toContain('the diff is what the user approved');
  });
});

describe('a "catch-up" that was killed', () => {
  it('is run again, which ends what it left and catches up', async () => {
    const { folder, clone, remote } = await approved();
    const upstream = moveMain(remote, { 'late.txt': 'late\n' });
    writeFileSync(join(folder, '../linger'), '');
    const before = tip(clone);
    const child = startFactory(folder, 'catch-up');
    const ended = new Promise((done) => child.on('exit', done));
    const pids = join(folder, '../pids.log');
    while (!existsSync(pids) || !stateOf(folder).catchingUp.command) await delay(50);
    child.kill('SIGKILL');
    await ended;
    expect(tip(clone)).toBe(before);

    expect(await ok(folder, 'catch-up')).toContain('the diff is what the user approved');

    for (const pid of readFileSync(pids, 'utf8').split(' ')) expect(() => process.kill(Number(pid), 0)).toThrow();
    expect(git(clone, 'merge-base', integration, upstream)).toBe(upstream);
    expect(stateOf(folder).catchingUp).toBeNull();
  }, 180_000);
});

describe('a push', () => {
  const hook = (repo: string, name: string, script: string) => writeFileSync(join(repo, 'hooks', name), `#!/bin/sh\n${script}\n`, { mode: 0o755 });

  it('that the hooks of the user refuse shows their reason without the secrets of a URL, and can be run again', async () => {
    const { folder, clone, remote } = await approved();
    await ok(folder, 'catch-up');
    hook(join(clone, '.git'), 'pre-push', 'echo "no way to https://bot:s3cret@example.com/x.git?token=abc" >&2\nexit 1');

    const refused = await factory(folder, 'land-repo', 'web', 'greeting');

    expect(refused.stderr).toContain('web is not pushed: the remote has no branch greeting');
    expect(refused.stderr).toContain('no way to https://example.com/x.git?...');
    expect(refused.stderr).not.toContain('s3cret');
    expect(refused.stderr).not.toContain('token=abc');
    rmSync(join(clone, '.git/hooks/pre-push'));
    await ok(folder, 'land-repo', 'web', 'greeting');
    expect(git(remote, 'rev-parse', 'greeting')).toBe(tip(clone));
  });

  it('that is cut off after it arrived counts as pushed when it is run again with the same name, and only then', async () => {
    const { folder, clone, remote } = await approved();
    await ok(folder, 'catch-up');
    const arrived = join(tempDir(), 'arrived');
    hook(remote, 'post-receive', `echo > "${arrived.replaceAll('\\', '/')}"\nsleep 5`);
    const child = startFactory(folder, 'land-repo', 'web', 'greeting');
    const ended = new Promise((done) => child.on('exit', done));
    while (!existsSync(arrived)) await delay(50);
    child.kill();
    await ended;
    // The git that was pushing outlives the script.
    await delay(7000);
    rmSync(join(remote, 'hooks/post-receive'));
    expect(stateOf(folder).landings[0].pushed).toBeNull();

    expect(await ok(folder, 'land-repo', 'web', 'greeting')).toContain('web: pushed');

    expect(stateOf(folder).landings[0].pushed).toMatchObject({ branch: 'greeting', commit: tip(clone) });
    expect((await factory(folder, 'land-repo', 'web', 'other')).stderr).toContain('pushed already, to the branch greeting');
  });
});

describe('the PR text', () => {
  it('is saved with the documents alone, after the push, and then nothing is left but the PR', async () => {
    const { folder, fake, run } = await approved();
    await ok(folder, 'catch-up');
    write(folder, 'docs/pr/web.md', '## Summary\n\nHello.\n');
    expect((await factory(folder, 'save-pr', 'web')).stderr).toContain('Push every changed repo first');
    await ok(folder, 'land-repo', 'web', 'greeting');
    rmSync(join(folder, 'docs/pr/web.md'));
    expect((await factory(folder, 'save-pr', 'web')).stderr).toContain('There is no text in');
    expect(await ok(folder, 'status')).toContain(`web: next: write its PR text to ${join(folder, 'docs/pr/web.md')}, then save-pr web`);

    write(folder, 'docs/pr/web.md', '## Summary\n\nHello.\n');
    write(folder, 'docs/other.md', 'Not part of it.\n');
    write(folder, 'docs/GLOSSARY.md', 'Hello: the greeting.\n');
    await ok(folder, 'save-pr', 'web');

    expect(git(folder, 'show', '--name-only', '--format=', 'HEAD')).toBe('docs/pr/web.md');
    expect(git(folder, 'show', '--name-only', '--format=', 'HEAD~1')).toBe('docs/GLOSSARY.md');
    expect(git(folder, 'status', '--porcelain')).toBe('?? docs/other.md');
    const said = await run('next');
    expect(said).toContain(`web: PR text: ${join(folder, 'docs/pr/web.md')}`);
    expect(said).toContain(`The user opens and merges the PRs. The Feature folder ${folder} can be deleted once they are merged.`);
    await factoryWith(fake.env, folder, 'news');
    const news = await factoryWith(fake.env, folder, 'news');
    expect(news).toMatchObject({ code: 0, stdout: '' });
  });
});

describe('several repos', () => {
  it('are pushed only when all are approved, after one "catch-up" for both', async () => {
    const { folder, fake, run } = await built({ '01-a': { Repo: 'a' }, '02-b': { Repo: 'b' } }, { repos: ['a', 'b'] });
    await run('next');
    await finish(folder, fake, run, '01-a', { 'a.txt': 'a\n' });
    await finish(folder, fake, run, '02-b', { 'b.txt': 'b\n' });
    for (const repo of ['a', 'b']) await finalReviewer(folder, repo, fake).review();
    await run('next');
    await approveFinal(folder, 'a');

    expect((await factory(folder, 'catch-up')).stderr).toContain('Not approved as it is: b');
    await approveFinal(folder, 'b');
    const said = await ok(folder, 'catch-up');
    expect(said).toContain('a: main has not moved');
    expect(said).toContain('b: main has not moved');
    await ok(folder, 'land-repo', 'a', 'greeting');
    const status = await ok(folder, 'status');
    expect(status).toContain('a: pushed to the branch greeting');
    expect(status).toContain('b: next: land-repo b <branch>');
    expect(status).not.toContain('PR text');
    await ok(folder, 'land-repo', 'b', 'greeting');
    expect(await ok(folder, 'status')).toContain('b: next: write its PR text');
  }, 180_000);
});

describe('the guard', () => {
  const script = `node "${resolve(import.meta.dirname, '../src/factory.ts').replaceAll('\\', '/')}"`;

  it('leaves the landing to the Orchestrator, and has the user asked about "land-repo" alone', async () => {
    const { folder } = await built({ [name]: {} });
    const run = (role: string[], command: string) =>
      factoryFed(JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd: folder }), folder, 'guard', ...role, '--in', folder);

    for (const command of ['catch-up', 'land-repo web greeting', 'save-pr web']) {
      expect((await run(['orchestrator'], `${script} ${command}`)).code, command).toBe(0);
      for (const role of ['implementer', 'deslop', 'reviewer']) {
        const refused = await run([role, name], `${script} ${command}`);
        expect(refused.code, `${role} ${command}`).toBe(2);
        expect(refused.stderr).toContain(`Do not run "${command.split(' ')[0]}"`);
      }
    }
    const ask: string = JSON.parse(readFileSync(join(folder, '.claude/settings.json'), 'utf8')).permissions.ask.join(' ');
    expect(ask).toContain('Bash(*factory.ts*land-repo*)');
    expect(ask).not.toMatch(/catch-up|save-pr/);
  });
});

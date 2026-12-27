import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { afterEach, describe, expect, it } from 'vitest';
import { blockerFile, builder, built, deslopped, finalReviewer, reviewer } from './builds.ts';
import { commit, factory, factoryFed, factoryWith, git, ok, startFactoryWith, stateFile, stateOf, tempDir, write, type Herdr } from './support.ts';

const integration = 'factory/greeting/integration';
const name = '01-say-hello';

/** Builds, deslops and checks a Ticket that "next" has opened, and merges it with what else is due. */
async function finish(folder: string, fake: Herdr, run: (...args: string[]) => Promise<string>, ticket: string, file = 'hello.txt') {
  const implementer = builder(folder, ticket, fake);
  implementer.commit(file, `${ticket}\n`);
  await implementer.report();
  await deslopped(folder, fake, ticket);
  return run('next');
}

/** A Build whose only Ticket is merged, so that the final review of "web" is under way. */
async function atFinalReview() {
  const setup = await built({ [name]: {} });
  await setup.run('next');
  const output = await finish(setup.folder, setup.fake, setup.run, name);
  return { ...setup, output, review: finalReviewer(setup.folder, 'web', setup.fake), clone: join(setup.folder, 'web') };
}

describe('after the last merge', () => {
  it('a Reviewer reads the whole diff of the repo in a tab of its own, and one with nothing to fix leaves it to the user', async () => {
    const { folder, fake, run, output, review, clone } = await atFinalReview();

    expect(output).toContain(`${name}: merged`);
    expect(output).toContain('web: being reviewed');
    expect(fake.tabs().at(-1)).toMatchObject({ name: 'web final review' });
    const session = fake.terminals().at(-1)!;
    expect(session.cwd).toBe(review.worktree);
    expect(git(review.worktree, 'rev-parse', 'HEAD')).toBe(git(clone, 'rev-parse', integration));
    expect(git(review.worktree, 'branch', '--show-current')).toBe('');
    expect(git(clone, 'branch', '--show-current')).toBe('main');
    const message = session.argv.at(-1)!;
    const base = git(clone, 'merge-base', integration, 'origin/main');
    for (const pointer of [
      `git diff ${base}...HEAD`,
      join(folder, 'docs/spec.md'),
      join(folder, 'docs/design.md'),
      join(folder, `docs/issues/${name}.md`),
      join(folder, `reports/${name}/report.md`),
      `Report folder: ${review.reports}`,
      'report-review',
      'For the user:',
      'raise no Blocker',
    ]) {
      expect(message).toContain(pointer);
    }

    await review.review({ notes: ['For the user: hello is new'] });
    const after = await run('next');

    expect(after).toContain('web: waits for you');
    expect(fake.tabs().map((tab) => tab.id)).toEqual(['tb-user']);
    const opened = fake.terminals().length;
    await run('next');
    expect(fake.terminals()).toHaveLength(opened);
    expect(stateOf(folder).tickets).toHaveLength(1);
  });
});

const fingerprint = (shown: string) => /Fingerprint: (\w+)/.exec(shown)![1]!;

/** A Build whose "web" waits for the user, with these notes of its final Reviewer. */
async function waiting() {
  const setup = await atFinalReview();
  await setup.review.review();
  await setup.run('next');
  return setup;
}

describe('what the final Reviewer says must be fixed', () => {
  it('becomes one fix Ticket that goes through the life of any Ticket, and the diff is not reviewed again', async () => {
    const { folder, fake, run, review, clone } = await atFinalReview();

    const handed = await review.review({ mustFix: ['No greeting', 'No wave'] });
    expect(handed).toContain('fix_1_web is to fix');
    const output = await run('next');

    expect(output).toContain('web: being fixed, by fix_1_web');
    const fix = join(folder, 'reports/fix_1_web/ticket.md');
    expect(readFileSync(fix, 'utf8')).toContain('## No greeting');
    expect(readFileSync(fix, 'utf8')).toContain('## No wave');
    const implementer = fake.terminals().at(-1)!;
    expect(implementer.argv.at(-1)).toContain(`Ticket: ${fix}`);
    expect(implementer.argv.at(-1)).not.toContain('issues');
    expect(git(folder, 'status', '--porcelain')).toBe('');
    expect(git(folder, 'ls-files', 'docs/issues')).toBe(`docs/issues/${name}.md`);

    const merged = await finish(folder, fake, run, 'fix_1_web', 'greeting.txt');

    expect(merged).toContain('fix_1_web: merged');
    expect(merged).toContain('web: waits for you');
    expect(git(clone, 'show', `${integration}:greeting.txt`)).toBe('fix_1_web');
    const opened = fake.terminals().length;
    await run('next');
    expect(fake.terminals()).toHaveLength(opened);
    const reviewerOfFix = fake.terminals().find((each) => each.argv.includes('fix_1_web reviewer'))!;
    expect(reviewerOfFix.argv.at(-1)).toContain(`Ticket: ${fix}`);
  });
});

describe('the user', () => {
  it('is shown where to read the diff and what was decided alone, and approves what was shown', async () => {
    const { folder, run, clone } = await waiting();

    const shown = await ok(folder, 'show', 'final', 'web');
    const file = join(folder, 'reports/final_web/final.diff');
    expect(shown).toContain(`File: ${file}`);
    expect(readFileSync(file, 'utf8')).toContain('+01-say-hello');
    const base = git(clone, 'merge-base', integration, 'origin/main');
    const head = git(clone, 'rev-parse', integration);
    expect(shown).toContain(`git -C "${clone}" diff ${base}...${head}`);
    expect(shown).toContain('Size: 1 file(s), 1 line(s) added, 0 removed');
    expect(shown).toContain(`${name}:\n  None`);

    const other = await factory(folder, 'approve', 'final', 'web', 'abc');
    expect(other.stderr).toContain('is not what was shown as abc');
    await ok(folder, 'approve', 'final', 'web', fingerprint(shown));
    const output = await run('next');
    expect(output).toContain(`web: approved, as of commit ${head.slice(0, 10)}`);
    expect(output).toContain('The landing is next.');
  });

  it('is asked again when the content of the diff changes, and not when only the commits do', async () => {
    const { folder, clone } = await waiting();
    await ok(folder, 'approve', 'final', 'web', fingerprint(await ok(folder, 'show', 'final', 'web')));
    const other = join(folder, 'worktrees/other');
    git(clone, 'worktree', 'add', '--detach', other, integration);
    const move = () => {
      commit(other, 'Move');
      git(clone, 'branch', '-f', integration, git(other, 'rev-parse', 'HEAD'));
    };

    git(other, 'commit', '--allow-empty', '-m', 'Nothing');
    git(clone, 'branch', '-f', integration, git(other, 'rev-parse', 'HEAD'));
    expect(await ok(folder, 'status')).toContain('web: approved');

    write(other, 'late.txt', 'late\n');
    move();
    expect(await ok(folder, 'status')).toContain('web: waits for you, as the diff changed since you approved it');
  });

  it('sends a repo back, which makes a fix Ticket of their words and drops the approval', async () => {
    const { folder, fake, run } = await waiting();
    const shown = fingerprint(await ok(folder, 'show', 'final', 'web'));
    await ok(folder, 'approve', 'final', 'web', shown);
    const words = 'Say "hi" instead.\n  And wave: git push is not mine.';

    expect(await ok(folder, 'send-back', 'web', words)).toContain('fix_1_web');

    expect(readFileSync(join(folder, 'reports/fix_1_web/ticket.md'), 'utf8')).toContain(words);
    expect(stateOf(folder).finals[0].approval).toBeNull();
    for (const args of [['send-back', 'web', 'more'], ['approve', 'final', 'web', shown]]) {
      const refused = await factory(folder, ...args);
      expect(refused.stderr).toContain('fix Ticket fix_1_web of web is still under way');
    }
    await run('next');
    const merged = await finish(folder, fake, run, 'fix_1_web', 'hi.txt');
    expect(merged).toContain('web: waits for you: show final web');
    expect(fake.terminals().filter((each) => each.argv.includes('web final review'))).toHaveLength(1);
  });

  it('is refused what does not fit', async () => {
    const { folder, review } = await atFinalReview();

    const early = await factory(folder, 'approve', 'final', 'web', fingerprint(await ok(folder, 'show', 'final', 'web')));
    expect(early.stderr).toContain('The final review of web is not done');
    expect((await factory(folder, 'show', 'final', 'api')).stderr).toContain('no final diff of "api"');
    expect((await factory(folder, 'send-back', 'web', '  ')).stderr).toContain('comments');

    const raised = await factoryWith({ FACTORY_ROLE: 'reviewer' }, review.worktree, 'raise-blocker', 'x.md');
    expect(raised.stderr).toContain('A final review raises no Blocker');
    const bad = await review.tryReview('## Notes\n\nNone\n');
    expect(bad.stderr).toContain('## Must fix');
  });
});

describe('a final Reviewer that ends its turn', () => {
  it('is named to the Orchestrator, and in "status"', async () => {
    const { folder, fake } = await atFinalReview();
    const terminal = fake.terminals().at(-1)!.address;
    fake.set(terminal, { status: { state: 'done' } });

    expect((await factoryWith(fake.env, folder, 'status')).stdout).toContain('finished its turn without "report-review"');
    await factoryWith(fake.env, folder, 'turn-ended', 'reviewer', 'final_web', '--in', folder);

    const told = fake.calls().filter(([program, verb, to]) => program === 'hc' && verb === 'send' && to === 't1');
    expect(told.at(-1)![3]).toContain('web: its final Reviewer ended its turn without "report-review"');
  });
});

describe('the guard', () => {
  const run = (folder: string, role: string[], command: string) =>
    factoryFed(
      JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd: folder }),
      folder,
      'guard',
      ...role,
      '--in',
      folder,
    );
  const script = `node "${resolve(import.meta.dirname, '../src/factory.ts').replaceAll('\\', '/')}"`;

  it('leaves "send-back" to the Orchestrator alone', async () => {
    const { folder } = await atFinalReview();

    expect((await run(folder, ['orchestrator'], `${script} send-back web 'no'`)).code).toBe(0);
    for (const role of ['implementer', 'deslop', 'reviewer']) {
      const refused = await run(folder, [role, name], `${script} send-back web 'no'`);
      expect(refused.code).toBe(2);
      expect(refused.stderr).toContain('Do not run "send-back"');
    }
    const settings = JSON.parse(readFileSync(join(folder, '.claude/settings.json'), 'utf8'));
    expect(settings.permissions.ask.join()).not.toContain('send-back');
  });
});

describe('several repos', () => {
  it('are reviewed at the same time, at most three, and only those that changed', async () => {
    const tickets = { '01-a': { Repo: 'a' }, '02-b': { Repo: 'b' }, '03-c': { Repo: 'c' }, '04-d': { Repo: 'd' } };
    const { folder, fake, run } = await built(tickets, { repos: ['a', 'b', 'c', 'd'] });
    await run('next');
    for (const ticket of ['01-a', '02-b', '03-c']) await finish(folder, fake, run, ticket);
    await run('next');
    const reviewing = () => stateOf(folder).finals.map((each: { repo: string }) => each.repo);
    expect(reviewing()).toEqual([]);

    const output = await finish(folder, fake, run, '04-d');

    expect(reviewing()).toEqual(['a', 'b', 'c']);
    expect(output).toContain('d: being reviewed, which has not started');
    await finalReviewer(folder, 'a', fake).review();
    await run('next');
    expect(reviewing()).toEqual(['a', 'b', 'c', 'd']);
  }, 180_000);

  it('are not asked about when they did not change', async () => {
    const { folder, fake, run } = await built({ '01-a': { Repo: 'a' } }, { repos: ['a', 'b'] });
    await run('next');

    const output = await finish(folder, fake, run, '01-a');

    expect(output).toContain('a: being reviewed');
    expect(output).not.toContain('  b: ');
  });
});

describe('a paused Build', () => {
  const calls = (fake: Herdr, verb: string, terminal: string) =>
    fake.calls().filter((call) => call[0] === 'hc' && call[1] === verb && call[2] === terminal);

  it('interrupts the final Reviewer, asks it to read again after "resume", and takes what the user says meanwhile', async () => {
    const { folder, fake, run, review } = await atFinalReview();
    const terminal = fake.terminals().at(-1)!.address;

    await run('pause');

    expect(calls(fake, 'interrupt', terminal)).toHaveLength(1);
    fake.set(terminal, { status: { state: 'idle' } });
    expect((await review.tryReview()).stderr).toContain('No final review of web is expected');
    await run('next');
    expect(calls(fake, 'send', terminal)).toEqual([]);
    await run('send-back', 'web', 'Wave too.');
    const opened = fake.terminals().length;
    await run('next');
    expect(fake.terminals()).toHaveLength(opened);

    await run('resume');
    expect(await run('next')).toContain('web: its final Reviewer reads again');
    expect(calls(fake, 'send', terminal).at(-1)![3]).toContain("about your final review of web: read again.");
    await review.review();
    expect(stateOf(folder).finals[0].read).not.toBeNull();
  });

  it('takes the report of one that could not be interrupted, and the fix Ticket waits', async () => {
    const { folder, fake, run, review } = await atFinalReview();
    const terminal = fake.terminals().at(-1)!.address;
    fake.set(terminal, { status: { state: 'blocked', msg: 'Bash' } });

    expect(await run('pause')).toContain('web: its final Reviewer is not interrupted yet');
    await review.review({ mustFix: ['No greeting'] });
    const opened = fake.terminals().length;
    await run('next');

    expect(calls(fake, 'interrupt', terminal)).toEqual([]);
    expect(stateOf(folder).tickets[1]).toMatchObject({ name: 'fix_1_web', state: 'ready' });
    expect(fake.terminals()).toHaveLength(opened);
  });

  it('starts no final review', async () => {
    const { folder, fake, run } = await built({ [name]: {} }, { reviews: 'by hand' });
    await run('next');
    const implementer = builder(folder, name, fake);
    implementer.commit('hello.txt', 'hello\n');
    await implementer.report();
    await deslopped(folder, fake, name);
    await run('next');
    fake.answer('hc run', { code: 1, output: 'no' });
    await reviewer(folder, name, fake).review();
    await run('next');
    fake.answer('hc run', undefined);
    await run('pause');
    const opened = fake.terminals().length;

    await run('next');
    expect(fake.terminals()).toHaveLength(opened);
    await run('resume');
    await run('next');
    expect(fake.terminals()).toHaveLength(opened + 1);
  });
});

describe('a final Reviewer whose first message was lost', () => {
  it('is sent it again by "next"', async () => {
    const { folder, fake, run } = await atFinalReview();
    const session = fake.terminals().at(-1)!;
    fake.set(session.address, { status: { state: 'idle' } });
    const state = stateOf(folder);
    state.finals[0].session.startedAt = new Date(Date.now() - 300_000).toISOString();
    writeFileSync(stateFile(folder), JSON.stringify(state));

    expect(await run('next')).toContain('its final Reviewer never got its first message, which is sent again');

    const sent = fake.calls().filter((call) => call[1] === 'send' && call[2] === session.address);
    expect(sent.map((call) => call[3])).toEqual([session.argv.at(-1)]);
  });
});

describe('"news" while the user reads', () => {
  /** Those that a failed test leaves, which would hold its folder. */
  const left: (() => Promise<void>)[] = [];
  afterEach(async () => {
    for (const stop of left.splice(0)) await stop();
  });

  /** A "news" that looks, with the git processes it has started so far. */
  function looking(folder: string, fake: Herdr) {
    const trace = join(tempDir(), 'trace.json');
    const child = startFactoryWith({ ...fake.env, GIT_TRACE2_EVENT: trace }, folder, 'news');
    let ended = false;
    const exit = new Promise<void>((done) => child.on('exit', () => ((ended = true), done())));
    const started = () =>
      existsSync(trace) ? readFileSync(trace, 'utf8').split('\n').filter((line) => line.includes('"event":"start"')).length : 0;
    const stop = async () => {
      if (ended) return;
      child.kill();
      await exit;
    };
    left.push(stop);
    return { started, exit, ended: () => ended, stop };
  }

  /** Long enough for several looks. */
  const severalLooks = () => delay(13_000);

  /** Moves the integration branch as git does it without the script, by a commit with other content. */
  function move(folder: string, file: string) {
    const clone = join(folder, 'web');
    const other = join(folder, `worktrees/${file}`);
    git(clone, 'worktree', 'add', '--detach', other, integration);
    write(other, file, `${file}\n`);
    commit(other, `Add ${file}`);
    git(clone, 'branch', '-f', integration, git(other, 'rev-parse', 'HEAD'));
  }

  it('starts no git process for a diff it has, and still notices a branch that moved, packed or not', async () => {
    const { folder, fake } = await waiting();
    expect((await factoryWith(fake.env, folder, 'news')).stdout).toContain('web: it waits for the user');
    git(join(folder, 'web'), 'pack-refs', '--all');

    const first = looking(folder, fake);
    await severalLooks();
    expect(first.ended()).toBe(false);
    // Where the branch left the main branch, and the diff: once each.
    expect(first.started()).toBe(2);

    move(folder, 'late.txt');
    await first.exit;
    expect(first.started()).toBe(4);

    const second = looking(folder, fake);
    await severalLooks();
    move(folder, 'later.txt');
    git(join(folder, 'web'), 'pack-refs', '--all');
    await second.exit;
    expect(second.started()).toBeLessThanOrEqual(6);
  }, 180_000);

  it('reads an approved document from git once, also while one is not as approved', async () => {
    const { folder, fake } = await waiting();
    const spec = readFileSync(join(folder, 'docs/spec.md'), 'utf8');
    write(folder, 'docs/spec.md', `${spec}3. As a user, I want more.\n`);
    await factoryWith(fake.env, folder, 'news');

    const news = looking(folder, fake);
    await severalLooks();
    const once = news.started();
    await severalLooks();
    expect(news.started()).toBe(once);
    await news.stop();
  }, 180_000);
});

describe('a Blocker, and documents that are not approved', () => {
  it('the Impact check of a fix Ticket is pointed to its own file', async () => {
    const contracts = ['Greeting'];
    const setup = await built({ '01-a': { Repo: 'a' }, '02-b': { Repo: 'b' } }, { repos: ['a', 'b'], contracts });
    const { folder, fake, run } = setup;
    await run('next');
    await finish(folder, fake, run, '01-a');
    await finish(folder, fake, run, '02-b');
    await finalReviewer(folder, 'a', fake).review({ mustFix: ['No greeting'] });
    await finalReviewer(folder, 'b', fake).review({ mustFix: ['No wave'] });
    await run('next');
    await builder(folder, 'fix_1_a', fake).raise({ inQuestion: contracts });

    const said = await finish(folder, fake, run, 'fix_2_b', 'wave.txt');

    const id = /impact fix_2_b ([0-9a-f]{12}) /.exec(said)![1]!;
    const asked = readFileSync(join(folder, `reports/fix_2_b/impact-${id}.md`), 'utf8');
    expect(asked).toContain(`Ticket: ${join(folder, 'reports/fix_2_b/ticket.md')}`);
    expect(asked).not.toContain('issues');
  }, 180_000);

  it('a fix Ticket can raise one, and its Amendment leaves the fix Ticket where it is', async () => {
    const { folder, fake, run, review } = await atFinalReview();
    await review.review({ mustFix: ['No greeting'] });
    await run('next');
    await builder(folder, 'fix_1_web', fake).tryRaise(blockerFile({ inQuestion: ['Story 1'] }));

    const draft = join(folder, 'drafts/blocker-1/docs');
    await ok(folder, 'draft-amendment', '1');
    write(draft, 'spec.md', readFileSync(join(draft, 'spec.md'), 'utf8').replace('a greeting.', 'a friendly greeting.'));
    const proposed = await factoryWith(fake.env, folder, 'propose-amendment', '1');
    expect(proposed.stderr).toBe('');
    await ok(folder, 'approve', 'amendment', '1', fingerprint(proposed.stdout), 'be friendly');

    expect(stateOf(folder).tickets.map((each: { name: string }) => each.name)).toEqual([name, 'fix_1_web']);
    await run('next');
    const merged = await finish(folder, fake, run, 'fix_1_web', 'greeting.txt');
    expect(merged).toContain('fix_1_web: merged');
  });

  it('no review starts while a document is not approved as it is', async () => {
    const { folder, fake, run } = await built({ [name]: {} }, { reviews: 'by hand' });
    await run('next');
    const implementer = builder(folder, name, fake);
    implementer.commit('hello.txt', 'hello\n');
    await implementer.report();
    await deslopped(folder, fake, name);
    await run('next');
    // The last Ticket merges, and no tab can be opened for the final Reviewer yet.
    fake.answer('hc run', { code: 1, output: 'no' });
    await reviewer(folder, name, fake).review();
    expect(await run('next')).toContain('web: no tab could be opened for its final Reviewer');
    fake.answer('hc run', undefined);
    const opened = fake.terminals().length;
    const spec = readFileSync(join(folder, 'docs/spec.md'), 'utf8');

    write(folder, 'docs/spec.md', `${spec}3. As a user, I want more.\n`);
    await run('next');
    expect(fake.terminals()).toHaveLength(opened);

    write(folder, 'docs/spec.md', spec);
    await run('next');
    expect(fake.terminals()).toHaveLength(opened + 1);
  });
});

describe('a final Reviewer whose session ended', () => {
  const reviewers = (fake: Herdr) => fake.terminals().filter((each) => each.labels['factory.ticket'] === 'final_web');
  const flag = (argv: string[], name: string) => argv[argv.indexOf(name) + 1];
  const sessionOf = (folder: string) => stateOf(folder).finals[0].session;
  const end = (folder: string, fake: Herdr) => fake.set(sessionOf(folder).terminal, { state: 'finished' });

  it('is resumed and told so, and its review is then taken', async () => {
    const { folder, fake, run, review } = await atFinalReview();
    const [first] = reviewers(fake);
    end(folder, fake);
    expect(await run('status')).toContain('"next" opens it again');
    expect((await factoryWith(fake.env, folder, 'news')).stdout).toContain('web: "next" has something to do, to open the session in the tab "web final review" again');

    await run('next');
    await run('next');

    const [, again, ...more] = reviewers(fake);
    expect(more).toEqual([]);
    expect(flag(again!.argv, '--resume')).toBe(flag(first!.argv, '--session-id'));
    expect(flag(again!.argv, '--tools')).toBe(flag(first!.argv, '--tools'));
    expect(again!.argv).toHaveLength(first!.argv.length);
    expect(again!.argv.at(-1)).toContain('about your final review of web: your session had ended');
    expect(again!.argv.at(-1)).toContain('report-review');
    expect(fake.tabs().map((tab) => tab.name)).toEqual(['1', 'web final review']);
    await review.review();
    expect(await run('next')).toContain('web: waits for you');
  });

  it('is started anew once when it cannot be resumed, then left to the user, until it has handed over', async () => {
    const { folder, fake, run } = await atFinalReview();
    const again = async () => {
      end(folder, fake);
      await run('next');
      return reviewers(fake);
    };
    const [first] = await again();
    const [, , anew] = await again();

    expect(flag(anew!.argv, '--session-id')).not.toBe(flag(first!.argv, '--session-id'));
    expect(anew!.argv.at(-1)).toContain('You are the final Reviewer of the repo web');
    expect(anew!.argv.at(-1)).toContain('Another session had begun this work');
    expect(await again()).toHaveLength(3);
    expect(await run('status')).toContain('has ended without "report-review"');
    expect((await factoryWith(fake.env, folder, 'news')).stdout).toContain('Tell the user.');

    expect(await run('status')).toContain('run "build" and "next" to try again');
    expect(await run('build')).toContain('web: the session of its final Reviewer is tried again');
    await run('next');
    expect(reviewers(fake)).toHaveLength(4);
  });

  it('is not opened while the Build is paused', async () => {
    const { folder, fake, run } = await atFinalReview();
    await run('pause');
    end(folder, fake);

    await run('next');
    expect(reviewers(fake)).toHaveLength(1);

    await run('resume');
    await run('next');
    expect(reviewers(fake)).toHaveLength(2);
  });

  it('is not opened twice when "next" was killed while it opened it', async () => {
    const { folder, fake, run } = await atFinalReview();
    end(folder, fake);
    fake.answer('hc run', { stall: 5000 });
    const running = startFactoryWith(fake.env, folder, 'next');
    while (reviewers(fake).length < 2) await delay(50);
    running.kill('SIGKILL');
    await new Promise((done) => running.on('exit', done));
    fake.answer('hc run', undefined);

    await run('next');

    expect(reviewers(fake)).toHaveLength(2);
    expect(stateOf(folder).finals[0]).toMatchObject({ job: null, session: { terminal: reviewers(fake)[1]!.address, resumed: true } });
  });

  it('of a fix Ticket is opened again like any, with its own Ticket file', async () => {
    const { folder, fake, run, review } = await atFinalReview();
    await review.review({ mustFix: ['No greeting'] });
    await run('next');
    const implementer = stateOf(folder).tickets[1].sessions.implementer;
    fake.set(implementer.terminal, { state: 'finished' });

    await run('next');

    const again = fake.terminals().at(-1)!;
    expect(flag(again.argv, '--resume')).toBe(implementer.id);
    expect(again.argv.at(-1)).toContain(`Your Ticket: ${join(folder, 'reports/fix_1_web/ticket.md')}`);
  });
});

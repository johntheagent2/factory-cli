import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { approvedFeature, builder, built, checksOf, deslopped } from './builds.ts';
import { approve, ticket } from './documents.ts';
import { factory, factoryWith, git, ok, stateOf, write } from './support.ts';

const plugin = resolve(import.meta.dirname, '..');

describe('the Build from start to merge', () => {
  it('opens a tab with an Implementer in a worktree of its own, checks what it reports, merges and closes the tab', async () => {
    const { folder, fake, run } = await built({ '01-say-hello': {} });

    const first = await run('next');

    const worktree = join(folder, 'worktrees/01-say-hello');
    expect(git(worktree, 'symbolic-ref', '--short', 'HEAD')).toBe('factory/greeting/01-say-hello');
    const [terminal] = fake.terminals();
    const [, tab] = fake.tabs();
    expect(tab).toMatchObject({ name: '01-say-hello', terminals: [terminal!.address] });
    expect(terminal!.cwd).toBe(worktree);
    expect(first).toContain('01-say-hello: running, step build');
    expect(first).toContain("waits for: the Implementer's report");

    const implementer = builder(folder, '01-say-hello', fake);
    implementer.commit('hello.txt', 'hello\n');
    await implementer.report('I built it.\n\n## Choices made alone\n\nThe greeting is lowercase.\n');
    expect(stateOf(folder).tickets[0]).toMatchObject({ state: 'running', step: 'deslop' });
    await deslopped(folder, fake, '01-say-hello');

    const second = await run('next');

    const clone = join(folder, 'web');
    const merged = 'factory/greeting/integration';
    expect(git(clone, 'show', `${merged}:hello.txt`)).toBe('hello');
    expect(git(clone, 'log', '-1', '--format=%P', merged).split(' ')).toHaveLength(2);
    expect(git(clone, 'symbolic-ref', '--short', 'HEAD')).toBe('main');
    expect(second).toContain('01-say-hello: merged');
    expect(stateOf(folder).tickets[0]).toMatchObject({ state: 'merged', step: null });
    expect(checksOf(folder)).toEqual(['01-say-hello']);
    expect(fake.tabs().map((each) => each.name)).toEqual(['1', 'web final review']);
    expect(existsSync(worktree)).toBe(true);
    expect(await run('status')).toContain('The greeting is lowercase.');
  });

  it('changes nothing when next runs again with nothing new', async () => {
    const { folder, fake, run } = await built({ '01-say-hello': {} });
    await run('next');
    const before = JSON.stringify(stateOf(folder));
    const opened = fake.terminals().length;

    const output = await run('next');

    expect(JSON.stringify(stateOf(folder))).toBe(before);
    expect(fake.terminals()).toHaveLength(opened);
    expect(output).toContain('01-say-hello: running, step build');
  });
});

describe('the session of an Implementer', () => {
  it('starts with pointers, the plugin and the instructions of its repo, and nothing of the user', async () => {
    const { folder, fake, run } = await built({ '01-say-hello': {} });

    await run('next');

    const [terminal] = fake.terminals();
    const worktree = join(folder, 'worktrees/01-say-hello');
    const reports = join(folder, 'reports/01-say-hello');
    const session = stateOf(folder).tickets[0].sessions.implementer;
    expect(terminal!.labels).toMatchObject({ 'herdr.space': 'sp-1', 'factory.feature': 'greeting' });
    const start = fake.calls().find((call) => call[1] === 'run')!;
    expect(start.slice(start.indexOf('--parent'), start.indexOf('--parent') + 3)).toEqual(['--parent', 't1', '--outlive-parent']);

    const argv = terminal!.argv;
    const after = (flag: string) => argv[argv.indexOf(flag) + 1];
    expect(argv[0]).toBe('claude');
    expect(after('--model')).toBe('sonnet');
    expect(after('--effort')).toBe('medium');
    expect(after('--permission-mode')).toBe('auto');
    expect(after('--setting-sources')).toBe('project');
    expect(argv).toContain('--strict-mcp-config');
    expect(after('--plugin-dir')).toBe(plugin);
    expect(after('--add-dir')).toBe(reports);
    expect(after('--tools')).toBe('Read,Edit,Write,Glob,Grep,Bash,PowerShell,Skill');
    expect(after('--session-id')).toBe(session.id);
    expect(after('--name')).toBe('01-say-hello');
    expect(session).toMatchObject({ terminal: terminal!.address, tab: fake.tabs()[1]!.id });
    expect(readFileSync(after('--append-system-prompt-file'), 'utf8')).toContain('## Choices made alone');

    const settings = JSON.parse(readFileSync(after('--settings'), 'utf8'));
    expect(after('--settings')).toBe(join(folder, 'sessions/01-say-hello-implementer.json'));
    expect(settings).toMatchObject({
      autoMemoryEnabled: false,
      attribution: false,
      disableClaudeAiConnectors: true,
      syncClaudeAiSkills: false,
      syncClaudeAiPlugins: false,
      disableBundledSkills: true,
      autoContinueAtUsageLimit: false,
      permissions: { blockWritesOutsideWorkingDirectories: true },
      env: {
        CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1',
        FACTORY_FOLDER: folder,
        FACTORY_ROLE: 'implementer',
        FACTORY_TICKET: '01-say-hello',
      },
    });
    const rule = (path: string) => `//${path.replaceAll('\\', '/').replace(/^([a-z]):/i, (_, drive) => drive.toLowerCase())}/**`;
    expect(settings.permissions.allow).toEqual(
      expect.arrayContaining([`Read(${rule(join(folder, 'docs'))})`, `Read(${rule(join(folder, 'web'))})`]),
    );
    expect(settings.permissions.deny).toEqual(
      expect.arrayContaining([`Edit(${rule(join(folder, 'docs'))})`, `Edit(${rule(join(folder, 'web'))})`, 'Bash(git push:*)']),
    );
    const forward = folder.replaceAll('\\', '/');
    expect(settings.claudeMdExcludes).toEqual(expect.arrayContaining([`${forward}/CLAUDE.md`, `${forward}/web/**/CLAUDE.md`]));
    expect(settings.claudeMdExcludes).not.toContain(`${worktree.replaceAll('\\', '/')}/CLAUDE.md`);

    const message = argv.at(-1)!;
    for (const pointer of ['docs/spec.md', 'docs/design.md', 'docs/issues/01-say-hello.md']) {
      expect(message).toContain(join(folder, pointer));
    }
    expect(message).toContain(reports);
    expect(message).toContain('node check.js');
    expect(message).toContain(`node "${join(plugin, 'src/factory.ts')}" report-done`);
    expect(message).not.toContain('As a user');
    expect(git(folder, 'status', '--porcelain')).toBe('');
  });
});

describe('build', () => {
  it('refuses without the three approvals, or while a command is not proven', async () => {
    const { folder } = await approvedFeature({ '01-say-hello': {} }, { approve: ['spec', 'design'], prove: false });

    const { code, stderr } = await factory(folder, 'build');

    expect(code).not.toBe(0);
    expect(stderr).toContain('The breakdown is not approved');
    expect(stderr).toContain('Run "prove"');
    expect(stateOf(folder).build).toBeNull();
  });

  it('refuses a document that was changed after its approval', async () => {
    const { folder } = await approvedFeature({ '01-say-hello': {} });
    write(folder, 'docs/design.md', `${readFileSync(join(folder, 'docs/design.md'), 'utf8')}\nMore.\n`);

    const { stderr } = await factory(folder, 'build');

    expect(stderr).toContain('The design is lapsed');
  });

  it('puts the Tickets of the approved commit in the state, and changes nothing the second time', async () => {
    const { folder, fake } = await built({ '01-say-hello': {}, '02-wave': { 'Blocked by': '01' } });
    expect(stateOf(folder).tickets).toMatchObject([
      { name: '01-say-hello', repo: 'web', state: 'ready', step: null },
      { name: '02-wave', state: 'waiting', dependencies: ['01-say-hello'] },
    ]);
    const before = JSON.stringify(stateOf(folder));

    const { code, stdout } = await factoryWith(fake.env, folder, 'build');

    expect(code).toBe(0);
    expect(stdout).toContain('started already');
    expect(JSON.stringify(stateOf(folder))).toBe(before);
  });

  it('refuses confirm-repo and prove once it has started', async () => {
    const { folder } = await built({ '01-say-hello': {} });

    for (const args of [['prove'], ['confirm-repo', 'web', '--change', '--no-git-network', '--test=node check.js']]) {
      const { code, stderr } = await factory(folder, ...args);
      expect(code).not.toBe(0);
      expect(stderr).toContain('The Build has started');
    }
  });
});

describe('status before the Build', () => {
  it('says nothing of Tickets', async () => {
    const { folder } = await approvedFeature({ '01-say-hello': {} });

    expect(await ok(folder, 'status')).not.toContain('Tickets:');
  });
});

describe('a name of a Ticket that does not exist', () => {
  it('is refused with the names that there are', async () => {
    const { folder, fake } = await built({ '01-a': {}, '02-b': {} });

    for (const args of [['accept-review', '03-c', 'fine'], ['start-over', '03-c'], ['impact', '03-c', 'x', '1', 'unclear', 'why']]) {
      const { code, stderr } = await factoryWith(fake.env, folder, ...args);

      expect(code, args[0]).not.toBe(0);
      expect(stderr).toContain('The Build has no Ticket "03-c". The Tickets are: 01-a, 02-b.');
    }
  });
});

describe('a breakdown that is approved again during the Build', () => {
  const approval = (folder: string) => stateOf(folder).approvals.breakdown.commit;

  it('is what is built: a Ticket that has not begun is changed, and a new one is added', async () => {
    const { folder, fake, run } = await built({ '01-a': {}, '02-b': { 'Blocked by': '01' } });
    await run('next');

    write(folder, 'docs/issues/02-b.md', ticket({ 'Blocked by': 'None', Provides: 'Story 2' }));
    write(folder, 'docs/issues/03-c.md', ticket({ 'Blocked by': '02' }));
    await approve(folder, 'breakdown');

    expect(stateOf(folder).tickets).toMatchObject([
      { name: '01-a', state: 'running' },
      { name: '02-b', state: 'ready', dependencies: [], provides: ['Story 2'] },
      { name: '03-c', state: 'waiting', dependencies: ['02-b'] },
    ]);
    await run('next');
    expect(fake.terminals().map((each) => each.labels['factory.ticket'])).toEqual(['01-a', '02-b']);
  });

  it.each([
    ['changes', (folder: string) => write(folder, 'docs/issues/01-a.md', ticket({ Provides: 'Story 1' }))],
    ['removes', (folder: string) => rmSync(join(folder, 'docs/issues/01-a.md'))],
  ])('is refused, with nothing changed, when it %s a Ticket that has begun', async (_how, change) => {
    const { folder, run } = await built({ '01-a': {}, '02-b': {} });
    await run('next');
    const before = { tickets: stateOf(folder).tickets, approval: approval(folder), head: git(folder, 'rev-parse', 'HEAD') };

    change(folder);
    write(folder, 'docs/issues/03-c.md', ticket({}));
    const shown = await ok(folder, 'show', 'breakdown');
    const { code, stderr } = await factory(folder, 'approve', 'breakdown', /Fingerprint: (\w+)/.exec(shown)![1]!);

    expect(code).not.toBe(0);
    expect(shown).toContain('Approving it would be refused');
    expect(stderr).toContain('put docs/issues/01-a.md back');
    expect(stderr).toContain('an Amendment, once a Blocker is open');
    expect({ tickets: stateOf(folder).tickets, approval: approval(folder), head: git(folder, 'rev-parse', 'HEAD') }).toEqual(before);
  });
});

describe('the decisions of a Feature', () => {
  it('are named to the Implementer, the Reviewer and the final Reviewer beside the glossary, when there are some', async () => {
    const { folder, fake, run } = await built({ '01-a': {} });
    write(folder, 'docs/GLOSSARY.md', 'terms\n');
    write(folder, 'docs/adr/0001-greet.md', 'Greet.\n');
    await run('next');
    const implementer = builder(folder, '01-a', fake);
    implementer.commit('a.txt', 'a\n');
    await implementer.report();
    await deslopped(folder, fake, '01-a');
    await run('next');
    await run('next');

    const named = fake.terminals().filter((each) => each.labels['factory.role'] !== 'deslop');
    expect(named.map((each) => each.labels['factory.role'])).toEqual(['implementer', 'reviewer', 'reviewer']);
    for (const { argv } of named) expect(argv.at(-1)).toContain(`Decisions: ${join(folder, 'docs', 'adr')}`);
  });
});

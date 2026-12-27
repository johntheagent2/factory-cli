import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { factory, factoryWith, git, herdr, ok, repo, tempDir } from './support.ts';

const plugin = resolve(import.meta.dirname, '..');

/** The window as `herdr-app ls` prints it, with the terminal "t1" in the second space. */
const window = JSON.stringify({
  spaces: [
    { id: 'sp-other', tabs: [{ id: 'tb-1', terminals: [{ terminal: 't9' }] }] },
    { id: 'sp-mine', tabs: [{ id: 'tb-2', terminals: [{ terminal: 't2' }] }, { id: 'tb-3', terminals: [{ terminal: 't1' }] }] },
  ],
});

let folder: string;

beforeAll(async () => {
  const web = repo('web');
  const work = tempDir();
  await ok(work, 'init', 'greeting', web.checkout);
  folder = join(work, 'greeting');
});

describe('init', () => {
  it('asks the user, in every shell and anywhere in a line, for each command that is a decision of theirs', () => {
    const settings = JSON.parse(readFileSync(join(folder, '.claude/settings.json'), 'utf8'));

    expect(settings.permissions.ask.sort()).toEqual(
      [
        'Bash(*factory.ts*answer*)',
        'Bash(*factory.ts*approve*)',
        'Bash(*factory.ts*confirm-repo*)',
        'Bash(*factory.ts*land-repo*)',
        'Bash(*factory.ts*start-over*)',
        'PowerShell(*factory.ts*answer*)',
        'PowerShell(*factory.ts*approve*)',
        'PowerShell(*factory.ts*confirm-repo*)',
        'PowerShell(*factory.ts*land-repo*)',
        'PowerShell(*factory.ts*start-over*)',
      ].sort(),
    );
    expect(git(folder, 'ls-files', '.claude')).toBe('.claude/settings.json');
  });

  it('asks for each decision, and not for a line that only has a word like one of them', () => {
    const settings = JSON.parse(readFileSync(join(folder, '.claude/settings.json'), 'utf8'));
    const rules = (settings.permissions.ask as string[]).map((rule) => {
      const pattern = /^\w+\((.*)\)$/.exec(rule)![1]!;
      const parts = pattern.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'));
      return { name: /factory\.ts\*(.+)\*$/.exec(pattern)![1]!, matches: new RegExp(`^${parts.join('.*')}$`) };
    });
    const line = (command: string) => `node "C:/plugin/src/factory.ts" ${command}`;

    for (const { name, matches } of rules) expect(line(`${name} web x`)).toMatch(matches);
    for (const command of ["send-back web 'the landing page is wrong'", 'show final island']) {
      for (const { matches } of rules) expect(line(command)).not.toMatch(matches);
    }
  });

  it('asks for no command that is no decision, as none has the name of one in its own', async () => {
    const settings = JSON.parse(readFileSync(join(folder, '.claude/settings.json'), 'utf8'));
    const decisions = (settings.permissions.ask as string[]).map((rule) => /factory\.ts\*(.+)\*\)$/.exec(rule)![1]);
    // The usage lists every command, one to a line.
    const usage = (await factory(folder)).stderr.split('Usage:')[1];
    const names = [...usage.matchAll(/^ {2}([a-z-]+)/gm)].map((found) => found[1]);
    const others = names.filter((name) => !decisions.includes(name));

    expect(names).toEqual(expect.arrayContaining([...decisions, 'init', 'status']));
    expect(others.filter((other) => decisions.some((decision) => other.includes(decision)))).toEqual([]);
  });
});

describe('open', () => {
  it('opens a focused tab of the Feature in the space of this terminal, with Claude Code and the plugin', async () => {
    const fake = herdr({ 'herdr-app ls': { output: window } });

    const { code } = await factoryWith(fake.env, join(folder, 'web'), 'open');

    expect(code).toBe(0);
    const [first, second] = fake.calls();
    expect(first).toEqual(['herdr-app', 'ls']);
    expect(second.slice(0, 3)).toEqual(['herdr-app', 'do', 'tab.new']);
    expect(JSON.parse(second[3])).toEqual({
      space: 'sp-mine',
      name: 'greeting',
      folder,
      argv: ['claude', '--plugin-dir', plugin],
      focus: true,
    });
  });

  it.each([
    ['outside a Herdr terminal', {}, ''],
    ['while no window is reachable', { 'herdr-app ls': { code: 1, output: 'no window' } }, 't1'],
    ['from a terminal that no space shows', { 'herdr-app ls': { output: window } }, 't5'],
    ['when the tab cannot be made', { 'herdr-app ls': { output: window }, 'herdr-app do': { code: 1 } }, 't1'],
  ])('refuses %s, and says how to start Claude Code by hand', async (_, answers, terminal) => {
    const fake = herdr(answers, terminal);

    const { code, stderr } = await factoryWith(fake.env, folder, 'open');

    expect(code).not.toBe(0);
    expect(stderr).toContain('Refused:');
    expect(stderr).toContain(`cd "${folder}"`);
    expect(stderr).toContain(`claude --plugin-dir "${plugin}"`);
  });
});

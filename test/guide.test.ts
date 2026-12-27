import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { factory, tempDir } from './support.ts';

// What the user is told to type, held against what there is. Like test/skills.test.ts it reads the plugin's own files;
// the table of commands is the one the script prints.
const plugin = resolve(import.meta.dirname, '..');
const read = (...path: string[]) => readFileSync(join(plugin, ...path), 'utf8').replaceAll('\r\n', '\n');

/** The command table: each command with the flags its usage line names. */
let table: Map<string, string[]>;

beforeAll(async () => {
  const { stderr } = await factory(tempDir());
  const lines = stderr.split('\n').filter((line) => line.startsWith('  '));
  table = new Map(lines.map((line) => [line.trim().split(' ')[0]!, line.match(/--[a-z-]+/g) ?? []]));
});

/** Words that begin a piece of code in the guide and are no command of the script: other programs, and the examples. */
const otherWords = ['auto', 'cents', 'claude', 'git', 'hc', 'herdr-app', 'node', 'npm', 'price', 'shop', 'store'];

/**
 * The commands of the script that a text names: what follows "factory.ts" on a line, what a line of output says to run,
 * and every piece of inline code that begins with a plain word.
 */
function commandsIn(text: string): { name: string; line: string }[] {
  const named: { name: string; line: string }[] = [];
  const add = (name: string, line: string) => named.push({ name, line });
  for (const [line, name] of text.matchAll(/factory\.ts"? ([a-z][a-z-]*)[^\n]*/g)) add(name!, line);
  for (const [line, name] of text.matchAll(/\b(?:Run|run|with) "([a-z][a-z-]*)[^"\n]*"/g)) add(name!, line);
  const prose = text.replaceAll(/^ *```[\s\S]*?^ *```$/gm, '');
  for (const [, code] of prose.matchAll(/`([^`\n]+)`/g)) {
    const name = /^([a-z]+(?:-[a-z]+)*)(?= |$)/.exec(code!)?.[1];
    if (name && !otherWords.includes(name)) add(name, code!);
  }
  return named;
}

describe('the user guide', () => {
  const guide = () => read('docs', 'user-guide.md');

  it('names only commands that the script has, with flags they have', () => {
    const named = commandsIn(guide());

    expect(named.filter(({ name }) => !table.has(name))).toEqual([]);
    for (const { name, line } of named) {
      for (const flag of line.match(/(?<= )--[a-z-]+/g) ?? []) expect(table.get(name), line).toContain(flag);
    }
    // The decisions that Claude Code asks the user to confirm are all explained.
    expect(named.map(({ name }) => name)).toEqual(
      expect.arrayContaining(['approve', 'confirm-repo', 'answer', 'start-over', 'land-repo']),
    );
  });

  it('would notice a command that was renamed', () => {
    const text = 'Use `land` here.\n\n```\nnode "C:\\x\\src\\factory.ts" prove-all\nRun "goon".\n```\n';

    expect(commandsIn(text).map(({ name }) => name).filter((name) => !table.has(name))).toEqual(['prove-all', 'goon', 'land']);
  });

  it('has the user type only skills that the plugin has', () => {
    const skills = readdirSync(join(plugin, 'skills'));
    const typed = [...guide().matchAll(/\/factory:([a-z-]+)/g)].map((match) => match[1]!);

    expect(typed.filter((skill) => !skills.includes(skill))).toEqual([]);
    expect(typed).toEqual(
      expect.arrayContaining(['init', 'grill-with-docs', 'to-spec', 'goldfish', 'design', 'to-tickets', 'build']),
    );
  });

  it('installs the plugin by the names the marketplace has, from the folder of the plugin', () => {
    const marketplace = JSON.parse(read('.claude-plugin', 'marketplace.json'));
    const manifest = JSON.parse(read('.claude-plugin', 'plugin.json'));

    expect(marketplace.plugins).toEqual([expect.objectContaining({ name: manifest.name, source: './' })]);
    expect(guide()).toContain(`claude plugin install ${manifest.name}@${marketplace.name}`);
    expect(guide()).toContain(`claude plugin marketplace remove ${marketplace.name}`);
  });

  it('is linked near the top of the README', () => {
    expect(read('README.md').split('\n').slice(0, 10).join('\n')).toContain('](docs/user-guide.md)');
  });
});

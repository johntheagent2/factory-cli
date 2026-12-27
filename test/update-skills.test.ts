import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { commit, git, repo, tempDir, write } from './support.ts';

const root = resolve(import.meta.dirname, '..');
const script = join(root, 'upkeep', 'update-skills.ts');

/** A skill of the original repo: enough lines that a change at one end leaves the other end alone. */
const text = (name: string, last = 'Last line.') =>
  `---\nname: ${name}\n---\n\nCall the helper.\n\none\ntwo\nthree\nfour\nfive\nsix\n\n${last}\n`;

/** The same with the change made in the plugin. */
const changedHere = (original: string) => original.replace('Call the helper.', 'Call the factory:plain.');

const patch = `diff --git a/SKILL.md b/SKILL.md
--- a/SKILL.md
+++ b/SKILL.md
@@ -4,4 +4,4 @@ name: patched

-Call the helper.
+Call the factory:plain.

 one
`;

const bigPatch = patch.replace('name: patched', 'name: big');

const sha = (content: string) => createHash('sha256').update(content).digest('hex');

/** The `digest` of an original with these files, as `sources.json` records it. */
const digestOf = (files: Record<string, string>) =>
  sha(
    Object.keys(files)
      .sort()
      .map((file) => `${file}\0${sha(files[file]!)}\n`)
      .join(''),
  );

/** A skill of which only the files that the patch touches are kept as originals. */
const big = {
  'SKILL.md': text('big'),
  'data/table.txt': 'A table.\n',
  'package.json': '{ "version": "3.0.0" }\n',
};

/** The skill tests of the small plugin, standing in for the plugin's own. */
const skillTests = `import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('no skill names something the plugin does not have', () => {
  const skills = readdirSync('skills');
  for (const skill of skills) {
    for (const [, name] of readFileSync('skills/' + skill + '/SKILL.md', 'utf8').matchAll(/factory:([a-z-]+)/g)) {
      expect(skills, skill).toContain(name);
    }
  }
});
`;

interface World {
  /** The plugin's repo, where the command is run. */
  plugin: string;
  /** The checkout from which the originals are pushed. */
  tools: string;
  recorded: string;
  env: NodeJS.ProcessEnv;
}

const originals: Record<string, string> = {
  'skills/plain/SKILL.md': text('plain'),
  'skills/plain/extra/NOTES.md': 'Notes.\n',
  'skills/patched/SKILL.md': text('patched'),
  'agents/review.md': text('review'),
  'standards/standard.md': 'The standard.\n',
  ...Object.fromEntries(Object.entries(big).map(([file, content]) => [`skills/big/${file}`, content])),
};

/** A repo of originals reached as acme/tools on GitHub, and a plugin that copied four skills from it. */
function world(): World {
  const hub = tempDir();
  const { remote, checkout } = repo('tools', {
    ...originals,
    LICENSE: 'Free to use.\n',
    'package.json': '{ "name": "tools", "version": "1.0.0" }\n',
  });
  git(hub, 'clone', '--bare', remote, join(hub, 'acme', 'tools.git'));
  git(checkout, 'remote', 'set-url', 'origin', join(hub, 'acme', 'tools.git'));
  const recorded = git(checkout, 'rev-parse', 'HEAD');

  const config = join(tempDir(), 'gitconfig');
  write(
    resolve(config, '..'),
    'gitconfig',
    `[user]\nname = Test\nemail = test@example.com\n[commit]\ngpgsign = false\n[core]\nautocrlf = false\n` +
      `[url "${pathToFileURL(hub).href}/"]\ninsteadOf = https://github.com/\n`,
  );
  const env = { ...process.env, GIT_CONFIG_GLOBAL: config, GIT_CONFIG_NOSYSTEM: '1' };

  const plugin = tempDir();
  const source = (skill: string, path: string, more: object = {}) => ({
    skill,
    repo: 'acme/tools',
    path,
    commit: recorded,
    version: '1.0.0',
    licence: 'MIT',
    licenceFile: 'licenses/tools.txt',
    ...more,
  });
  const files: Record<string, string> = {
    '.gitignore': 'node_modules\n',
    '.gitattributes': '* text=auto eol=lf\n',
    'package.json': '{ "type": "module" }\n',
    'test/skills.test.ts': skillTests,
    'upstream/sources.json': `${JSON.stringify(
      [
        source('plain', 'skills/plain'),
        source('patched', 'skills/patched', { change: 'It calls factory:plain.' }),
        source('review', 'agents/review.md', { also: ['standards/standard.md'], adapted: true }),
        source('big', 'skills/big', {
          version: '3.0.0',
          originals: 'changed files',
          digest: digestOf(big),
          change: 'It calls factory:plain.',
        }),
        { skill: 'own', origin: "the plugin's own" },
      ],
      null,
      2,
    )}\n`,
    'upstream/licenses/tools.txt': 'Free to use.\n',
    'upstream/changes/patched.patch': patch,
    'upstream/originals/plain/SKILL.md': originals['skills/plain/SKILL.md']!,
    'upstream/originals/plain/extra/NOTES.md': originals['skills/plain/extra/NOTES.md']!,
    'upstream/originals/patched/SKILL.md': originals['skills/patched/SKILL.md']!,
    'upstream/originals/review/review.md': originals['agents/review.md']!,
    'upstream/originals/review/standard.md': originals['standards/standard.md']!,
    'skills/plain/SKILL.md': originals['skills/plain/SKILL.md']!,
    'skills/plain/extra/NOTES.md': originals['skills/plain/extra/NOTES.md']!,
    'skills/patched/SKILL.md': changedHere(originals['skills/patched/SKILL.md']!),
    'upstream/changes/big.patch': bigPatch,
    'upstream/originals/big/SKILL.md': big['SKILL.md'],
    'skills/big/SKILL.md': changedHere(big['SKILL.md']),
    'skills/big/data/table.txt': big['data/table.txt'],
    'skills/big/package.json': big['package.json'],
    'skills/review/SKILL.md': 'Adapted review.\n',
    'skills/own/SKILL.md': 'Our own.\n',
  };
  git(plugin, 'init', '--initial-branch=main');
  git(plugin, 'config', 'core.autocrlf', 'false');
  for (const [path, content] of Object.entries(files)) write(plugin, path, content);
  commit(plugin, 'The plugin');
  symlinkSync(join(root, 'node_modules'), join(plugin, 'node_modules'), 'junction');
  return { plugin, tools: checkout, recorded, env };
}

/** Changes the originals on their default branch. `null` deletes. */
function publish({ tools }: World, files: Record<string, string | null>): string {
  for (const [path, content] of Object.entries(files)) {
    if (content === null) rmSync(join(tools, path), { recursive: true });
    else write(tools, path, content);
  }
  commit(tools, 'Changed');
  git(tools, 'push', 'origin', 'HEAD');
  return git(tools, 'rev-parse', 'HEAD');
}

/** Runs the command in the plugin, with this on its standard input. */
function update({ plugin, env }: World, args: string[] = [], input = ''): Promise<{ code: number | null; out: string }> {
  return new Promise((done) => {
    const child = execFile(process.execPath, [script, ...args], { cwd: plugin, env }, (_error, stdout, stderr) =>
      done({ code: child.exitCode, out: stdout + stderr }),
    );
    child.stdin!.end(input);
  });
}

const read = ({ plugin }: World, path: string) => readFileSync(join(plugin, path), 'utf8');
const sourceOf = (w: World, skill: string) =>
  (JSON.parse(read(w, 'upstream/sources.json')) as Record<string, string>[]).find((each) => each.skill === skill)!;

/** Everything a run that changes nothing has to leave as it was. */
const snapshot = ({ plugin }: World) => [
  git(plugin, 'rev-parse', 'HEAD'),
  git(plugin, 'status', '--porcelain', '--untracked-files=all'),
];

describe('--check', () => {
  it('names each skill whose original changed, in any of its files, shows how, and changes nothing', async () => {
    const w = world();
    publish(w, { 'skills/plain/extra/NOTES.md': 'Better notes.\n', 'standards/standard.md': 'A stricter standard.\n' });
    const before = snapshot(w);

    const { code, out } = await update(w, ['--check']);

    expect(code, out).toBe(0);
    expect(out).toContain('plain: the original changed');
    expect(out).toContain('+Better notes.');
    expect(out).toContain('review: the original changed');
    expect(out).toContain('adapted by hand');
    expect(out).toContain('+A stricter standard.');
    expect(out).toContain('patched: unchanged');
    expect(out).not.toContain('own:');
    expect(snapshot(w)).toEqual(before);
  });
});

describe('an update', () => {
  it('takes the new original with the changes made here on top, records it, and commits that once approved', async () => {
    const w = world();
    const tip = publish(w, {
      'skills/plain/extra/NOTES.md': null,
      'skills/plain/more.md': 'More.\n',
      'skills/patched/SKILL.md': text('patched', 'A better last line.'),
      'agents/review.md': text('review', 'Reviewed better.'),
      'package.json': '{ "name": "tools", "version": "1.1.0" }\n',
    });
    const before = git(w.plugin, 'rev-parse', 'HEAD');

    const { code, out } = await update(w, [], 'y\n');

    expect(code, out).toBe(0);
    expect(out).toContain('Commit this? [y/N]');
    expect(git(w.plugin, 'rev-parse', 'HEAD~1')).toBe(before);
    expect(git(w.plugin, 'status', '--porcelain')).toBe('');
    expect(read(w, 'skills/patched/SKILL.md')).toBe(changedHere(text('patched', 'A better last line.')));
    expect(read(w, 'upstream/originals/patched/SKILL.md')).toBe(text('patched', 'A better last line.'));
    expect(read(w, 'skills/plain/more.md')).toBe('More.\n');
    expect(existsSync(join(w.plugin, 'skills/plain/extra'))).toBe(false);
    expect(sourceOf(w, 'patched')).toMatchObject({ commit: tip, version: '1.1.0' });
    expect(sourceOf(w, 'plain')).toMatchObject({ commit: tip, version: '1.1.0' });
    // Only reported: it stays for somebody to adapt.
    expect(sourceOf(w, 'review')).toMatchObject({ commit: w.recorded, version: '1.0.0' });
    expect(git(w.plugin, 'diff', '--name-only', 'HEAD~1').split('\n').sort()).toEqual([
      'skills/patched/SKILL.md',
      'skills/plain/extra/NOTES.md',
      'skills/plain/more.md',
      'upstream/originals/patched/SKILL.md',
      'upstream/originals/plain/extra/NOTES.md',
      'upstream/originals/plain/more.md',
      'upstream/sources.json',
    ]);
  });

  it.each(['n\n', ''])('leaves everything as it was when declined with %j', async (answer) => {
    const w = world();
    publish(w, { 'skills/plain/SKILL.md': text('plain', 'New.') });
    const before = snapshot(w);

    const { code, out } = await update(w, [], answer);

    expect(code, out).toBe(0);
    expect(out).toContain('+New.');
    expect(out).toContain('Nothing was committed');
    expect(snapshot(w)).toEqual(before);
  });

  it('can be of one skill alone', async () => {
    const w = world();
    publish(w, { 'skills/plain/SKILL.md': text('plain', 'New.'), 'skills/patched/SKILL.md': text('patched', 'New.') });

    const { code, out } = await update(w, ['patched'], 'yes\n');

    expect(code, out).toBe(0);
    expect(out).not.toContain('plain: ');
    expect(read(w, 'skills/patched/SKILL.md')).toContain('New.');
    expect(read(w, 'skills/plain/SKILL.md')).toBe(text('plain'));
    expect(sourceOf(w, 'plain').commit).toBe(w.recorded);
  });

  it('leaves a skill whose changes clash with the original as it was, shows both, and goes on', async () => {
    const w = world();
    publish(w, {
      'skills/plain/SKILL.md': text('plain', 'New.'),
      'skills/patched/SKILL.md': text('patched').replace('Call the helper.', 'Call another helper.'),
    });

    const { code, out } = await update(w, [], 'y\n');

    expect(code, out).toBe(0);
    expect(out).toContain('patched: the changes made here clash');
    expect(out).toContain('+Call the factory:plain.');
    expect(out).toContain('+Call another helper.');
    expect(read(w, 'skills/patched/SKILL.md')).toBe(changedHere(text('patched')));
    expect(read(w, 'upstream/originals/patched/SKILL.md')).toBe(text('patched'));
    expect(sourceOf(w, 'patched').commit).toBe(w.recorded);
    expect(read(w, 'skills/plain/SKILL.md')).toContain('New.');
  });

  it('is not offered when the skill tests fail on the result', async () => {
    const w = world();
    publish(w, { 'skills/plain/SKILL.md': text('plain', 'Then call factory:absent.') });
    const before = snapshot(w);

    const { code, out } = await update(w, [], 'y\n');

    expect(code, out).toBe(1);
    expect(out).toContain('no skill names something the plugin does not have');
    expect(out).not.toContain('Commit this?');
    expect(snapshot(w)).toEqual(before);
    expect(readdirSync(join(root, 'node_modules')).length).toBeGreaterThan(0);
  });
});

describe('a skill of which only the changed files are kept as originals', () => {
  it('takes all files of the new original, keeps those the patch touches, and records their digest and version', async () => {
    const w = world();
    const after = {
      'SKILL.md': text('big', 'A better last line.'),
      'more.txt': 'More.\n',
      'package.json': '{ "version": "3.1.0" }\n',
    };
    const tip = publish(w, {
      'skills/big/SKILL.md': after['SKILL.md'],
      'skills/big/data/table.txt': null,
      'skills/big/more.txt': after['more.txt'],
      'skills/big/package.json': after['package.json'],
    });

    const { code, out } = await update(w, ['big'], 'y\n');

    expect(code, out).toBe(0);
    expect(git(w.plugin, 'status', '--porcelain')).toBe('');
    expect(read(w, 'skills/big/SKILL.md')).toBe(changedHere(after['SKILL.md']));
    expect(read(w, 'skills/big/more.txt')).toBe(after['more.txt']);
    expect(existsSync(join(w.plugin, 'skills/big/data'))).toBe(false);
    expect(readdirSync(join(w.plugin, 'upstream/originals/big'))).toEqual(['SKILL.md']);
    expect(read(w, 'upstream/originals/big/SKILL.md')).toBe(after['SKILL.md']);
    expect(sourceOf(w, 'big')).toMatchObject({ commit: tip, version: '3.1.0', digest: digestOf(after) });
  });

  it('is left as it was when a file that the patch does not touch was changed here', async () => {
    const w = world();
    write(w.plugin, 'skills/big/data/table.txt', 'My table.\n');
    commit(w.plugin, 'Changed by hand');
    publish(w, { 'skills/big/SKILL.md': text('big', 'New.') });
    const before = snapshot(w);

    const { code, out } = await update(w, ['big'], 'y\n');

    expect(code, out).toBe(0);
    expect(out).toContain('big: skills/big/ differs from its original in more than the patch');
    expect(out).not.toContain('Commit this?');
    expect(snapshot(w)).toEqual(before);
  });
});

describe('an original that cannot be taken', () => {
  it.each([
    ['moved', { 'skills/plain': null, 'elsewhere/SKILL.md': text('plain') }, 'moved or deleted'],
    ['deleted', { 'skills/plain/SKILL.md': null }, 'moved or deleted'],
    ['under another licence', { LICENSE: 'All rights reserved.\n' }, 'licence changed'],
    ['given a licence of its own', { 'skills/plain/LICENSE.md': 'Other terms.\n' }, 'licence changed'],
    ['left without a licence', { LICENSE: null }, 'no licence file'],
  ])('is reported when %s, and the skill is left as it was', async (_name, files, message) => {
    const w = world();
    publish(w, files);
    const before = snapshot(w);

    const { code, out } = await update(w, ['plain'], 'y\n');

    expect(code, out).toBe(0);
    expect(out).toContain('plain: ');
    expect(out).toContain(message);
    expect(out).not.toContain('Commit this?');
    expect(snapshot(w)).toEqual(before);
  });

  it('is left alone when it holds a symbolic link', async () => {
    const w = world();
    write(w.tools, 'target.txt', '../../../outside');
    const link = git(w.tools, 'hash-object', '-w', 'target.txt');
    git(w.tools, 'update-index', '--add', '--cacheinfo', `120000,${link},skills/plain/link`);
    git(w.tools, 'commit', '-m', 'A link');
    git(w.tools, 'push', 'origin', 'HEAD');
    const before = snapshot(w);

    const { code, out } = await update(w, ['plain'], 'y\n');

    expect(code, out).toBe(0);
    expect(out).toContain('skills/plain/link is not a plain file');
    expect(snapshot(w)).toEqual(before);
  });
});

describe('a run that fails leaves everything as it was', () => {
  it('without network', async () => {
    const w = world();
    const config = read({ ...w, plugin: resolve(w.env.GIT_CONFIG_GLOBAL!, '..') }, 'gitconfig');
    const offline = tempDir();
    write(offline, 'gitconfig', config.replace(/\[url "[^"]*"\]/, '[url "' + pathToFileURL(join(offline, 'gone')).href + '/"]'));
    const before = snapshot(w);

    const { code, out } = await update({ ...w, env: { ...w.env, GIT_CONFIG_GLOBAL: join(offline, 'gitconfig') } }, [], 'y\n');

    expect(code, out).toBe(1);
    expect(out).toContain('could not fetch acme/tools');
    expect(snapshot(w)).toEqual(before);
  });

  it('when the commit is refused after the approval', async () => {
    const w = world();
    publish(w, { 'skills/plain/more.md': 'More.\n', 'skills/plain/extra/NOTES.md': null });
    write(w.plugin, '.git/hooks/pre-commit', '#!/bin/sh\necho "not today" >&2\nexit 1\n');
    const before = snapshot(w);

    const { code, out } = await update(w, [], 'y\n');

    expect(code, out).toBe(1);
    expect(out).toContain('not today');
    expect(snapshot(w)).toEqual(before);
  });
});

describe('the command refuses', () => {
  it.each([
    ['uncommitted changes in skills/', 'skills/plain/SKILL.md', [], 'uncommitted'],
    ['an untracked file in upstream/', 'upstream/note.txt', [], 'uncommitted'],
    ['a skill it does not know', undefined, ['nothing'], 'no copied skill "nothing"'],
    ["a skill of the plugin's own", undefined, ['own'], 'no copied skill "own"'],
    ['an option it does not know', undefined, ['--force'], 'Usage:'],
  ])('%s', async (_name, dirty, args, message) => {
    const w = world();
    if (dirty) write(w.plugin, dirty, 'Mine.\n');
    const before = snapshot(w);

    const { code, out } = await update(w, args as string[], 'y\n');

    expect(code, out).toBe(1);
    expect(out).toContain(message);
    expect(snapshot(w)).toEqual(before);
  });
});

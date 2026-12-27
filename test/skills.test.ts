import { createHash } from 'node:crypto';
import { cpSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { git, tempDir } from './support.ts';

// The one exception to the seam of the command line: these tests read the plugin's own files.
const plugin = resolve(import.meta.dirname, '..');
const inPlugin = (...path: string[]) => join(plugin, ...path);
const read = (...path: string[]) => readFileSync(inPlugin(...path), 'utf8');

interface Source {
  skill: string;
  repo?: string;
  path?: string;
  /** Further files of the original, outside `path`. */
  also?: string[];
  commit?: string;
  version?: string;
  licence?: string;
  licenceFile?: string;
  change?: string;
  /** Too different from the original for a patch. */
  adapted?: boolean;
  /** Only the files that the patch touches are kept as originals, and `digest` names all of the original. */
  originals?: 'changed files';
  digest?: string;
  /** Set instead of all the above for a skill that is the plugin's own. */
  origin?: string;
}

const sources = JSON.parse(read('upstream', 'sources.json')) as Source[];
const copied = sources.filter((source) => !source.origin);
const pinned = copied.filter((source) => !source.adapted);
const adapted = copied.filter((source) => source.adapted);

const folders = (...path: string[]) => readdirSync(inPlugin(...path), { withFileTypes: true }).map((entry) => entry.name);

/** Every file below a folder, by its path in it. */
function files(folder: string): string[] {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(folder, join(entry.parentPath, entry.name)).replaceAll('\\', '/'))
    .sort();
}

const contents = (folder: string) => Object.fromEntries(files(folder).map((file) => [file, readFileSync(join(folder, file))]));

const patchOf = (skill: string) => inPlugin('upstream', 'changes', `${skill}.patch`);

/** The files a patch touches. */
const touchedBy = (skill: string) =>
  [...readFileSync(patchOf(skill), 'utf8').matchAll(/^diff --git a\/(.+?) b\//gm)].map((match) => match[1]!).sort();

/** Names all files and their content, as `upkeep/update-skills.ts` records it. */
const digestOf = (all: Record<string, Buffer>) =>
  createHash('sha256')
    .update(
      Object.keys(all)
        .sort()
        .map((file) => `${file}\0${createHash('sha256').update(all[file]!).digest('hex')}\n`)
        .join(''),
    )
    .digest('hex');

describe('the pinned skills', () => {
  it('are the ones this plugin has, each listed once with where it came from', () => {
    expect(sources.map((source) => source.skill).sort()).toEqual(folders('skills').sort());
    expect(folders('upstream', 'originals').sort()).toEqual(copied.map((source) => source.skill).sort());
    expect(pinned.map((source) => source.skill)).toEqual(
      expect.arrayContaining([
        'grill-with-docs',
        'grilling',
        'domain-modeling',
        'research',
        'to-spec',
        'codebase-design',
        'to-tickets',
        'humanizer',
        'archify',
        'tdd',
        'diagnosing-bugs',
        'deslop',
        'code-review',
        'pr',
      ]),
    );
    expect(adapted.map((source) => source.skill).sort()).toEqual([
      'breakdown-readiness',
      'design-risks',
      'spec-comprehension',
      'spec-zoom-out',
    ]);

    for (const { skill, repo, path, commit, version, licence, licenceFile, change, also = [] } of copied) {
      expect(repo, skill).toMatch(/^[\w-]+\/[\w-]+$/);
      expect(path, skill).toBeTruthy();
      expect(commit, skill).toMatch(/^[0-9a-f]{40}$/);
      expect(version, skill).toMatch(/^\d+\.\d+\.\d+$/);
      expect(licence, skill).toBeTruthy();
      expect(change, skill).toBeTruthy();
      expect(existsSync(inPlugin('upstream', licenceFile!)), licenceFile).toBe(true);
      // An original that is a single file, or more than one, keeps the files' names.
      for (const file of [path!, ...also].filter((each) => each.endsWith('.md'))) {
        expect(files(inPlugin('upstream', 'originals', skill))).toContain(file.split('/').at(-1));
      }
    }
  });

  it.each(pinned.filter((source) => !source.originals))('$skill: the original with the changes gives the skill in use, byte for byte', ({ skill, change }) => {
    const copy = tempDir();
    cpSync(inPlugin('upstream', 'originals', skill), copy, { recursive: true });
    const changed = existsSync(patchOf(skill));
    if (changed) git(copy, 'apply', patchOf(skill));

    expect(contents(copy)).toEqual(contents(inPlugin('skills', skill)));
    expect(change === 'Nothing.', 'only a skill with a patch is listed as changed').toBe(!changed);
  });

  it.each(pinned.filter((source) => source.originals))(
    '$skill: the originals of the changed files with the changes, and the other files as they came, are the skill in use',
    ({ skill, digest, originals }) => {
      const kept = inPlugin('upstream', 'originals', skill);
      const copy = tempDir();
      cpSync(kept, copy, { recursive: true });
      git(copy, 'apply', patchOf(skill));
      const inUse = contents(inPlugin('skills', skill));

      expect(originals).toBe('changed files');
      expect(files(kept), 'only the files that the patch touches are kept').toEqual(touchedBy(skill));
      for (const [file, content] of Object.entries(contents(copy))) expect(inUse[file], file).toEqual(content);
      expect(digestOf({ ...inUse, ...contents(kept) }), 'a file that the patch does not touch was changed').toBe(digest);
    },
  );

  it('keep a patch only for a skill that has one', () => {
    const patches = existsSync(inPlugin('upstream', 'changes')) ? folders('upstream', 'changes') : [];
    expect(patches.filter((patch) => !pinned.some(({ skill }) => patch === `${skill}.patch`))).toEqual([]);
  });
});

/**
 * What the heuristic below takes for a name in the documentation of `archify`, which is not patched for it: paths,
 * field names and the like. Its SKILL.md has no such exception.
 */
const notNames: Record<string, string[]> = {
  'skills/archify/': [
    'analyze', 'auto:wrap', 'check:python', 'checkout', 'hostname:port', 'legacy', 'path', 'path:line',
    'path:start-end', 'require', 'severity', 'task', 'tmp',
  ],
};
const exceptionsFor = (path: string) =>
  path.endsWith('/SKILL.md') ? [] : Object.entries(notNames).flatMap(([folder, names]) => (path.startsWith(folder) ? names : []));

/** The agents that every Claude Code has, with nothing installed. */
const builtInAgents = ['general-purpose', 'Explore', 'Plan'];

const skillNames = folders('skills');
const agentNames = files(inPlugin('agents')).map((file) => file.replace(/\.md$/, ''));

/**
 * What a text of the plugin names that the plugin does not have. A name is recognised by how it is written:
 * a slash command, `plugin:name`, a quoted name on a line about the Skill tool, a `subagent_type`, a quoted
 * or bold name next to "skill", "agent" or "subagent", and a path below `${CLAUDE_PLUGIN_ROOT}`.
 */
function unknownNames(text: string): string[] {
  const unknown: string[] = [];
  const own = (name: string, names: string[]) => name.startsWith('factory:') && names.includes(name.slice('factory:'.length));
  const either = [...skillNames, ...agentNames];
  const all = (pattern: RegExp, within = text) => [...within.matchAll(pattern)].map((match) => match[1]!);
  const check = (names: string[], known: (name: string) => boolean) => unknown.push(...names.filter((name) => !known(name)));

  // A command the user types: `/factory:name`. A slash inside a path, a tag or a single-quoted string is not one.
  check(all(/(?<![\w.\/<>}$~*'-])\/([a-z][a-z0-9-]*(?::[a-z0-9-]+)*)(?![\w\/:-]|\.\w)/g), (name) => own(name, skillNames));
  check(all(/(?<![\w-])(factory:[a-z0-9-]+)/g), (name) => own(name, either));
  check(all(/[`"]([a-z][a-z0-9-]*:[a-z][a-z0-9-]*)[`"]/g), (name) => own(name, either));
  for (const line of text.split('\n').filter((each) => /\bSkill tool\b/.test(each))) {
    check(all(/["`]([^"`\s]+)["`]/g, line), (name) => own(name, skillNames));
  }
  check(all(/subagent_type\W+([\w:-]*\w)/g), (name) => own(name, agentNames) || builtInAgents.includes(name));
  const beside = [
    ...all(/(?:`|"|\*\*)\/?([a-z][a-z0-9:-]*)(?:`|"|\*\*) (?:skill|subagent|agent)\b/g),
    ...all(/\b(?:skill|subagent|agent) (?:`|"|\*\*)\/?([a-z][a-z0-9:-]*)(?:`|"|\*\*)/g),
  ];
  check(beside, (name) => own(name, either) || either.includes(name) || builtInAgents.includes(name));
  check(all(/\$\{CLAUDE_PLUGIN_ROOT\}\/([\w\/.-]*\w)/g), (path) => existsSync(inPlugin(path)));

  return [...new Set(unknown)];
}

describe('what the skills and agents name', () => {
  const texts = ['skills', 'agents'].flatMap((folder) =>
    files(inPlugin(folder))
      .filter((file) => file.endsWith('.md'))
      .map((file) => `${folder}/${file}`),
  );

  it.each(texts)('%s names nothing the plugin does not have', (path) => {
    const except = exceptionsFor(path);
    expect(unknownNames(read(path)).filter((name) => !except.includes(name))).toEqual([]);
  });

  it('finds the calls that were changed in the originals', () => {
    expect(unknownNames(read('upstream', 'originals', 'to-spec', 'SKILL.md'))).toEqual(['setup-matt-pocock-skills']);
    expect(unknownNames(read('upstream', 'originals', 'grill-with-docs', 'SKILL.md'))).toEqual([
      'grilling',
      'domain-modeling',
    ]);
    expect(unknownNames(read('upstream', 'originals', 'to-tickets', 'SKILL.md'))).toEqual(['setup-matt-pocock-skills']);
    expect(unknownNames(read('upstream', 'originals', 'archify', 'SKILL.md'))).toEqual(['archify-pr']);
  });

  it.each([
    ['Then run /code-review.', 'code-review'],
    ['Then run `/factory:ship`.', 'factory:ship'],
    ['Use the Skill tool with "factory:implement".', 'factory:implement'],
    ['Ask `superpowers:brainstorm` first.', 'superpowers:brainstorm'],
    ['Start it with `subagent_type: "implementer"`.', 'implementer'],
    ['Load the `wayfinder` skill.', 'wayfinder'],
    ['Read ${CLAUDE_PLUGIN_ROOT}/skills/triage/SKILL.md', 'skills/triage/SKILL.md'],
  ])('would find a name in: %s', (text, name) => {
    expect(unknownNames(text)).toContain(name);
  });

  it('leaves paths, tags and prose alone', () => {
    const text = 'Fetch \'/orders\'. Put it in `docs/adr/` and/or src/<context>/docs/. </spec-template> Spin up a **background agent**.';
    expect(unknownNames(text)).toEqual([]);
  });
});

describe('the Goldfish', () => {
  it('is a subagent that can only read, on Opus at high effort', () => {
    const [, frontmatter] = read('agents', 'goldfish.md').split('---\n');
    expect(frontmatter).toContain('\ntools: Read, Glob, Grep\n');
    expect(frontmatter).toContain('\nmodel: opus\n');
    expect(frontmatter).toContain('\neffort: high\n');
  });

  it('reviews the Spec for comprehension and zoom-out', () => {
    const skill = read('skills', 'goldfish', 'SKILL.md');
    for (const review of ['spec-comprehension', 'spec-zoom-out']) {
      expect(skill).toContain(`\${CLAUDE_PLUGIN_ROOT}/skills/${review}/SKILL.md`);
    }
  });

  it('is given the decisions beside the glossary, for each document', () => {
    const skill = read('skills', 'goldfish', 'SKILL.md');
    expect(skill.match(/^Glossary: .*\nDecisions: <path of docs\/adr, or "none">$/gm)).toHaveLength(3);
    expect(read('agents', 'goldfish.md')).toContain('docs/adr/');
  });

  it('reviews the design for risks and the breakdown for readiness', () => {
    const skill = read('skills', 'goldfish', 'SKILL.md');
    for (const review of ['design-risks', 'breakdown-readiness']) {
      expect(skill).toContain(`\${CLAUDE_PLUGIN_ROOT}/skills/${review}/SKILL.md`);
    }
  });
});

describe('the approval of the Spec', () => {
  it('is brought up by the Goldfish review, and given by the user in the conversation', () => {
    const skill = read('skills', 'goldfish', 'SKILL.md');
    for (const each of ['src/factory.ts" <command>', '`show spec`', '`approve spec <fingerprint>`', 'only when the user says so', 'This does not approve anything.']) {
      expect(skill).toContain(each);
    }
  });

  it('is pointed to by the Feature folder, as the pinned to-spec ends without a next step', () => {
    expect(read('src', 'layout', 'CLAUDE.md')).toMatch(/^After `\/factory:to-spec`.*`\/factory:goldfish spec`.*approval/m);
  });
});

describe('the Implementer', () => {
  it('is on Sonnet at medium effort, works test-first with the pinned skills and reports through the script', () => {
    const [, frontmatter, ...body] = read('agents', 'implementer.md').split('---\n');
    expect(frontmatter).toContain('\nmodel: sonnet\n');
    expect(frontmatter).toContain('\neffort: medium\n');
    for (const each of ['factory:tdd', 'factory:diagnosing-bugs', '## Choices made alone']) {
      expect(body.join('---\n')).toContain(each);
    }
  });
});

describe('the Impact check', () => {
  it('is a subagent that can only read, on Opus at high effort, which the build skill starts with a path alone', () => {
    const [, frontmatter] = read('agents', 'impact.md').split('---\n');
    expect(frontmatter).toContain('\ntools: Read, Glob, Grep\n');
    expect(frontmatter).toContain('\nmodel: opus\n');
    expect(frontmatter).toContain('\neffort: high\n');
    const skill = read('skills', 'build', 'SKILL.md');
    expect(skill).toContain('subagent_type: "factory:impact"');
    expect(skill).toContain('the path and nothing else');
  });
});

describe('the Reviewer', () => {
  it('raises a Blocker for a Breaking or Default Change that the design does not list, and nothing for a listed one', () => {
    const reviewer = read('agents', 'reviewer.md');
    expect(reviewer).toContain('Breaking Changes and Default Changes that the design does not list');
    expect(reviewer).toContain('raise a Blocker');
    expect(reviewer).toContain('One that the section lists is decided: raise no Blocker for it');
  });
});

describe('the build skill', () => {
  it('has only the script start agents, and is started by the user alone', () => {
    const skill = read('skills', 'build', 'SKILL.md');
    expect(skill).toContain('disable-model-invocation: true');
    expect(skill).toContain('Never start an Implementer or a review yourself');
  });
});

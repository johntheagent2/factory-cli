import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { approve, design, feature, fingerprintOf, spec, ticket } from './documents.ts';
import { factory, git, ok, stateOf, write } from './support.ts';

/** The files the last commit of the Feature folder changed. */
const lastCommit = (folder: string) => git(folder, 'show', '--name-only', '--format=', 'HEAD').split('\n').filter(Boolean);

const head = (folder: string) => git(folder, 'rev-parse', 'HEAD');

describe('show', () => {
  it('prints the files of the document and a fingerprint of them', async () => {
    const folder = await feature();
    write(folder, 'docs/design.md', design());
    write(folder, 'docs/design/flow.mmd', 'graph TD; a-->b\n');

    const output = await ok(folder, 'show', 'design');

    expect(output).toContain('docs/design.md');
    expect(output).toContain('## Breaking changes');
    expect(output).toContain('docs/design/flow.mmd');
    expect(output).toContain('graph TD; a-->b');
    expect(output).toMatch(/Fingerprint: [0-9a-f]{12}\n/);
  });

  it('says that a document is missing, and refuses any other than the three', async () => {
    const folder = await feature();

    expect(await ok(folder, 'show', 'spec')).toContain('There is no docs/spec.md');

    const { code, stderr } = await factory(folder, 'show', 'glossary');
    expect(code).not.toBe(0);
    expect(stderr).toContain('spec, design or breakdown');
  });
});

describe('approve', () => {
  it('commits exactly the files of the document, and leaves the rest as it was', async () => {
    const folder = await feature();
    write(folder, 'docs/spec.md', spec);
    write(folder, 'docs/other.md', 'other\n');
    write(folder, 'docs/design.md', design());
    write(folder, 'docs/issues/01-a.md', 'a\n');
    git(folder, 'add', 'docs/other.md');

    await approve(folder, 'spec');

    expect(lastCommit(folder)).toEqual(['docs/spec.md']);
    expect(git(folder, 'status', '--porcelain', '-uall').split('\n').sort()).toEqual([
      '?? docs/design.md',
      '?? docs/issues/01-a.md',
      'A  docs/other.md',
    ]);
    expect(stateOf(folder).approvals.spec.commit).toBe(head(folder));
  });

  it('first commits the glossary, the ADRs and the research notes, on their own, and no change to them lapses it', async () => {
    const folder = await feature();
    write(folder, 'docs/spec.md', spec);
    write(folder, 'docs/GLOSSARY.md', 'terms\n');
    write(folder, 'docs/adr/0001-greet.md', 'Greet.\n');
    write(folder, 'docs/research/greetings.md', 'Notes.\n');
    const notes = ['docs/GLOSSARY.md', 'docs/adr/0001-greet.md', 'docs/research/greetings.md'];
    const filesOf = (commit: string) => git(folder, 'show', '--name-only', '--format=', commit).split('\n').filter(Boolean);

    await approve(folder, 'spec');

    expect(filesOf('HEAD')).toEqual(['docs/spec.md']);
    expect(filesOf('HEAD~1')).toEqual(notes);
    expect(git(folder, 'status', '--porcelain', '-uall')).toBe('');

    write(folder, 'docs/GLOSSARY.md', 'more terms\n');
    rmSync(join(folder, 'docs/research'), { recursive: true });
    expect(await ok(folder, 'status')).toContain('Spec: approved');
    write(folder, 'docs/design.md', design());
    await approve(folder, 'design');

    expect(filesOf('HEAD')).toEqual(['docs/design.md']);
    expect(filesOf('HEAD~1')).toEqual(['docs/GLOSSARY.md', 'docs/research/greetings.md']);
    expect(await ok(folder, 'status')).toContain('Spec: approved');
    expect(stateOf(folder).approvals.design.commit).toBe(head(folder));
  });

  it('records the commit that holds the files, without a new one, when they are committed already', async () => {
    const folder = await feature();
    write(folder, 'docs/spec.md', spec);
    git(folder, 'add', 'docs/spec.md');
    git(folder, 'commit', '-m', 'By hand');
    const holds = head(folder);
    write(folder, 'other.txt', 'x\n');
    git(folder, 'add', 'other.txt');
    git(folder, 'commit', '-m', 'Later');

    await approve(folder, 'spec');

    expect(git(folder, 'rev-list', '--count', 'HEAD')).toBe('3');
    expect(stateOf(folder).approvals.spec.commit).toBe(holds);
  });

  it('refuses what has changed since it was shown', async () => {
    const folder = await feature();
    write(folder, 'docs/spec.md', spec);
    const shown = await fingerprintOf(folder, 'spec');
    write(folder, 'docs/spec.md', `${spec}\nMore.\n`);
    const before = head(folder);

    const { code, stderr } = await factory(folder, 'approve', 'spec', shown);

    expect(code).not.toBe(0);
    expect(stderr).toContain('not what was shown');
    expect(stderr).toContain('show spec');
    expect(head(folder)).toBe(before);
    expect(stateOf(folder).approvals?.spec).toBeUndefined();
  });

  it('refuses a document that is missing, and a call without a fingerprint', async () => {
    const folder = await feature();

    expect((await factory(folder, 'approve', 'spec', '000000000000')).stderr).toContain('There is no docs/spec.md');
    expect((await factory(folder, 'approve', 'spec')).stderr).toContain('approve <spec|design|breakdown> <fingerprint>');
  });

  it('commits a diagram that was removed from the design', async () => {
    const folder = await feature();
    write(folder, 'docs/spec.md', spec);
    write(folder, 'docs/design.md', design());
    write(folder, 'docs/design/flow.mmd', 'graph TD; a-->b\n');
    await approve(folder, 'spec');
    await approve(folder, 'design');
    rmSync(join(folder, 'docs/design/flow.mmd'));

    const shown = await ok(folder, 'show', 'design');
    await approve(folder, 'design');

    expect(shown).toContain('removed: docs/design/flow.mmd');
    expect(lastCommit(folder)).toEqual(['docs/design/flow.mmd']);
    expect(git(folder, 'status', '--porcelain', '-uall')).toBe('');
  });
});

/** A Feature whose three documents are approved, with its repo confirmed. */
async function approved() {
  const folder = await feature();
  await ok(folder, 'confirm-repo', 'web', '--change', '--no-git-network', '--test=git status');
  write(folder, 'docs/spec.md', spec);
  write(folder, 'docs/design.md', design());
  write(folder, 'docs/issues/01-a.md', ticket());
  await approve(folder, 'spec');
  await approve(folder, 'design');
  await approve(folder, 'breakdown');
  return folder;
}

const lineOf = (output: string, title: string) => output.split('\n').find((line) => line.startsWith(`${title}: `));

const standings = async (folder: string) => {
  const output = await ok(folder, 'status');
  return ['Spec', 'design', 'breakdown'].map((title) => lineOf(output, title));
};

const allApproved = ['Spec: approved', 'design: approved', 'breakdown: approved'];

describe('the order of approvals', () => {
  it('does not let the design be approved before the Spec, nor the breakdown before the design', async () => {
    const folder = await feature();
    await ok(folder, 'confirm-repo', 'web', '--change', '--no-git-network', '--test=git status');
    write(folder, 'docs/spec.md', spec);
    write(folder, 'docs/design.md', design());
    write(folder, 'docs/issues/01-a.md', ticket());

    const early = await factory(folder, 'approve', 'design', await fingerprintOf(folder, 'design'));
    await approve(folder, 'spec');
    const skipping = await factory(folder, 'approve', 'breakdown', await fingerprintOf(folder, 'breakdown'));

    expect(early.code).not.toBe(0);
    expect(early.stderr).toContain('The Spec is not approved. Approve it first');
    expect(skipping.code).not.toBe(0);
    expect(skipping.stderr).toContain('The design is not approved. Approve it first');
    expect(git(folder, 'ls-files', 'docs/design.md', 'docs/issues')).toBe('');
  });

  it.each([
    ['without its sections', '# Design\n', ['"## Contracts"', '"## Breaking changes"']],
    ['with a section that says nothing', '# Design\n\n## Contracts\n\n## Breaking changes\n\nNone\n', ['"## Contracts"']],
    ['with a section only in a code block', '## Contracts\n\nNone\n\n```\n## Breaking changes\n\nNone\n```\n', ['"## Breaking changes"']],
  ])('refuses a design %s', async (_, markdown, missing) => {
    const folder = await feature();
    write(folder, 'docs/spec.md', spec);
    write(folder, 'docs/design.md', markdown);
    await approve(folder, 'spec');

    const { code, stderr } = await factory(folder, 'approve', 'design', await fingerprintOf(folder, 'design'));

    expect(code).not.toBe(0);
    for (const section of missing) expect(stderr).toContain(section);
    expect(stateOf(folder).approvals.design).toBeUndefined();
  });
});

describe('a changed document', () => {
  it('needs its approval again, as do the later ones, and putting it back restores them', async () => {
    const folder = await approved();
    expect(await standings(folder)).toEqual(allApproved);

    write(folder, 'docs/spec.md', `${spec}3. As a user, I want a bow.\n`);

    const [ofSpec, ofDesign, ofBreakdown] = await standings(folder);
    expect(ofSpec).toBe('Spec: lapsed, as it was approved with other content (changed docs/spec.md)');
    expect(ofDesign).toBe('design: lapsed, as the Spec is lapsed');
    expect(ofBreakdown).toBe('breakdown: lapsed, as the Spec is lapsed; the design is lapsed');

    write(folder, 'docs/spec.md', spec);

    expect(await standings(folder)).toEqual(allApproved);
  });

  it('leaves the later ones lapsed once it is approved as changed, until each is approved again', async () => {
    const folder = await approved();
    write(folder, 'docs/spec.md', `${spec}3. As a user, I want a bow.\n`);

    await approve(folder, 'spec');

    expect(await standings(folder)).toEqual([
      'Spec: approved',
      'design: lapsed, as the Spec was approved again with other content',
      'breakdown: lapsed, as the Spec was approved again with other content; the design is lapsed',
    ]);

    await approve(folder, 'design');
    await approve(folder, 'breakdown');

    expect(await standings(folder)).toEqual(allApproved);
  });

  it('is one whose Ticket was added or removed, but not one that only git gave other line endings', async () => {
    const folder = await approved();
    write(folder, 'docs/spec.md', spec.replaceAll('\n', '\r\n'));
    write(folder, 'docs/GLOSSARY.md', 'A term.\n');
    expect(await standings(folder)).toEqual(allApproved);

    write(folder, 'docs/issues/02-b.md', ticket());
    expect((await standings(folder))[2]).toContain('added docs/issues/02-b.md');

    rmSync(join(folder, 'docs/issues/02-b.md'));
    rmSync(join(folder, 'docs/issues/01-a.md'));
    expect((await standings(folder))[2]).toBe('breakdown: missing');
  });

  it('is shown with what changed', async () => {
    const folder = await approved();
    write(folder, 'docs/spec.md', spec.replace('a greeting', 'a warm greeting'));

    const output = await ok(folder, 'show', 'spec');

    expect(output).toContain('changed: docs/spec.md');
    expect(output).toContain('-1. As a user, I want a greeting.');
    expect(output).toContain('+1. As a user, I want a warm greeting.');
  });
});

describe('status', () => {
  it('tells the repos, what stops the Build from the setup, and what is missing or not approved', async () => {
    const folder = await feature('web', 'library');
    await ok(folder, 'confirm-repo', 'library', '--read-only', '--no-git-network');
    write(folder, 'docs/spec.md', spec);

    const output = await ok(join(folder, 'docs'), 'status');

    expect(output).toContain('web: not confirmed yet');
    expect(output).toContain('library: read-only');
    expect(output).toContain('The Build cannot start yet');
    expect(await standings(folder)).toEqual(['Spec: not approved', 'design: missing', 'breakdown: missing']);
  });
});

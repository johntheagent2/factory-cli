import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { approve, spec } from './documents.ts';
import { ok, repo, tempDir, write } from './support.ts';

/** A skill as it is read, so that what it tells to write and what the script accepts cannot drift apart. */
const skill = (name: string) =>
  readFileSync(resolve(import.meta.dirname, '../skills', name, 'SKILL.md'), 'utf8').replaceAll('\r\n', '\n');

/** The example design: the one block of four backticks in the design skill. */
const design = () => /^````markdown\n([\s\S]*?)^````$/m.exec(skill('design'))![1]!;

/** The example Tickets of to-tickets, each after the line that names its file. */
const tickets = () =>
  [...skill('to-tickets').matchAll(/`(docs\/issues\/[\w-]+\.md)`:\n\n```markdown\n([\s\S]*?)^```$/gm)].map(
    ([, path, content]) => [path!, content!] as const,
  );

describe('what the skills tell to write', () => {
  it('is accepted by show and approve: the design with its diagram, then the breakdown', async () => {
    const web = repo('web', { 'src/clock.ts': 'export interface Clock {\n  hour(): number;\n}\n' });
    const work = tempDir();
    await ok(work, 'init', 'greeting', web.checkout);
    const folder = join(work, 'greeting');
    await ok(folder, 'confirm-repo', 'web', '--change', '--no-git-network', '--test=git status');
    write(folder, 'docs/spec.md', spec);
    await approve(folder, 'spec');

    write(folder, 'docs/design.md', design());
    write(folder, 'docs/design/greeting.html', '<!doctype html>\n<title>How a greeting is made</title>\n');
    write(folder, 'docs/design/greeting.architecture.json', '{}\n');
    expect(await ok(folder, 'show', 'design')).not.toContain('would be refused');
    await approve(folder, 'design');

    expect(tickets().map(([path]) => path)).toEqual(['docs/issues/01-greet.md', 'docs/issues/02-say-goodbye.md']);
    for (const [path, content] of tickets()) write(folder, path, content);
    expect(await ok(folder, 'show', 'breakdown')).not.toContain('would be refused');
    await approve(folder, 'breakdown');

    const status = await ok(folder, 'status');
    for (const line of ['Spec: approved', 'design: approved', 'breakdown: approved']) expect(status).toContain(line);
  });
});

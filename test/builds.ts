/** A Feature whose documents are approved, and the playing of an Implementer, for the tests of the Build. */
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { approve, design, spec, ticket } from './documents.ts';
import { commit, factoryWith, herdr, ok, repo, tempDir, write, type Herdr } from './support.ts';

/**
 * The repo's command. It adds the worktree it ran in to "ran.log" beside the Feature folder, waits while the file
 * "hold" is there, and fails when a file "broken" is in the worktree or "fail" beside the Feature folder.
 */
const check = `
const { appendFileSync, existsSync } = require('node:fs');
const { basename, resolve } = require('node:path');
const work = resolve(process.cwd(), '../../..');
const beside = (name) => resolve(work, name);
if (basename(resolve(process.cwd(), '..')) === 'worktrees') {
  appendFileSync(beside('ran.log'), basename(process.cwd()) + '\\n');
  const hold = () => existsSync(beside('hold')) ? setTimeout(hold, 50) : done();
  const done = () => {
    if (existsSync('broken') || existsSync(beside('fail'))) {
      console.log('the check says no');
      process.exitCode = 1;
    }
  };
  hold();
}
`;

interface Options {
  approve?: string[];
  prove?: boolean;
}

/** A Feature with the repo "web", these Tickets, and everything approved and proven unless told otherwise. */
export async function approvedFeature(tickets: Record<string, Record<string, string>>, options: Options = {}) {
  const web = repo('web', { 'check.js': check });
  const work = tempDir();
  await ok(work, 'init', 'greeting', web.checkout);
  const folder = join(work, 'greeting');
  await ok(folder, 'confirm-repo', 'web', '--change', '--no-git-network', '--test=node check.js');
  if (options.prove !== false) await ok(folder, 'prove');
  write(folder, 'docs/spec.md', spec);
  write(folder, 'docs/design.md', design());
  for (const [name, lines] of Object.entries(tickets)) write(folder, `docs/issues/${name}.md`, ticket(lines));
  for (const document of options.approve ?? ['spec', 'design', 'breakdown']) await approve(folder, document);
  return { folder, work };
}

/** The same with the Build started from the terminal "t1". `run` runs a command of the script from there. */
export async function built(tickets: Record<string, Record<string, string>>) {
  const { folder, work } = await approvedFeature(tickets);
  const fake = herdr();
  const run = async (...args: string[]) => {
    const { code, stdout, stderr } = await factoryWith(fake.env, folder, ...args);
    if (code !== 0) throw new Error(`factory ${args.join(' ')} exited ${code}\n${stdout}\n${stderr}`);
    return stdout;
  };
  await run('build');
  return { folder, work, fake, run };
}

/** The worktrees the repo's command ran in. */
export function checksOf(folder: string): string[] {
  const log = join(folder, '../ran.log');
  return existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [];
}

/** Plays the Implementer of a Ticket. */
export function builder(folder: string, name: string, fake: Herdr) {
  const worktree = join(folder, 'worktrees', name);
  const reports = join(folder, 'reports', name);
  return {
    worktree,
    reports,
    commit(path: string, content: string) {
      write(worktree, path, content);
      commit(worktree, `Add ${path}`);
    },
    /** Writes the report and runs "report-done" in the worktree, without failing on a refusal. */
    async tryReport(text: string, file = join(reports, 'report.md')) {
      appendFileSync(file, '');
      write(reports, 'report.md', text);
      return factoryWith({ ...fake.env, HC_TERMINAL_ID: 't101' }, worktree, 'report-done', file);
    },
    async report(text = 'Done.\n\n## Choices made alone\n\nNone\n') {
      write(reports, 'report.md', text);
      const { code, stderr } = await this.tryReport(text);
      if (code !== 0) throw new Error(`report-done exited ${code}\n${stderr}`);
    },
  };
}

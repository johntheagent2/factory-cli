/** A Feature whose documents are approved, and the playing of an Implementer, for the tests of the Build. */
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { approve, design, spec, ticket } from './documents.ts';
import { commit, factoryWith, herdr, ok, repo, stateOf, tempDir, write, type Herdr } from './support.ts';

/**
 * The repo's command. It adds the worktree it ran in to "ran.log" beside the Feature folder, waits while the file
 * "hold" or "hold-<worktree>" is there. When "linger" is beside the Feature folder, the first run that sees it starts a
 * process of its own, writes both process ids to "pids.log" and never ends. It fails when a file "broken" is in the worktree or "fail" beside the Feature folder.
 */
const check = `
const { spawn } = require('node:child_process');
const { appendFileSync, existsSync, rmSync, writeFileSync } = require('node:fs');
const { basename, resolve } = require('node:path');
const work = resolve(process.cwd(), '../../..');
const beside = (name) => resolve(work, name);
if (basename(resolve(process.cwd(), '..')) === 'worktrees') {
  appendFileSync(beside('ran.log'), basename(process.cwd()) + '\\n');
  const held = () => existsSync(beside('hold')) || existsSync(beside('hold-' + basename(process.cwd())));
  const hold = () => held() ? setTimeout(hold, 50) : done();
  const done = () => {
    if (existsSync('broken') || existsSync(beside('fail'))) {
      console.log('the check says no');
      process.exitCode = 1;
    }
  };
  if (existsSync(beside('linger'))) {
    rmSync(beside('linger'));
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
    writeFileSync(beside('pids.log'), process.pid + ' ' + child.pid);
  } else hold();
}
`;

interface Options {
  approve?: string[];
  prove?: boolean;
  /** The repos of the Feature, all of which may change. "web" alone if not said. */
  repos?: string[];
  /** Contracts of the design that exist already, so that any Ticket may use them. */
  contracts?: string[];
  /**
   * By default "run" plays each Reviewer that a "next" asks to read, who finds nothing, and runs "next" again, so that
   * tests of other things need not know of the review. "by hand" leaves that to the test.
   */
  reviews?: 'by hand';
}

/** A Feature with its repos, these Tickets, and everything approved and proven unless told otherwise. */
export async function approvedFeature(tickets: Record<string, Record<string, string>>, options: Options = {}) {
  const names = options.repos ?? ['web'];
  const contracts = options.contracts ?? [];
  const files = { 'check.js': check, 'contracts.txt': `${contracts.join('\n')}\n` };
  const repos = names.map((name) => repo(name, files));
  const work = tempDir();
  await ok(work, 'init', 'greeting', ...repos.map((each) => each.checkout));
  const folder = join(work, 'greeting');
  for (const name of names) await ok(folder, 'confirm-repo', name, '--change', '--no-git-network', '--test=node check.js');
  if (options.prove !== false) await ok(folder, 'prove');
  write(folder, 'docs/spec.md', spec);
  const sections = contracts.map((name) => `### ${name}\n\nExists in: ${names[0]}, contracts.txt\n`);
  write(folder, 'docs/design.md', design(sections.join('\n') || 'None'));
  for (const [name, lines] of Object.entries(tickets)) write(folder, `docs/issues/${name}.md`, ticket(lines));
  for (const document of options.approve ?? ['spec', 'design', 'breakdown']) await approve(folder, document);
  return { folder, work };
}

/** The same with the Build started from the terminal "t1". `run` runs a command of the script from there. */
export async function built(tickets: Record<string, Record<string, string>>, options: Options = {}) {
  const { folder, work } = await approvedFeature(tickets, options);
  const fake = herdr();
  const once = async (...args: string[]) => {
    const { code, stdout, stderr } = await factoryWith(fake.env, folder, ...args);
    if (code !== 0) throw new Error(`factory ${args.join(' ')} exited ${code}\n${stdout}\n${stderr}`);
    return stdout;
  };
  const run = async (...args: string[]) => {
    let output = await once(...args);
    while (args[0] === 'next' && options.reviews !== 'by hand') {
      const reading = stateOf(folder).tickets.filter(
        (ticket: { state: string; job: unknown; review: { reading: unknown } | null }) =>
          ticket.state === 'running' && !ticket.job && ticket.review?.reading,
      );
      if (reading.length === 0) break;
      for (const { name } of reading) await reviewer(folder, name, fake).review();
      output += await once(...args);
    }
    return output;
  };
  await run('build');
  return { folder, work, fake, run };
}

/** The worktrees the repo's command ran in. */
export function checksOf(folder: string): string[] {
  const log = join(folder, '../ran.log');
  return existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [];
}

/** The file of a Blocker as an Implementer writes it. */
export function blockerFile({ problem = 'The greeting cannot be formal.', inQuestion = [] as string[] } = {}) {
  const names = inQuestion.map((name) => `- ${name}`).join('\n') || 'None';
  return `## Problem\n\n${problem}\n\n## Evidence\n\nThe caller is a child.\n\n## In question\n\n${names}\n\n## Options\n\n### Keep it formal\n\nNo change.\n\n### Keep it casual\n\nSay "hi".\n\n## Recommendation\n\nKeep it casual, as it reads better.\n`;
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
    /** Writes the file of a Blocker and runs "raise-blocker" in the worktree, without failing on a refusal. */
    async tryRaise(text = blockerFile(), file = join(reports, 'blocker.md')) {
      write(reports, 'blocker.md', text);
      return factoryWith({ ...fake.env, HC_TERMINAL_ID: 't101' }, worktree, 'raise-blocker', file);
    },
    async raise(given: Parameters<typeof blockerFile>[0] = {}) {
      const { code, stdout, stderr } = await this.tryRaise(blockerFile(given));
      if (code !== 0) throw new Error(`raise-blocker exited ${code}\n${stderr}`);
      return stdout;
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

/** Plays the deslop of a Ticket. */
export function deslopper(folder: string, name: string, fake: Herdr) {
  const worktree = join(folder, 'worktrees', name);
  const tryDone = () => factoryWith({ ...fake.env, HC_TERMINAL_ID: 't102' }, worktree, 'deslop-done');
  return {
    worktree,
    commit(path: string, content: string) {
      write(worktree, path, content);
      commit(worktree, `Add ${path}`);
    },
    /** Runs "deslop-done" in the worktree, without failing on a refusal. */
    tryDone,
    async done() {
      const { code, stderr } = await tryDone();
      if (code !== 0) throw new Error(`deslop-done exited ${code}\n${stderr}`);
    },
  };
}

/** Has "next" open the deslop of each of these Tickets, which changes nothing and says that it is done. */
export async function deslopped(folder: string, fake: Herdr, ...names: string[]) {
  const { code, stderr } = await factoryWith(fake.env, folder, 'next');
  if (code !== 0) throw new Error(`next exited ${code}\n${stderr}`);
  for (const name of names) await deslopper(folder, name, fake).done();
}

/** The file of a review as a Reviewer writes it: the findings that must be fixed, the notes and the earlier ones. */
export function reviewFile({ mustFix = [] as string[], notes = [] as string[], earlier = [] as string[] } = {}) {
  const titled = (titles: string[]) => titles.map((title) => `### ${title}\n\nIn hello.txt: ${title}.\n`).join('\n') || 'None';
  const before = earlier.length > 0 ? `\n## Earlier findings\n\n${earlier.join('\n')}\n` : '';
  return `## Must fix\n\n${titled(mustFix)}\n\n## Notes\n\n${titled(notes)}\n${before}`;
}

/** Plays the Reviewer of a Ticket. */
export function reviewer(folder: string, name: string, fake: Herdr) {
  const worktree = join(folder, 'worktrees', name);
  const reports = join(folder, 'reports', name);
  const file = join(reports, 'review.md');
  return {
    worktree,
    reports,
    /** Writes the file and runs "report-review" in the worktree, without failing on a refusal. */
    async tryReview(given: Parameters<typeof reviewFile>[0] | string = {}) {
      write(reports, 'review.md', typeof given === 'string' ? given : reviewFile(given));
      return factoryWith({ ...fake.env, HC_TERMINAL_ID: 't103' }, worktree, 'report-review', file);
    },
    async review(given: Parameters<typeof reviewFile>[0] = {}) {
      const { code, stdout, stderr } = await this.tryReview(given);
      if (code !== 0) throw new Error(`report-review exited ${code}\n${stderr}`);
      return stdout;
    },
  };
}

/** Plays the Reviewer of the final diff of a repo. */
export const finalReviewer = (folder: string, repo: string, fake: Herdr) => reviewer(folder, `final_${repo}`, fake);

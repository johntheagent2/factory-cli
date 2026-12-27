/**
 * The final diffs: the review of the whole diff of each repo that changed, the fix Tickets made of what it finds and of
 * what the user sends back, and the user's approval, which holds while the content of the diff is what they saw.
 */
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { unsettled } from './blockers.ts';
import { checkReportFile, unstarted } from './commands.ts';
import * as herdr from './herdr.ts';
import { atOnce, isToInterrupt, settle } from './lifecycle.ts';
import { closeEarlierTab, closeTabOf, firstMessageOf, listed, tabShowing, tellOrchestrator } from './next.ts';
import { anotherHadBegun, handedOver, opened, terminalOf } from './reopen.ts';
import { arrive, interruptFinal } from './pause.ts';
import { finalNameOf, reportsOf, worktreeOf } from './places.ts';
import { Refusal } from './refusal.ts';
import { deliver, needOfFinal } from './attention.ts';
import { agentArgv, commandLines, labelsOf, script, ticketFileOf } from './sessions.ts';
import { findFeatureFolder, isAlive, log, oneWorktreeAtATime, readState, updateState, type FinalReview, type State, type Ticket } from './state.ts';
import { readReviewFile } from './tickets.ts';
import * as workspace from './workspace.ts';

/* The diff */

/** The sections of a diff, one for each file. */
const sectionsOf = (diff: string) => diff.split(/^(?=diff --git )/m).filter(Boolean);

/** Lines added and removed, and files. */
function sizeOf(diff: string): { files: number; added: number; removed: number } {
  let added = 0;
  let removed = 0;
  const sections = sectionsOf(diff);
  for (const section of sections) {
    const hunks = section.indexOf('\n@@ ');
    if (hunks < 0) continue;
    for (const line of section.slice(hunks).split('\n')) {
      if (line.startsWith('+')) added++;
      else if (line.startsWith('-')) removed++;
    }
  }
  return { files: sections.length, added, removed };
}

/** How the commit a ref is at is found. */
let tipOf = workspace.commitOf;

/** For "news", which looks every few seconds: the refs are read from their files, so that a look starts no git. */
export const readTipsFromFiles = () => void (tipOf = workspace.tipFromFiles);

/** The diffs this command has asked git for, by the commits they are between, which never changes what is in them. */
const asked = new Map<string, { base: string; head: string; content: Buffer; text: string; fingerprint: string }>();

/** The diff of a repo: the range from where the integration branch left the main branch, and what is in it. */
function finalDiff(folder: string, state: State, name: string) {
  const clonePath = join(folder, name);
  const { main } = state.repos.find((repo) => repo.name === name)!;
  const head = tipOf(clonePath, `refs/heads/${workspace.integrationBranchOf(state.feature)}`);
  const upstream = tipOf(clonePath, `refs/remotes/origin/${main}`);
  const key = [clonePath, head, upstream].join('\0');
  let diff = asked.get(key);
  if (!diff) {
    const base = workspace.mergeBaseOf(clonePath, head, upstream);
    const content = workspace.diffBetween(clonePath, base, head);
    // Read byte by byte, so that no two contents read the same.
    const text = content.toString('latin1');
    diff = { base, head, content, text, fingerprint: workspace.diffIdOf(text).slice(0, 12) };
    asked.set(key, diff);
  }
  return diff;
}

/** The repos that may change and whose integration branch differs from where it left the main branch. */
export const changedRepos = (folder: string, state: State) =>
  state.repos.filter((repo) => repo.role === 'change' && finalDiff(folder, state, repo.name).content.length > 0).map((repo) => repo.name);

/**
 * Whether the user's approval of the repo's diff counts: they gave one, and the content of the diff is what it was. The
 * one place that says so.
 */
export function approvalHolds(folder: string, state: State, repo: string): boolean {
  const approval = state.finals.find((each) => each.repo === repo)?.approval;
  return Boolean(approval) && approval!.fingerprint === finalDiff(folder, state, repo).fingerprint;
}

/* Fix Tickets */

/** The Tickets of the repo that are not merged, fix Tickets among them. */
export const unmerged = (state: State, repo: string) => state.tickets.filter((ticket) => ticket.repo === repo && ticket.state !== 'merged');

/**
 * Adds a fix Ticket for the repo, which declares nothing and depends on nothing, and goes through the life of any
 * Ticket. Its name has a "_", so that no Ticket of a breakdown can have it. Its text is a file in its report folder.
 */
export function addFixTicket(folder: string, state: State, repo: string, title: string, text: string): Ticket {
  const number = state.tickets.filter((ticket) => ticket.fix).length + 1;
  const slug = repo.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const name = ['fix', number, slug].filter(Boolean).join('_');
  const file = join(reportsOf(folder, name), 'ticket.md');
  mkdirSync(reportsOf(folder, name), { recursive: true });
  writeFileSync(file, `# ${title}\n\n**Repo:** ${repo}\n\n${text}`);
  const ticket: Ticket = { ...unstarted({ name, title, repo, dependencies: [], provides: [], uses: [] }), fix: file };
  state.tickets.push(ticket);
  settle(state.tickets);
  log(state, `${name}: added to fix ${repo}`);
  return ticket;
}

/* The review */

const entryOf = (state: State, repo: string) => state.finals.find((each) => each.repo === repo)!;

export const tabNameOf = (repo: string) => `${repo} final review`;

/** What the Reviewer of the whole diff is told: pointers, what to look for, and how to hand over. */
function firstMessage(folder: string, state: State, repo: string, base: string): string[] {
  const docs = join(folder, 'docs');
  const glossary = join(docs, 'GLOSSARY.md');
  const integration = workspace.integrationBranchOf(state.feature);
  const settled = state.blockers.filter((blocker) => blocker.settled).map((blocker) => blocker.number);
  const others = changedRepos(folder, state).filter((each) => each !== repo);
  return [
    `You are the final Reviewer of the repo ${repo}. Every Ticket is merged. Review the whole diff of the repo, in this worktree, which is detached at the head of ${integration}.`,
    `The fixed point is ${base}, where ${integration} left the main branch. The diff: git diff ${base}...HEAD`,
    `Spec: ${join(docs, 'spec.md')}`,
    `Design: ${join(docs, 'design.md')}`,
    ...(existsSync(glossary) ? [`Glossary: ${glossary}`] : []),
    'The Tickets, each with its repo and the report of its Implementer:',
    ...state.tickets.map(
      (ticket) => `  ${ticket.repo}: ${ticketFileOf(folder, ticket)}${ticket.report ? `, report ${ticket.report.path}` : ''}`,
    ),
    ...(others.length > 0
      ? [
          'Other repos that changed, to read when this one has to fit them:',
          ...others.map((each) => `  git -C "${join(folder, each)}" diff ${finalDiff(folder, state, each).base}...${integration}`),
        ]
      : []),
    ...(settled.length > 0 ? [`Settled Blockers, each shown by: ${script} blocker <number>`, `  ${settled.join(', ')}`] : []),
    ...commandLines(state, { name: finalNameOf(repo), repo }),
    `Report folder: ${reportsOf(folder, finalNameOf(repo))}`,
    'Each Ticket was reviewed by itself. Look in particular for Tickets that are right alone and wrong together.',
    'There is no Ticket to pause, so raise no Blocker: put a Breaking Change or Default Change that the design does not list under "## Notes", with a title that begins "For the user:". This is one reading, with no "## Earlier findings".',
    `When you have read it, write your review as a file in your report folder and run, in the worktree: ${script} report-review "<the file>"`,
  ];
}

/** The message with which a final Reviewer whose session ended is opened again. */
function reopening(folder: string, repo: string, how: 'resume' | 'anew', first: string[]): string[] {
  if (how === 'anew') return [...first, '', anotherHadBegun(folder, finalNameOf(repo))];
  return [
    `The factory's script, about your final review of ${repo}: your session had ended, and this is it again.`,
    'Your reading does not count, so read it from the start.',
    ...first,
  ];
}

/** Starts the session of the final Reviewer of a repo, in a worktree of its own. */
async function openReview(folder: string, repo: string, skipped: Set<string>): Promise<void> {
  const name = finalNameOf(repo);
  const worktree = worktreeOf(folder, name);
  const state = await readState(folder);
  const session = entryOf(state, repo).session!;
  const { id, reopen } = session;
  let terminal: string | null;
  try {
    // A command that was ended may have started the session without recording it.
    terminal = terminalOf(session) ?? null;
  } catch (error) {
    // The mark stays, so that the next "next" looks again before it starts anything.
    skipped.add(name);
    console.log(`${repo}: Herdr could not be asked for its final Reviewer. ${(error as Error).message}`);
    return;
  }
  try {
    if (!terminal) {
      const parent = state.orchestrator;
      if (!parent) throw new Error('No Herdr terminal has run "build" or "next", so there is no window to open a tab in.');
      const space = herdr.spaceOf(parent);
      const { base, head } = finalDiff(folder, state, repo);
      await oneWorktreeAtATime(folder, repo, () => workspace.addDetachedWorktree(join(folder, repo), worktree, head));
      const now = await updateState(folder, (latest) => {
        entryOf(latest, repo).reading = { base, head };
        return latest;
      });
      const owner = { name, repo };
      const first = () => firstMessage(folder, now, repo, base);
      const message = (reopen ? reopening(folder, repo, reopen.how, first()) : first()).join('\n');
      if (reopen) closeEarlierTab(repo, session);
      const argv = agentArgv(folder, now, owner, 'reviewer', id, tabNameOf(repo), message, [join(folder, 'reports')], reopen?.how === 'resume');
      // Kept, so that it can be sent again if it is lost.
      writeFileSync(firstMessageOf(folder, name, 'reviewer'), message);
      terminal = herdr.startSession({ folder: worktree, parent, labels: labelsOf(now, owner, 'reviewer', id, space), argv });
    }
  } catch (error) {
    skipped.add(name);
    await updateState(folder, (now) => {
      const entry = entryOf(now, repo);
      // One that is to be opened again stays so, as it has its work.
      Object.assign(entry, { job: null, reading: null, ...(!entry.session?.reopen && { session: null }) });
      log(now, `${repo}: no tab could be opened for its final Reviewer`);
    });
    console.log(`${repo}: no tab could be opened for its final Reviewer. ${(error as Error).message}\n"next" tries again when it is run again.`);
    return;
  }
  const startedAt = new Date().toISOString();
  const paused = await updateState(folder, (now) => {
    const session = entryOf(now, repo).session!;
    Object.assign(session, { terminal, startedAt });
    opened(session);
    // Paused while its session was started.
    if (now.paused) session.pause = { pid: null };
    log(now, `${repo}: its final Reviewer runs in terminal ${terminal}`);
    return Boolean(now.paused);
  });
  let tab: string | null = null;
  try {
    tab = (await tabShowing(terminal))?.id ?? null;
    if (tab) herdr.renameTab(tab, tabNameOf(repo));
  } catch (error) {
    console.log(`${repo}: its tab could not be named. ${(error as Error).message}`);
  }
  await updateState(folder, (now) => {
    const entry = entryOf(now, repo);
    entry.session!.tab = tab;
    if (entry.job?.pid === process.pid) entry.job = null;
  });
  console.log(`${repo}: opened a tab for its final Reviewer`);
  if (paused) await arrive({ id, terminal, tab, closed: false, startedAt });
}

/** Asks the final Reviewer, whose reading a pause ended, to read the diff as it is now, in the session it has. */
async function askAgain(folder: string, repo: string, skipped: Set<string>, justSent: Set<string>): Promise<void> {
  const name = finalNameOf(repo);
  const release = (change: (entry: FinalReview) => void) =>
    updateState(folder, (now) => {
      const entry = entryOf(now, repo);
      if (entry.job?.pid !== process.pid) return;
      entry.job = null;
      change(entry);
    });
  const state = await readState(folder);
  if (state.paused) return release(() => {});
  const { base, head } = finalDiff(folder, state, repo);
  await oneWorktreeAtATime(folder, repo, () => workspace.addDetachedWorktree(join(folder, repo), worktreeOf(folder, name), head));
  const now = await updateState(folder, (latest) => {
    entryOf(latest, repo).reading = { base, head };
    return latest;
  });
  const problem = deliver(entryOf(now, repo).session!, () => {
    justSent.add(name);
    return [
      `The factory's script, about your final review of ${repo}: read again.`,
      'Your reading does not count, so read it from the start.',
      ...firstMessage(folder, now, repo, base),
    ].join('\n');
  });
  if (problem) skipped.add(name);
  await release((entry) => {
    if (problem) entry.reading = null;
    else entry.session!.sentAt = new Date().toISOString();
  });
  console.log(`${repo}: its final Reviewer ${problem ? `is not asked to read again, as ${problem}. "next" tries again when it is run again.` : 'reads again'}`);
}

/** Closes the tab of a final Reviewer whose report is taken. */
async function closeReview(folder: string, repo: string, skipped: Set<string>): Promise<void> {
  const state = await readState(folder);
  const { tab, terminal } = entryOf(state, repo).session!;
  const ours = closeTabOf(state, { tab, terminal: terminal! });
  if (!ours) skipped.add(finalNameOf(repo));
  console.log(`${repo}: its final review tab is ${ours ? 'closed' : 'left open, as it holds a terminal that the script did not start'}`);
  await updateState(folder, (now) => {
    const entry = entryOf(now, repo);
    entry.job = null;
    if (ours) entry.session!.closed = true;
  });
}

export interface FinalDue {
  repo: string;
  kind: 'open' | 'ask' | 'close' | 'pause';
}

export const finalKey = ({ repo, kind }: FinalDue) => `next final ${kind} ${repo}`;

const pauseKey = (repo: string) => `${finalNameOf(repo)} pause`;

/**
 * What is due of the final reviews. A review starts once, when every Ticket of the breakdown is merged, no Blocker is
 * open and no fix Ticket of its repo is under way, at most three at a time, and not while the Baseline is `frozen`. While
 * the Build is paused, only Reviewers are interrupted.
 */
export function finalsDue(folder: string, state: State, frozen: boolean, skipped: Set<string>): FinalDue[] {
  if (state.paused) {
    return state.finals
      .filter(({ repo, session }) => session && isToInterrupt(session, isAlive) && !skipped.has(pauseKey(repo)))
      .map(({ repo }) => ({ repo, kind: 'pause' }));
  }
  const free = ({ repo, job }: FinalReview) => !skipped.has(finalNameOf(repo)) && !(job && isAlive(job.pid));
  const found: FinalDue[] = [];
  for (const entry of state.finals.filter(free)) {
    const { repo, session, reading, read, job } = entry;
    if (read) {
      if (session?.terminal && !session.closed) found.push({ repo, kind: 'close' });
    }
    // A command that ended while it opened the tab left its mark.
    else if (job?.kind === 'open') found.push({ repo, kind: 'open' });
    // Its session ended.
    else if (session?.reopen) {
      if (!frozen) found.push({ repo, kind: 'open' });
    }
    else if (session?.terminal && !session.closed && !reading && !frozen) found.push({ repo, kind: 'ask' });
  }

  const built = state.tickets.every((ticket) => ticket.fix || ticket.state === 'merged');
  if (built && !frozen && !state.blockers.some(unsettled)) {
    let places = atOnce - state.finals.filter((each) => !each.read && each.session).length;
    for (const repo of changedRepos(folder, state)) {
      const entry = state.finals.find((each) => each.repo === repo);
      if (places <= 0 || unmerged(state, repo).length > 0 || entry?.read || entry?.session || (entry && !free(entry))) continue;
      if (skipped.has(finalNameOf(repo))) continue;
      found.push({ repo, kind: 'open' });
      places -= 1;
    }
  }
  return found;
}

/**
 * Claims what is due of the final reviews and returns it to be run, each saying false when it failed unexpectedly. What
 * is sent to a Reviewer is noted in `justSent`.
 */
export function dueFinals(folder: string, state: State, frozen: boolean, skipped: Set<string>, justSent: Set<string>): (() => Promise<boolean>)[] {
  return finalsDue(folder, state, frozen, skipped).map(({ repo, kind }) => {
    let entry = state.finals.find((each) => each.repo === repo);
    entry ??= state.finals[state.finals.push({ repo, job: null, session: null, reading: null, read: null, notes: [], approval: null }) - 1]!;
    // An interrupt is claimed by its own mark, as another command may have the review in hand.
    if (kind === 'pause') entry.session!.pause = { pid: process.pid };
    else entry.job = { kind: kind === 'ask' ? 'review' : kind, pid: process.pid };
    if (kind === 'open' && !entry.session) {
      entry.session = { id: randomUUID(), terminal: null, tab: null, closed: false };
      log(state, `${repo}: opening a tab for its final Reviewer`);
    }
    return async () => {
      try {
        if (kind === 'open') await openReview(folder, repo, skipped);
        else if (kind === 'ask') await askAgain(folder, repo, skipped, justSent);
        else if (kind === 'close') await closeReview(folder, repo, skipped);
        else {
          skipped.add(pauseKey(repo));
          for (const line of await interruptFinal(folder, repo)) console.log(line);
        }
        return true;
      } catch (error) {
        skipped.add(finalNameOf(repo));
        console.error(`${repo}: its final review could not go on. ${(error as Error).stack ?? String(error)}`);
        return false;
      }
    };
  });
}

/** Takes the report of a final Reviewer. What must be fixed becomes one fix Ticket. */
export async function reportFinalReview(folder: string, repo: string, path: string): Promise<number> {
  const name = finalNameOf(repo);
  const worktree = worktreeOf(folder, name);
  const { fix, orchestrator } = await updateState(folder, (state) => {
    const entry = state.finals.find((each) => each.repo === repo);
    if (!entry?.reading || entry.read) throw new Refusal(`No final review of ${repo} is expected. End your turn.`);
    checkReportFile(folder, name, path, 'the review');
    const dirty = workspace.uncommitted(worktree);
    if (dirty || workspace.headCommit(worktree) !== entry.reading.head) {
      throw new Refusal(
        `The worktree is not as it was when your reading began. You change none of it: tell the user in your tab what is there.\n${dirty}`,
      );
    }
    const { mustFix, notes, problems } = readReviewFile(readFileSync(path, 'utf8'), []);
    if (problems.length > 0) throw new Refusal(`The review is not taken:\n${listed(problems)}`);
    Object.assign(entry, { read: { at: new Date().toISOString(), head: entry.reading.head }, notes, job: null });
    // One that could not be interrupted is done, so there is nothing left to interrupt.
    delete entry.session?.pause;
    handedOver(entry.session);
    log(state, `${repo}: its final diff is reviewed, ${mustFix.length} to fix, ${notes.length} note(s), ${path}`);
    const findings = mustFix.map(({ title, text }) => `## ${title}\n\n${text}\n`).join('\n');
    const fix =
      mustFix.length > 0
        ? addFixTicket(folder, state, repo, `Fix what the final review of ${repo} found`, `The review of the whole diff of the Feature found what must be fixed. Fix each.\n\n${findings}`)
        : null;
    return { fix: fix?.name, orchestrator: state.orchestrator };
  });
  console.log(`${repo}: your review is taken${fix ? `, and ${fix} is to fix what you found` : ''}. End your turn.`);
  tellOrchestrator(orchestrator, `${repo}: its final Reviewer reported. Run "next".`);
  return 0;
}

/* The user's part */

/** The repo, which is one that changed. */
function changedRepo(folder: string, state: State, name: string): string {
  const changed = state.build ? changedRepos(folder, state) : [];
  if (changed.includes(name)) return name;
  throw new Refusal(
    `There is no final diff of "${name}". ${changed.length > 0 ? `Repos that changed: ${changed.join(', ')}.` : 'No repo has changed.'}`,
  );
}

/** Refuses while a Ticket or fix Ticket of the repo is not merged. */
function checkMerged(state: State, repo: string): void {
  const left = unmerged(state, repo);
  const fixes = left.filter((ticket) => ticket.fix);
  if (fixes.length > 0) {
    throw new Refusal(`The fix Ticket ${fixes.map((ticket) => ticket.name).join(', ')} of ${repo} is still under way. Wait until it is merged: "next".`);
  }
  if (left.length > 0) {
    throw new Refusal(`Not every Ticket of ${repo} is merged: ${left.map((ticket) => ticket.name).join(', ')}. Go on with "next".`);
  }
}

export async function showFinal([name, ...rest]: string[]): Promise<number> {
  if (!name || rest.length > 0) throw new Refusal('Name one repo.\nUsage: show final <repo>');
  const folder = findFeatureFolder(process.cwd());
  const state = await readState(folder);
  const repo = changedRepo(folder, state, name);
  const { base, head, content, text, fingerprint } = finalDiff(folder, state, repo);
  const reports = reportsOf(folder, finalNameOf(repo));
  const file = join(reports, 'final.diff');
  mkdirSync(reports, { recursive: true });
  writeFileSync(file, content);

  const { files, added, removed } = sizeOf(text);
  const entry = state.finals.find((each) => each.repo === repo);
  const tickets = state.tickets.filter((ticket) => ticket.repo === repo);
  const oneLine = (value: string) => value.replace(/\s*\n\s*/g, ' ');
  const section = (title: string, lines: string[]) => [`===== ${title}`, ...(lines.length > 0 ? lines : ['None'])];
  console.log(
    [
      `===== The final diff of ${repo}`,
      `File: ${file}`,
      `Read it with git: git -C "${join(folder, repo)}" diff ${base}...${head}`,
      `Size: ${files} file(s), ${added} line(s) added, ${removed} removed`,
      ...section(
        'What each Implementer decided alone',
        tickets.filter((ticket) => ticket.report).map((ticket) => `${ticket.name}:\n${listed(ticket.report!.choices.split(/\r?\n/))}`),
      ),
      ...section('Notes', [
        ...(entry?.notes ?? []).map(({ title, text }) => `final review: ${title}: ${oneLine(text)}`),
        ...tickets.flatMap((ticket) => (ticket.review?.notes ?? []).map(({ title, text }) => `${ticket.name}: ${title}: ${oneLine(text)}`)),
      ]),
      ...section(
        'Reviews accepted with a reason',
        tickets.filter((ticket) => ticket.review?.accepted).map((ticket) => `${ticket.name}: ${ticket.review!.accepted}`),
      ),
      ...(entry?.read ? [] : ['===== Its final review is not done']),
      `===== Fingerprint: ${fingerprint}`,
    ].join('\n'),
  );
  return 0;
}

export async function approveFinal([name, given, ...rest]: string[]): Promise<number> {
  const usage = 'approve final <repo> <fingerprint>';
  if (!name || !given || rest.length > 0) throw new Refusal(`Give the repo and the fingerprint that "show final" printed.\nUsage: ${usage}`);
  const folder = findFeatureFolder(process.cwd());
  const commit = await updateState(folder, (state) => {
    const repo = changedRepo(folder, state, name);
    checkMerged(state, repo);
    const entry = state.finals.find((each) => each.repo === repo);
    if (!entry?.read) throw new Refusal(`The final review of ${repo} is not done. Wait for it: "next".`);
    const { head, fingerprint } = finalDiff(folder, state, repo);
    if (fingerprint !== given) {
      throw new Refusal(`The diff of ${repo} is not what was shown as ${given}. Run "show final ${repo}" again, and approve what it prints.`);
    }
    entry.approval = { commit: head, fingerprint, at: new Date().toISOString() };
    log(state, `approve final ${repo}: ${fingerprint} at ${head}`);
    return head;
  });
  console.log(`The final diff of ${name} is approved, as of commit ${commit.slice(0, 10)}. Run "next".`);
  return 0;
}

export async function sendBack([name, comments, ...rest]: string[]): Promise<number> {
  if (!name || !comments?.trim() || rest.length > 0) {
    throw new Refusal("Give the repo and the user's comments, word for word, in quotes.\nUsage: send-back <repo> '<comments>'");
  }
  const folder = findFeatureFolder(process.cwd());
  const fix = await updateState(folder, (state) => {
    const repo = changedRepo(folder, state, name);
    checkMerged(state, repo);
    const entry = state.finals.find((each) => each.repo === repo);
    if (entry) entry.approval = null;
    const text = `The user read the whole diff of the Feature and sent it back. Change what they ask for.\n\n## The user's comments\n\n${comments}\n`;
    log(state, `send-back ${repo}`);
    return addFixTicket(folder, state, repo, `Change what the user asked for in ${repo}`, text).name;
  });
  console.log(`${name} is sent back: ${fix} is to change what was said. Run "next".`);
  return 0;
}

/* Where the repos stand */

function standingLine(folder: string, state: State, repo: string): string {
  const left = unmerged(state, repo);
  const fixes = left.filter((ticket) => ticket.fix);
  if (fixes.length > 0) return `being fixed, by ${fixes.map((ticket) => ticket.name).join(', ')}`;
  if (left.length > 0) return `being built, as ${left.map((ticket) => ticket.name).join(', ')} is not merged`;
  const entry = state.finals.find((each) => each.repo === repo);
  if (!entry?.read) return entry?.session ? 'being reviewed' : 'being reviewed, which has not started';
  if (approvalHolds(folder, state, repo)) return `approved, as of commit ${entry.approval!.commit.slice(0, 10)}`;
  const mergedIn = entry.approval?.mergedIn;
  const when = mergedIn ? `, when the main branch was merged in, at ${mergedIn.slice(0, 10)}` : '';
  const lapsed = entry.approval ? `, as the diff changed since you approved it${when}` : '';
  return `waits for you${lapsed}: show final ${repo}`;
}

/** Where each changed repo stands, once the Tickets of the breakdown are merged, as "status" and "next" print it. */
export function finalLines(folder: string, state: State, justSent: Set<string>): string[] {
  if (state.finals.length === 0 && !state.tickets.every((ticket) => ticket.state === 'merged')) return [];
  const changed = changedRepos(folder, state);
  // A PR that is merged leaves no diff behind, and the landing says what became of it.
  if (changed.length === 0) return state.landings.some((each) => each.pushed) ? [] : ['Final diffs: no repo has changed.'];
  const lines = changed.flatMap((repo) => {
    const entry = state.finals.find((each) => each.repo === repo);
    const session = entry?.session;
    let problem: string | undefined;
    try {
      problem = entry && needOfFinal(entry, justSent.has(finalNameOf(repo)))?.text;
    } catch (error) {
      problem = `Herdr could not be asked how it is. ${(error as Error).message}`;
    }
    return [
      `  ${repo}: ${standingLine(folder, state, repo)}`,
      ...(session?.terminal && !session.closed ? [`    tab: "${tabNameOf(repo)}" (terminal ${session.terminal})`] : []),
      ...(problem ? [`    session: ${problem}`] : []),
    ];
  });
  return ['Final diffs:', ...lines];
}

const isApproved = (folder: string, state: State, repo: string) => unmerged(state, repo).length === 0 && approvalHolds(folder, state, repo);

/** Whether nothing is left to wait for: every Ticket is merged and every changed repo approved. */
export const finalsDone = (folder: string, state: State) =>
  state.tickets.every((ticket) => ticket.state === 'merged') &&
  changedRepos(folder, state).every((repo) => isApproved(folder, state, repo));

/** What "news" tells of the repos once every Ticket is merged: each that waits for the user, and that all are approved. */
export function finalNews(folder: string, state: State): { key: string; line: string }[] {
  const changed = changedRepos(folder, state);
  if (changed.length === 0) return [{ key: 'approved', line: 'No repo has changed, so nothing waits for the user.' }];
  if (changed.every((repo) => isApproved(folder, state, repo))) {
    return [{ key: 'approved', line: 'Every changed repo is approved. The landing is next.' }];
  }
  return changed
    .filter((repo) => state.finals.find((each) => each.repo === repo)?.read && !isApproved(folder, state, repo))
    .map((repo) => ({
      // By the diff, so that it is told again when an approval has lapsed.
      key: `waits ${repo} ${finalDiff(folder, state, repo).fingerprint}`,
      line: `${repo}: it waits for the user. Run "show final ${repo}" and bring it to them.`,
    }));
}

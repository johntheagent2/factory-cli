/** "next": does all that is due, at the same time, and says where every Ticket stands. */
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { Refusal } from './refusal.ts';
import { endCommands, endCommandsWhenInterrupted, runChecks } from './checks.ts';
import {
  findFeatureFolder,
  isAlive,
  log,
  oneWorktreeAtATime,
  readState,
  updateState,
  type Commands,
  type Failure,
  type State,
  type Ticket,
} from './state.ts';
import * as workspace from './workspace.ts';
import { implementerArgv, plugin, reportsOf, worktreeOf } from './sessions.ts';
import * as herdr from './herdr.ts';
import {
  atOnce,
  documentKinds,
  documents,
  due,
  fixAttempts,
  mergingIn,
  placesTaken,
  settle,
  standingOf,
  stepAfter,
  stepWhenFailed,
  stepWhenMoved,
  takeAttempt,
  toSend,
  type Due,
  type Standing,
} from './lifecycle.ts';

export const listed = (lines: string[]) => lines.map((line) => `  ${line}`).join('\n');

export const standingLine = (standing: Standing) =>
  standing.status === 'lapsed' ? `lapsed, as ${standing.why}` : standing.status;

/** Why nothing may start or merge: the documents that are not approved as they are. */
export function baselineProblems(folder: string, state: State): string[] {
  return documentKinds.flatMap((kind) => {
    const standing = standingOf(folder, state.approvals, kind);
    if (standing.status === 'approved') return [];
    return [
      `The ${documents[kind].title} is ${standingLine(standing)}. Approve it (show ${kind}, then approve ${kind} <fingerprint>), or put it back as it was approved.`,
    ];
  });
}

export const commandsOf = ({ install, typecheck, test }: Commands) => [install, typecheck, test].filter(Boolean);

/** Prints what an action has to say, each line with the name of its Ticket, as actions run at the same time. */
const lines = (name: string, text: string) => text.split(/\r?\n/).map((line) => `${name}: ${line}`).join('\n');
const say = (name: string, text: string) => console.log(lines(name, text));

const ticketNamed = (state: State, name: string) => state.tickets.find((ticket) => ticket.name === name)!;

/** Whether this process still has the Ticket marked for this job. */
const marked = (ticket: Ticket, kind: Due['kind']) => ticket.job?.kind === kind && ticket.job.pid === process.pid;

/** Marks what is due as this command's, before it is done. */
function claim(state: State, { kind, ticket }: Due): void {
  // The mark of checks whose command is gone keeps which command ran, until that is ended.
  ticket.job = { kind, pid: process.pid, ...(ticket.job?.command && { command: ticket.job.command }) };
  if (ticket.state === 'ready') {
    ticket.state = 'running';
    ticket.step = 'build';
    ticket.sessions.implementer = { id: randomUUID(), terminal: null, tab: null, closed: false };
    log(state, `${ticket.name}: opening a tab for its Implementer`);
  }
  // Before it is sent, so that a report that answers it is taken, also when this command is ended.
  if (kind === 'send') ticket.step = stepWhenFailed;
  if (kind === 'merge') ticket.merge = { onto: ticket.checked!.base, commit: ticket.checked!.commit };
}

/** One thing that is due, of one Ticket. A name added to `skipped` is not tried again by this command. */
type Action = (folder: string, name: string, skipped: Set<string>) => Promise<void>;

/** Herdr shows the tab of a terminal a moment after it has started it. */
async function tabShowing(terminal: string) {
  for (let tries = 0; tries < 20; tries++) {
    const tab = herdr.tabOf({ id: null, terminal });
    if (tab) return tab;
    await delay(250);
  }
}

const openSession: Action = async (folder, name, skipped) => {
  const state = await readState(folder);
  const ticket = ticketNamed(state, name);
  const session = ticket.sessions.implementer!;
  let terminal = session.terminal;
  try {
    // A command that was ended may have started the session without recording it.
    terminal ??= herdr.terminalLabelled('factory.session', session.id) ?? null;
  } catch (error) {
    // The mark stays, so that the next "next" looks again before it starts anything.
    skipped.add(name);
    say(name, `Herdr could not be asked for its session. ${(error as Error).message}`);
    return;
  }
  try {
    if (!terminal) {
      const parent = state.orchestrator;
      if (!parent) throw new Error('No Herdr terminal has run "build" or "next", so there is no window to open a tab in.');
      const space = herdr.spaceOf(parent);
      const worktree = worktreeOf(folder, name);
      await oneWorktreeAtATime(folder, ticket.repo, () =>
        workspace.addWorktree(
          join(folder, ticket.repo),
          worktree,
          workspace.ticketBranchOf(state.feature, name),
          workspace.integrationBranchOf(state.feature),
        ),
      );
      const argv = implementerArgv(folder, state, ticket, session.id);
      const labels = {
        'herdr.space': space,
        'factory.feature': state.feature,
        'factory.ticket': name,
        'factory.session': session.id,
      };
      terminal = herdr.startSession({ folder: worktree, parent, labels, argv });
    }
  } catch (error) {
    skipped.add(name);
    await updateState(folder, (now) => {
      const current = ticketNamed(now, name);
      if (!marked(current, 'open')) return;
      Object.assign(current, { state: 'ready', step: null, job: null, sessions: {} });
      log(now, `${name}: no tab could be opened`);
    });
    say(name, `no tab could be opened. ${(error as Error).message}\n"next" tries again when it is run again.`);
    return;
  }

  await updateState(folder, (now) => {
    ticketNamed(now, name).sessions.implementer!.terminal = terminal;
    log(now, `${name}: its Implementer runs in terminal ${terminal}`);
  });
  let tab: string | null = null;
  try {
    tab = (await tabShowing(terminal))?.id ?? null;
    if (tab) herdr.renameTab(tab, name);
  } catch (error) {
    say(name, `its tab could not be named. ${(error as Error).message}`);
  }
  await updateState(folder, (now) => {
    const current = ticketNamed(now, name);
    current.sessions.implementer!.tab = tab;
    if (marked(current, 'open')) current.job = null;
  });
  say(name, 'opened a tab for its Implementer');
};

/** Merges the integration branch into the Ticket's and runs the repo's commands there, without the lock. */
async function checkWorktree(folder: string, state: State, ticket: Ticket) {
  const worktree = worktreeOf(folder, ticket.name);
  const branch = workspace.ticketBranchOf(state.feature, ticket.name);
  const integration = workspace.integrationBranchOf(state.feature);
  const failed = (kind: Failure['kind'], reason: string, output: string) => ({
    failure: { kind, reason, output },
    base: '',
    head: null,
  });

  if (workspace.checkedOutBranch(worktree) !== branch) {
    return failed('worktree', `its worktree is not on ${branch}`, worktree);
  }
  workspace.abortMerge(worktree);
  const dirty = workspace.uncommitted(worktree);
  if (dirty) return failed('uncommitted', 'its worktree has changes that are not committed', dirty);
  const base = workspace.commitOf(join(folder, ticket.repo), `refs/heads/${integration}`);
  const conflicts = workspace.mergeInto(worktree, base, `Merge ${integration} into ${branch}`);
  if (conflicts.length > 0) return failed('conflict', `merging ${integration} into it conflicts`, conflicts.join('\n'));

  const head = workspace.headCommit(worktree);
  say(ticket.name, 'running the checks');
  const commands = commandsOf(state.repos.find((repo) => repo.name === ticket.repo)!.commands!);
  const failure = await runChecks(commands, worktree, (command) =>
    updateState(folder, (now) => {
      const current = ticketNamed(now, ticket.name);
      if (marked(current, 'checks')) current.job!.command = command;
    }),
  );
  if (!failure) return { failure: null, base, head };
  const reason = `"${failure.command}" exited ${failure.exitCode}`;
  return { failure: { kind: 'command' as const, reason, output: failure.output }, base, head };
}

const check: Action = async (folder, name) => {
  const state = await readState(folder);
  // What is left of checks that were cut short, which would work in the same worktree.
  const left = ticketNamed(state, name).job?.command;
  if (left) {
    say(name, 'ending what is left of the checks that were cut short');
    endCommands(left);
  }
  const { failure, base, head } = await checkWorktree(folder, state, ticketNamed(state, name));
  const outcome = await updateState(folder, (now) => {
    const ticket = ticketNamed(now, name);
    if (!marked(ticket, 'checks')) return null;
    ticket.job = null;
    // A result for a Ticket that has moved since, or for commits that are not there any more, moves nothing on.
    if (ticket.state !== 'running' || ticket.step !== 'checks') return null;
    if (head && workspace.headCommit(worktreeOf(folder, name)) !== head) return null;
    if (failure) {
      ticket.failure = failure;
      log(now, `${name}: ${failure.reason}`);
      return failure.reason;
    }
    ticket.checked = { base, commit: head! };
    ticket.step = stepAfter('checks');
    log(now, `${name}: the checks passed on ${head}`);
    return 'the checks passed';
  });
  say(name, outcome ?? 'it moved while the checks ran, so their result is dropped');
};

/** How many lines of the output are in the message. The file it names has all that is kept. */
const linesSent = 20;

/** What the Implementer is told about the failure of its Ticket. */
function messageOf(state: State, ticket: Ticket, file: string): string {
  const { kind, reason, output } = ticket.failure!;
  const integration = workspace.integrationBranchOf(state.feature);
  const script = join(plugin, 'src/factory.ts');
  const what = {
    command: [`${reason}. The end of its output:`, ...output.split(/\r?\n/).slice(-linesSent)],
    conflict: [
      `Merging ${integration} into your branch conflicts in these files:`,
      output,
      `In your worktree, run "git merge ${integration}" and resolve the conflicts.`,
    ],
    uncommitted: [
      'Your worktree has changes that are not committed, which a command of the repo can leave:',
      output,
      'Commit them, have git ignore what must not be committed, or remove them.',
    ],
    worktree: [reason],
  }[kind];
  return [
    `The factory's script, about your Ticket ${ticket.name}: fix attempt ${ticket.attempts + 1} of ${fixAttempts}.`,
    ...what,
    `All of the kept output: ${file}`,
    `Fix it in your worktree, commit, and hand over your report again: node "${script}" report-done "<your report file>"`,
    'If you cannot fix it within this Ticket, stop as you would with a Blocker.',
  ].join('\n');
}

/** The Tickets whose Implementer this command sent a failure, and may not have started on it yet. */
const justSent = new Set<string>();

/** Sends the failure to the Implementer in the session it has. It takes an attempt only once it is sent. */
const send: Action = async (folder, name, skipped) => {
  const state = await readState(folder);
  const ticket = ticketNamed(state, name);
  // Its report may have come since it was claimed.
  if (!ticket.failure) return;
  const { terminal } = ticket.sessions.implementer!;
  const attempt = ticket.attempts + 1;
  let problem = '';
  try {
    const standing = herdr.standingOf(terminal!);
    if (standing?.how === 'ended') problem = 'its session has ended';
    // What is typed at a prompt would answer it, which is the user's to do.
    else if (standing?.how === 'blocked') problem = 'its session is at a prompt, which you answer in its tab';
    else {
      const reports = reportsOf(folder, name);
      const file = join(reports, `failure-${attempt}.txt`);
      mkdirSync(reports, { recursive: true });
      writeFileSync(file, `${ticket.failure.reason}\n\n${ticket.failure.output}\n`);
      herdr.send(terminal!, messageOf(state, ticket, file));
      justSent.add(name);
    }
  } catch (error) {
    problem = (error as Error).message;
  }
  if (problem) skipped.add(name);
  await updateState(folder, (now) => {
    const current = ticketNamed(now, name);
    if (!marked(current, 'send')) return;
    current.job = null;
    if (problem) return;
    takeAttempt(current);
    log(now, `${name}: its failure is sent to its Implementer, as fix attempt ${attempt}`);
  });
  say(
    name,
    problem
      ? `its failure is not sent, as ${problem}. "next" tries again when it is run again.`
      : `sent to its Implementer, as fix attempt ${attempt} of ${fixAttempts}`,
  );
};

const merge: Action = async (folder, name) => {
  const state = await readState(folder);
  const ticket = ticketNamed(state, name);
  const clonePath = join(folder, ticket.repo);
  const integration = workspace.integrationBranchOf(state.feature);
  const { onto, commit } = ticket.merge!;
  // A command that was ended may have merged without recording it.
  const done =
    workspace.contains(clonePath, integration, commit) ||
    workspace.mergeCommit(clonePath, integration, onto, commit, `Merge ${name}: ${ticket.title}`);
  await updateState(folder, (now) => {
    const current = ticketNamed(now, name);
    current.job = null;
    current.merge = null;
    if (done) {
      Object.assign(current, { state: 'merged', step: null });
      settle(now.tickets);
      log(now, `${name}: merged ${commit} into ${integration}`);
    } else {
      Object.assign(current, { step: stepWhenMoved, checked: null });
      log(now, `${name}: ${integration} moved since its checks`);
    }
  });
  say(name, done ? 'merged' : `${integration} moved since its checks, which run again`);
};

/** Closes the tab of a merged Ticket, if it holds no terminal that the script did not start. */
const closeSession: Action = async (folder, name, skipped) => {
  const state = await readState(folder);
  const session = ticketNamed(state, name).sessions.implementer!;
  const started = new Set(state.tickets.flatMap((ticket) => Object.values(ticket.sessions).map((each) => each.terminal)));
  let closed = false;
  try {
    const tab = herdr.tabOf({ id: session.tab, terminal: session.terminal! });
    const ours = !tab || tab.terminals.every((each) => started.has(each.terminal));
    if (tab && ours) herdr.closeTab(tab.id);
    closed = ours;
    say(name, `its tab is ${ours ? 'closed' : 'left open, as it holds a terminal that the script did not start'}`);
  } catch (error) {
    say(name, `its tab could not be closed. ${(error as Error).message}`);
  }
  if (!closed) skipped.add(name);
  await updateState(folder, (now) => {
    const current = ticketNamed(now, name);
    current.job = null;
    if (!closed) return;
    current.sessions.implementer!.closed = true;
    log(now, `${name}: its tab is closed`);
  });
};

const actions: Record<Due['kind'], Action> = { open: openSession, checks: check, send, merge, close: closeSession };

/** What an action could not do when it failed in a way that nobody foresaw. */
const couldNot: Record<Due['kind'], string> = {
  open: 'its session could not be started',
  checks: 'the checks could not be run',
  send: 'its failure could not be sent',
  merge: 'could not be merged',
  close: 'its tab could not be closed',
};

/** Does one thing that is due. False when it failed unexpectedly, which is told and keeps no other from its result. */
async function perform(folder: string, kind: Due['kind'], name: string, skipped: Set<string>): Promise<boolean> {
  try {
    await actions[kind](folder, name, skipped);
    return true;
  } catch (error) {
    skipped.add(name);
    console.error(lines(name, `${couldNot[kind]}. ${(error as Error).stack ?? String(error)}`));
    // The mark of "open" stays, by which a later "next" finds the session again. Another merge of the repo need not wait.
    if (kind !== 'open') {
      await updateState(folder, (now) => {
        const ticket = ticketNamed(now, name);
        // The mark stays while it names a command, by which a later "next" ends what is left of it.
        if (marked(ticket, kind) && !ticket.job!.command) ticket.job = null;
      }).catch((second: Error) => console.error(lines(name, second.message)));
    }
    return false;
  }
}

export async function next(given: string[]): Promise<number> {
  if (given.length > 0) throw new Refusal('"next" takes no arguments.');
  const folder = findFeatureFolder(process.cwd());
  await updateState(folder, (state) => {
    if (!state.build) throw new Refusal('The Build has not started. Start it with "build".');
    state.orchestrator = process.env.HC_TERMINAL_ID ?? state.orchestrator;
  });

  const skipped = new Set<string>();
  const underWay = new Set<Promise<void>>();
  let failed = false;
  const stopListening = endCommandsWhenInterrupted();
  try {
    for (;;) {
      const found = await updateState(folder, (state) => {
        settle(state.tickets);
        const found = due(state.tickets, baselineProblems(folder, state).length > 0, skipped, isAlive);
        found.forEach((each) => claim(state, each));
        return found.map(({ kind, ticket }) => ({ kind, name: ticket.name }));
      });
      for (const { kind, name } of found) {
        const action: Promise<void> = perform(folder, kind, name, skipped).then((done) => {
          failed ||= !done;
          underWay.delete(action);
        });
        underWay.add(action);
      }
      if (underWay.size === 0) break;
      await Promise.race(underWay);
    }
  } finally {
    await Promise.all(underWay);
    stopListening();
  }

  const state = await readState(folder);
  for (const { name, job } of state.tickets) {
    if (!job || job.pid === process.pid || !isAlive(job.pid)) continue;
    say(name, `left to another "next" (process ${job.pid}), which ${doing[job.kind]}`);
  }
  console.log(ticketReport(folder, state));
  return failed ? 1 : 0;
}

/** What the command that has a Ticket in hand does with it. */
const doing: Record<Due['kind'], string> = {
  open: 'is starting its session',
  checks: 'runs its checks',
  send: 'is sending its failure to its Implementer',
  merge: 'is merging it',
  close: 'is closing its tab',
};

const indented = (text: string, by: string) => text.split(/\r?\n/).map((line) => `${by}${line}`).join('\n');

/** Who or what a Ticket waits for. */
function waitsFor(state: State, ticket: Ticket, frozen: boolean): string | null {
  const approvals = 'the documents to be approved as they are';
  if (ticket.state === 'merged') return null;
  if (ticket.state === 'waiting') {
    const merged = new Set(state.tickets.filter((each) => each.state === 'merged').map((each) => each.name));
    return `${ticket.dependencies.filter((name) => !merged.has(name)).join(', ')} to be merged`;
  }
  if (ticket.state === 'ready') {
    if (frozen) return approvals;
    return placesTaken(state.tickets) < atOnce ? '"next", to start it' : 'a free place';
  }
  const busy = ticket.job && isAlive(ticket.job.pid) ? ticket.job.kind : null;
  const attempt = `fix attempt ${ticket.attempts + 1} of ${fixAttempts}`;
  if (toSend(ticket)) {
    return busy ? 'its failure to be sent to its Implementer' : `"next", to send its failure as ${attempt}: ${ticket.failure!.reason}`;
  }
  if (ticket.failure) {
    const spent = ticket.failure.kind === 'worktree' ? '' : ` after ${fixAttempts} fix attempts`;
    return `a judgement of the Orchestrator, as ${ticket.failure.reason}${spent}`;
  }
  if (ticket.step === 'build') {
    return ticket.sentBack ? `the Implementer's report, as it was sent back: ${ticket.sentBack}` : "the Implementer's report";
  }
  if (ticket.step === 'checks') return busy ? 'the checks, which are running' : '"next", to run the checks';
  if (frozen) return approvals;
  const before = mergingIn(state.tickets, ticket.repo, isAlive);
  return before && before !== ticket ? `its turn to merge in ${ticket.repo}, after ${before.name}` : 'the merge';
}

/** What may need somebody about a session that has not reported. One that is `owed` a turn may still be at "done". */
function sessionProblem(terminal: string, owed: boolean): string | null {
  let standing;
  try {
    standing = herdr.standingOf(terminal);
  } catch (error) {
    return `Herdr could not be asked how it is. ${(error as Error).message}`;
  }
  if (!standing) return null;
  const { how, message } = standing;
  if (how === 'blocked') {
    return message === 'trust this folder'
      ? 'waits for you in its tab: Claude Code asks whether to trust the folder'
      : `is at a prompt (${message || 'unknown'}), and waits for you in its tab`;
  }
  if (how === 'error') return `failed: ${message}`;
  if (how === 'done' && owed) return null;
  if (how === 'done') return 'finished its turn without a report. Read in its tab what it needs';
  return 'has ended without a report';
}

/** Where every Ticket stands, as "status" and "next" print it. */
export function ticketReport(folder: string, state: State): string {
  const problems = baselineProblems(folder, state);
  const report = problems.length > 0 ? [`Nothing starts or merges:\n${listed(problems)}`] : [];
  report.push(`Places taken: ${placesTaken(state.tickets)} of ${atOnce}`, 'Tickets:');
  for (const ticket of state.tickets) {
    report.push(`  ${ticket.name}: ${ticket.state}${ticket.step ? `, step ${ticket.step}` : ''}`);
    const session = ticket.sessions.implementer;
    if (session?.terminal && !session.closed) {
      report.push(`    tab: "${ticket.name}" (terminal ${session.terminal})`);
    }
    if (ticket.state === 'running' && ticket.attempts > 0) {
      report.push(`    fix attempts: ${ticket.attempts} of ${fixAttempts}`);
    }
    const waiting = waitsFor(state, ticket, problems.length > 0);
    if (waiting) report.push(`    waits for: ${waiting}`);
    if (ticket.failure) report.push(indented(ticket.failure.output, '      '));
    if (ticket.state === 'running' && ticket.step === 'build' && session?.terminal) {
      const problem = sessionProblem(session.terminal, justSent.has(ticket.name) || toSend(ticket));
      if (problem) report.push(`    session: ${problem}`);
    }
    if (ticket.report) report.push(`    choices made alone:\n${indented(ticket.report.choices, '      ')}`);
  }
  return report.join('\n');
}

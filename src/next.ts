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
  type Blocker,
  type Commands,
  type Failure,
  type Job,
  type State,
  type Ticket,
} from './state.ts';
import * as workspace from './workspace.ts';
import { implementerArgv, plugin, reportsOf, worktreeOf } from './sessions.ts';
import * as herdr from './herdr.ts';
import { concerns, raiseBlocker, unsettled, applyBlockers } from './blockers.ts';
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
  // An interrupt is claimed by its own mark, as another command may have the Ticket in hand.
  if (kind === 'halt') {
    ticket.interrupt &&= { pid: process.pid };
    return;
  }
  // The mark of checks whose command is gone keeps which command ran, until that is ended.
  ticket.job = { kind, pid: process.pid, ...(ticket.job?.command && { command: ticket.job.command }) };
  if (ticket.state === 'ready') {
    ticket.state = 'running';
    ticket.step = 'build';
    const begun = ticket.sessions.implementer;
    ticket.sessions.implementer ??= { id: randomUUID(), terminal: null, tab: null, closed: false };
    log(state, `${ticket.name}: ${begun ? 'goes on with its Implementer' : 'opening a tab for its Implementer'}`);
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
  /** The Blockers whose answers are in the first message. */
  let told: number[] = [];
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
      // A Blocker may have been raised while the worktree was added.
      const now = await readState(folder);
      const current = ticketNamed(now, name);
      if (current.state !== 'running') {
        await updateState(folder, (latest) => {
          const each = ticketNamed(latest, name);
          if (marked(each, 'open')) each.job = null;
        });
        return;
      }
      const argv = implementerArgv(folder, now, current, session.id);
      if (current.untold.length > 0) {
        told = current.untold;
        argv[argv.length - 1] += `\n\n${settledBefore(folder, now, current).join('\n')}`;
      }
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
      current.job = null;
      if (current.state !== 'running') return;
      Object.assign(current, { state: 'ready', step: null, sessions: {} });
      log(now, `${name}: no tab could be opened`);
    });
    say(name, `no tab could be opened. ${(error as Error).message}\n"next" tries again when it is run again.`);
    return;
  }

  await updateState(folder, (now) => {
    const current = ticketNamed(now, name);
    current.sessions.implementer!.terminal = terminal;
    current.untold = current.untold.filter((number) => !told.includes(number));
    // Stopped while its session was started.
    if (current.state === 'stopped') current.interrupt = { pid: null };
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
  const failure = await runChecks(commands, worktree, async (command) => {
    const stopped = await updateState(folder, (now) => {
      const current = ticketNamed(now, ticket.name);
      if (marked(current, 'checks')) current.job!.command = command;
      return current.state !== 'running';
    });
    // It was stopped before the command was recorded, so whoever stopped it could not end it.
    if (stopped) endCommands(command);
  });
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
  // A Blocker may have stopped it since it was claimed.
  if (ticketNamed(state, name).state !== 'running') {
    await updateState(folder, (now) => {
      const ticket = ticketNamed(now, name);
      if (marked(ticket, 'checks')) ticket.job = null;
    });
    return;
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

/**
 * Types the message into the session, and says why not when it cannot be. What is typed at a prompt would answer it,
 * which is the user's to do. `message` is made only when it is sent.
 */
function deliver(terminal: string, message: () => string): string {
  try {
    const standing = herdr.standingOf(terminal);
    if (standing?.how === 'ended') return 'its session has ended';
    if (standing?.how === 'blocked') return 'its session is at a prompt, which you answer in its tab';
    herdr.send(terminal, message());
    return '';
  } catch (error) {
    return (error as Error).message;
  }
}

/** Sends the failure to the Implementer in the session it has. It takes an attempt only once it is sent. */
const send: Action = async (folder, name, skipped) => {
  const state = await readState(folder);
  const ticket = ticketNamed(state, name);
  // Its report may have come since it was claimed, or a Blocker may have stopped it.
  if (!ticket.failure || ticket.state !== 'running') {
    await updateState(folder, (now) => {
      const current = ticketNamed(now, name);
      if (marked(current, 'send')) current.job = null;
    });
    return;
  }
  const attempt = ticket.attempts + 1;
  const problem = deliver(ticket.sessions.implementer!.terminal!, () => {
    const reports = reportsOf(folder, name);
    const file = join(reports, `failure-${attempt}.txt`);
    mkdirSync(reports, { recursive: true });
    writeFileSync(file, `${ticket.failure!.reason}\n\n${ticket.failure!.output}\n`);
    justSent.add(name);
    return messageOf(state, ticket, file);
  });
  if (problem) skipped.add(name);
  await updateState(folder, (now) => {
    const current = ticketNamed(now, name);
    if (!marked(current, 'send')) return;
    current.job = null;
    if (problem) return;
    takeAttempt(current);
    // Stopped while it was sent, so it may be working on it.
    if (current.state === 'stopped') current.interrupt = { pid: null };
    log(now, `${name}: its failure is sent to its Implementer, as fix attempt ${attempt}`);
  });
  say(
    name,
    problem
      ? `its failure is not sent, as ${problem}. "next" tries again when it is run again.`
      : `sent to its Implementer, as fix attempt ${attempt} of ${fixAttempts}`,
  );
};

/** The Blockers that stopped or held the Ticket, which its Implementer has not been told of. */
const untoldOf = (state: State, ticket: Ticket) => state.blockers.filter((blocker) => ticket.untold.includes(blocker.number));

/** What became of each of them: its answer and the documents it changed, or that it does not touch the Ticket. */
function settledFor(folder: string, state: State, ticket: Ticket, documentsChanged: string): string[] {
  return untoldOf(state, ticket).flatMap((blocker) => [
    '',
    `Blocker ${blocker.number}, raised by ${blocker.ticket === ticket.name ? 'you' : blocker.ticket}.`,
    `The problem: ${blocker.problem}`,
    // Of its own failure it has not seen the end.
    ...(blocker.renewsAttempts && blocker.ticket === ticket.name
      ? ['What failed last:', ...blocker.evidence.split(/\r?\n/).slice(-linesSent)]
      : []),
    ...(blocker.settled
      ? [`The user's answer: ${blocker.settled.answer}`]
      : ['A change of the documents was drafted for it, which does not touch your Ticket after all.']),
    ...(blocker.settled?.how === 'amendment'
      ? [documentsChanged, ...blocker.settled.changed!.map((path) => `  ${join(folder, path)}`)]
      : []),
  ]);
}

const amended = (state: State, ticket: Ticket) => untoldOf(state, ticket).some((blocker) => blocker.settled?.how === 'amendment');

/** What goes into the first message of a session, for a Ticket that waited for Blockers before it had one. */
const settledBefore = (folder: string, state: State, ticket: Ticket) => [
  'Before you started, this was settled:',
  // A session that starts has read none of them yet.
  ...settledFor(folder, state, ticket, 'These documents were changed:'),
  '',
  amended(state, ticket)
    ? 'The documents you are pointed to are as changed, so build from them and hold what you build against the answer.'
    : 'The Spec, the design and the Tickets are unchanged, so hold what you build against the answer.',
];

/** What an Implementer that was stopped is sent, once all the Blockers that stopped it are settled. */
function goOn(folder: string, state: State, ticket: Ticket): string[] {
  const script = join(plugin, 'src/factory.ts');
  const settled = untoldOf(state, ticket).some((blocker) => blocker.settled);
  return [
    `The factory's script, about your Ticket ${ticket.name}: go on. ${settled ? 'You were stopped by what is settled now.' : 'Nothing keeps you stopped any more.'}`,
    ...settledFor(folder, state, ticket, 'The documents were changed. Read these again:'),
    '',
    ...(ticket.sentBack
      ? [`Before you were stopped you were sent this to fix: ${ticket.sentBack}. See ${join(reportsOf(folder, ticket.name), `failure-${ticket.attempts}.txt`)}`]
      : []),
    `${amended(state, ticket) ? '' : 'The Spec, the design and the Tickets are unchanged. '}Your files are as you left them, those not committed too.`,
    `Go on in your worktree and change what ${amended(state, ticket) ? 'the answer and the changed documents make' : 'the answer makes'} wrong. Then run the checks, commit and hand over your report again, also if you had reported before: node "${script}" report-done "<your report file>"`,
  ];
}

/** Sends the Implementer of a Ticket that goes on the answers it waited for, in the session it has. */
const resume: Action = async (folder, name, skipped) => {
  const state = await readState(folder);
  const ticket = ticketNamed(state, name);
  const release = (change: (current: Ticket) => void) =>
    updateState(folder, (now) => {
      const current = ticketNamed(now, name);
      if (!marked(current, 'resume')) return;
      current.job = null;
      change(current);
    });
  if (ticket.state !== 'running' || ticket.untold.length === 0) return release(() => {});
  const problem = deliver(ticket.sessions.implementer!.terminal!, () => {
    justSent.add(name);
    return goOn(folder, state, ticket).join('\n');
  });
  if (problem) skipped.add(name);
  await updateState(folder, (now) => {
    const current = ticketNamed(now, name);
    if (!marked(current, 'resume')) return;
    current.job = null;
    if (problem) return;
    current.untold = current.untold.filter((number) => !ticket.untold.includes(number));
    if (current.state === 'stopped') current.interrupt = { pid: null };
    log(now, `${name}: the answers are sent to its Implementer`);
  });
  say(name, problem ? `the answer is not sent, as ${problem}. "next" tries again when it is run again.` : 'told the answer, and goes on');
};

/**
 * Interrupts the tab of a Stopped Ticket and ends its checks. What Herdr refuses is told and recorded, and left for a
 * later "next".
 */
export async function halt(folder: string, name: string, skipped = new Set<string>()): Promise<void> {
  const ticket = ticketNamed(await readState(folder), name);
  if (ticket.state !== 'running' && ticket.job?.command) endCommands(ticket.job.command);
  let problem = '';
  if (ticket.interrupt && ticket.state === 'stopped') {
    const { id, terminal: recorded } = ticket.sessions.implementer!;
    try {
      // A command that was ended may have started the session without recording it.
      const terminal = recorded ?? herdr.terminalLabelled('factory.session', id);
      const standing = terminal ? herdr.standingOf(terminal) : undefined;
      // Esc would answer the question whether to trust the folder with no, which ends the session.
      if (standing?.how === 'blocked' && standing.message === 'trust this folder') {
        problem = 'it asks whether to trust the folder, which you answer in its tab';
      } else if (terminal && standing?.how !== 'ended') herdr.interrupt(terminal);
    } catch (error) {
      problem = (error as Error).message;
    }
  }
  if (problem) skipped.add(name);
  await updateState(folder, (now) => {
    const current = ticketNamed(now, name);
    if (current.job && !isAlive(current.job.pid) && current.state !== 'running') current.job = null;
    if (!current.interrupt) return;
    current.interrupt = problem ? { pid: null } : null;
    log(now, `${name}: ${problem ? `its tab could not be interrupted: ${problem}` : 'its tab is interrupted'}`);
  });
  if (problem) {
    say(name, `its tab could not be interrupted, and the guard refuses all but reading there. ${problem}\n"next" tries again.`);
  }
}

/**
 * Halts the Tickets that this command has just stopped and marked as its own to interrupt, so that a "next" does not do
 * it too. What fails is left to a "next".
 */
export async function haltStopped(folder: string, names: string[]): Promise<void> {
  for (const name of names) {
    try {
      await halt(folder, name);
    } catch (error) {
      await updateState(folder, (state) => {
        const ticket = ticketNamed(state, name);
        ticket.interrupt &&= { pid: null };
        log(state, `${name}: could not be halted: ${(error as Error).message}`);
      });
      console.log(`${name}: could not be halted, and "next" does it. ${(error as Error).message}`);
    }
  }
}

/** Tells the Orchestrator in one line, which may be lost. */
export function tellOrchestrator(orchestrator: string | null, line: string): void {
  if (!orchestrator) return;
  try {
    herdr.send(orchestrator, line);
  } catch (error) {
    console.log(`The Orchestrator could not be told, and will see it anyway. ${(error as Error).message}`);
  }
}

/**
 * Raises a Blocker in the name of each Ticket whose failure is not sent to its Implementer any more: its fix attempts
 * are used up, or its worktree is not on its branch.
 */
function raiseStuck(state: State): Blocker[] {
  return state.tickets.flatMap((ticket) => {
    const { failure, job } = ticket;
    if (ticket.state !== 'running' || !failure || toSend(ticket) || ticket.merge || (job && isAlive(job.pid))) return [];
    const spent = failure.kind !== 'worktree';
    const problem = spent ? `${failure.reason}, after ${fixAttempts} fix attempts` : failure.reason;
    const options = spent
      ? [
          { title: 'Go on with a hint', text: `The Implementer gets your answer as a hint and ${fixAttempts} new attempts.` },
          { title: 'Look at the design', text: 'The failure may mean that the design or the Ticket is wrong. Read them before you answer.' },
        ]
      : [
          { title: 'Put the worktree back', text: 'Check out the branch of the Ticket in its worktree, then answer.' },
          { title: 'Ask what happened', text: 'Read in the tab of the Ticket why it left its branch, then answer with what to do.' },
        ];
    ticket.failure = null;
    const why = spent
      ? 'The Implementer has not found the cause in three attempts, and a hint is the cheapest thing to try.'
      : 'Nothing can be checked or merged while the worktree is elsewhere.';
    return [
      raiseBlocker(state, {
        ticket: ticket.name,
        problem: `${ticket.name}: ${problem}`,
        evidence: `${failure.reason}\n${failure.output}`,
        inQuestion: [],
        options,
        recommendation: { option: options[0]!.title, why },
        renewsAttempts: spent,
      }),
    ];
  });
}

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
      // A Blocker raised during the merge affects it, now that the merge is not completed.
      applyBlockers(now);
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

const actions: Record<Due['kind'], Action> = {
  open: openSession,
  checks: check,
  send,
  resume,
  merge,
  close: closeSession,
  halt,
};

/** What an action could not do when it failed in a way that nobody foresaw. */
const couldNot: Record<Due['kind'], string> = {
  open: 'its session could not be started',
  checks: 'the checks could not be run',
  send: 'its failure could not be sent',
  resume: 'the answer could not be sent',
  halt: 'its tab could not be interrupted',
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
      let raised: Blocker[] = [];
      let orchestrator: string | null = null;
      const found = await updateState(folder, (state) => {
        raised = raiseStuck(state);
        orchestrator = state.orchestrator;
        settle(state.tickets);
        const found = due(state.tickets, baselineProblems(folder, state).length > 0, skipped, isAlive);
        found.forEach((each) => claim(state, each));
        return found.map(({ kind, ticket }) => ({ kind, name: ticket.name }));
      });
      for (const { number, ticket } of raised) {
        say(ticket, `raised Blocker ${number}. Show it to the user: blocker ${number}`);
        tellOrchestrator(orchestrator, `${ticket}: the script raised Blocker ${number}. Run "next".`);
      }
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
const doing: Record<Job['kind'], string> = {
  open: 'is starting its session',
  checks: 'runs its checks',
  send: 'is sending its failure to its Implementer',
  resume: 'is telling its Implementer the answer',
  merge: 'is merging it',
  close: 'is closing its tab',
  restart: 'is starting it over',
};

const indented = (text: string, by: string) => text.split(/\r?\n/).map((line) => `${by}${line}`).join('\n');

/** Who or what a Ticket waits for. */
function waitsFor(state: State, ticket: Ticket, frozen: boolean): string | null {
  const approvals = 'the documents to be approved as they are';
  if (ticket.state === 'merged') return null;
  if (ticket.state === 'paused' || ticket.state === 'stopped' || ticket.state === 'held') {
    const open = state.blockers.filter((blocker) => unsettled(blocker) && concerns(blocker, ticket.name));
    return `an answer to Blocker ${open.map((blocker) => blocker.number).join(' and ')}`;
  }
  if (ticket.state === 'waiting') {
    const merged = new Set(state.tickets.filter((each) => each.state === 'merged').map((each) => each.name));
    return `${ticket.dependencies.filter((name) => !merged.has(name)).join(', ')} to be merged`;
  }
  if (ticket.state === 'ready') {
    if (frozen) return approvals;
    const goesOn = ticket.untold.length > 0 && ticket.sessions.implementer?.terminal;
    const start = goesOn ? '"next", to tell it the answer' : '"next", to start it';
    return placesTaken(state.tickets) < atOnce ? start : 'a free place';
  }
  const busy = ticket.job && isAlive(ticket.job.pid) ? ticket.job.kind : null;
  const attempt = `fix attempt ${ticket.attempts + 1} of ${fixAttempts}`;
  if (ticket.untold.length > 0) return busy ? 'the answer to be sent to its Implementer' : '"next", to tell it the answer';
  if (toSend(ticket)) {
    return busy ? 'its failure to be sent to its Implementer' : `"next", to send its failure as ${attempt}: ${ticket.failure!.reason}`;
  }
  if (ticket.failure) return `"next", to raise a Blocker, as ${ticket.failure.reason}`;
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

/** The Blockers that are open, each with the Ticket that raised it and those that wait for it. */
function openBlockers({ blockers, tickets }: State): string[] {
  const open = blockers.filter(unsettled);
  if (open.length === 0) return [];
  return [
    'Open Blockers ("blocker <number>" shows one in full):',
    ...open.flatMap((blocker) => {
      const waiting = tickets
        .filter((each) => each.name !== blocker.ticket && concerns(blocker, each.name))
        .filter((each) => each.state !== 'merged' && each.state !== 'running')
        .map((each) => `${each.name} (${each.state})`);
      return [
        `  ${blocker.number}: raised by ${blocker.ticket}: ${blocker.problem.split(/\r?\n/)[0]}`,
        `     waiting for it: ${waiting.join(', ') || 'no other Ticket'}`,
      ];
    }),
  ];
}

/** Where every Ticket stands, as "status" and "next" print it. */
export function ticketReport(folder: string, state: State): string {
  const problems = baselineProblems(folder, state);
  const report = problems.length > 0 ? [`Nothing starts or merges:\n${listed(problems)}`] : [];
  report.push(...openBlockers(state), `Places taken: ${placesTaken(state.tickets)} of ${atOnce}`, 'Tickets:');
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
      const owed = justSent.has(ticket.name) || toSend(ticket) || ticket.untold.length > 0;
      const problem = sessionProblem(session.terminal, owed);
      if (problem) report.push(`    session: ${problem}`);
    }
    if (ticket.report) report.push(`    choices made alone:\n${indented(ticket.report.choices, '      ')}`);
  }
  return report.join('\n');
}

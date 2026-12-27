/** "next": does all that is due, at the same time, and says where every Ticket stands. */
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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
  type AgentRole,
  type Blocker,
  type Commands,
  type Failure,
  type Job,
  type Reopen,
  type Session,
  type State,
  type Ticket,
} from './state.ts';
import * as workspace from './workspace.ts';
import { firstMessageFor, labelsOf, plugin, reportsOf, reviewerPointers, sessionArgv, ticketFileOf, tabName, worktreeOf } from './sessions.ts';
import * as herdr from './herdr.ts';
import { anotherHadBegun, noteEnded, opened, startedTerminals, takeOver, terminalOf } from './reopen.ts';
import { impactsDue, impactWaitOf, unreadFor, writeImpactChecks } from './impact.ts';
import { concerns, raiseBlocker, unsettled, applyBlockers } from './blockers.ts';
import { finalNameOf } from './places.ts';
import { deliver, needOf, needOfFinal, type Need } from './attention.ts';
import { arrive, carryOn, interruptPaused } from './pause.ts';
import {
  atOnce,
  deslopMinutes,
  deslopTabToClose,
  documentKinds,
  documents,
  deslopCutShort,
  due,
  isToInterrupt,
  fixAttempts,
  fixRounds,
  openFindings,
  stepAfterChecks,
  takeRound,
  forgetDeslop,
  roleAt,
  mergingIn,
  placesTaken,
  settle,
  skipKeys,
  standingOf,
  stepAfter,
  stepWhenFailed,
  stepWhenMoved,
  takeAttempt,
  toSend,
  type Due,
  type Standing,
} from './lifecycle.ts';
import { dueFinals, finalKey, finalLines, finalsDue } from './final.ts';
import { landingLines } from './landing.ts';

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

/** How an agent of a Ticket is spoken of. */
const agentName: Record<AgentRole, string> = { implementer: 'its Implementer', deslop: 'its deslop', reviewer: 'its Reviewer' };

const newSession = () => ({ id: randomUUID(), terminal: null, tab: null, closed: false });

/** Marks what is due as this command's, before it is done. */
function claim(state: State, { kind, ticket }: Due): void {
  // An interrupt is claimed by its own mark, as another command may have the Ticket in hand.
  if (kind === 'halt') {
    ticket.interrupt = { pid: process.pid };
    return;
  }
  // So are the interrupts of a pause, session by session.
  if (kind === 'pause') {
    for (const session of Object.values(ticket.sessions)) {
      if (isToInterrupt(session, isAlive)) session.pause = { pid: process.pid };
    }
    return;
  }
  // A deslop is a new session each time. One whose opening was cut short is opened on.
  const newDeslop = kind === 'open' && ticket.step === 'deslop' && ticket.job?.kind !== 'open';
  // The mark of checks whose command is gone keeps which command ran, until that is ended.
  ticket.job = { kind, pid: process.pid, ...(ticket.job?.command && { command: ticket.job.command }) };
  if (ticket.state === 'ready') {
    ticket.state = 'running';
    ticket.step = 'build';
    const begun = ticket.sessions.implementer;
    ticket.sessions.implementer ??= newSession();
    log(state, `${ticket.name}: ${begun ? 'goes on with its Implementer' : 'opening a tab for its Implementer'}`);
  }
  if (newDeslop) {
    ticket.sessions.deslop = newSession();
    log(state, `${ticket.name}: opening a tab for its deslop`);
  }
  // One that is opened again to fix something goes back to build, as when that is sent to it.
  if (kind === 'open' && ticket.sessions.implementer?.reopen && (ticket.failure || ticket.review?.send)) ticket.step = stepWhenFailed;
  if (kind === 'open' && ticket.step === 'review' && !ticket.sessions.reviewer) {
    ticket.sessions.reviewer = newSession();
    log(state, `${ticket.name}: opening a tab for its Reviewer`);
  }
  // Before it is sent, so that a report that answers it is taken, also when this command is ended.
  if (kind === 'send') ticket.step = stepWhenFailed;
  if (kind === 'merge') ticket.merge = { onto: ticket.checked!.base, commit: ticket.checked!.commit };
}

/** One thing that is due, of one Ticket. A name added to `skipped` is not tried again by this command. */
type Action = (folder: string, name: string, skipped: Set<string>) => Promise<void>;

/** Herdr shows the tab of a terminal a moment after it has started it. */
export async function tabShowing(terminal: string) {
  for (let tries = 0; tries < 20; tries++) {
    const tab = herdr.tabOf({ id: null, terminal });
    if (tab) return tab;
    await delay(250);
  }
}

/**
 * Records where a deslop starts from, before its session is there. A worktree with changes that are not committed gets
 * none, as dropping it would remove them: the checks send them to the Implementer, after whose report it runs.
 */
async function beginDeslop(folder: string, name: string): Promise<boolean> {
  const worktree = worktreeOf(folder, name);
  const dirty = workspace.uncommitted(worktree);
  const before = workspace.headCommit(worktree);
  await updateState(folder, (now) => {
    const ticket = ticketNamed(now, name);
    if (dirty) {
      Object.assign(ticket, { step: stepAfter('deslop'), job: null });
      delete ticket.sessions.deslop;
      return;
    }
    const startedAt = new Date().toISOString();
    ticket.deslop = { before, after: null, startedAt, outcome: null, commits: [], reason: null, again: null, unhanded: true };
  });
  return !dirty;
}

/**
 * Records that a reading begins, before the Reviewer is asked. A worktree that is not as it was checked goes back to the
 * checks, which send its changes to the Implementer, as the review of it would be refused.
 */
async function beginReading(folder: string, name: string): Promise<boolean> {
  const worktree = worktreeOf(folder, name);
  const dirty = workspace.uncommitted(worktree);
  const head = workspace.headCommit(worktree);
  return updateState(folder, (now) => {
    const ticket = ticketNamed(now, name);
    // A Blocker may have come since it was claimed.
    if (ticket.state !== 'running' || ticket.step !== 'review') {
      if (ticket.job?.pid === process.pid) ticket.job = null;
      return false;
    }
    if (dirty || head !== ticket.checked?.commit) {
      Object.assign(ticket, { step: stepWhenMoved, checked: null, job: null });
      // One that was to be started for this is started after the checks.
      if (!ticket.sessions.reviewer?.terminal && !ticket.sessions.reviewer?.reopen) delete ticket.sessions.reviewer;
      log(now, `${name}: its worktree is not as it was checked, so the checks run again before its review`);
      say(name, 'its worktree is not as it was checked, so the checks run again before its review');
      return false;
    }
    ticket.review ??= { reading: null, read: null, readings: 0, due: true, findings: [], notes: [], rounds: 0, send: null, judge: false, accepted: null };
    ticket.review.reading = { head };
    return true;
  });
}

/** Forgets a session that could not be started, so that a later "next" starts over. */
function withdraw(ticket: Ticket, role: AgentRole): void {
  // One that is to be opened again has its work, and is left as it is.
  if (ticket.sessions[role]!.reopen) {
    if (role === 'reviewer' && ticket.review) ticket.review.reading = null;
    ticket.job = null;
  } else if (role === 'implementer') Object.assign(ticket, { state: 'ready', step: null, job: null, sessions: {} });
  else if (role === 'reviewer') {
    delete ticket.sessions.reviewer;
    if (ticket.review) ticket.review.reading = null;
    ticket.job = null;
  }
  // A Stopped Ticket keeps its Step and its Implementer's session.
  else {
    delete ticket.sessions[role];
    Object.assign(ticket, { deslop: null, job: null });
  }
}

const openSession: Action = async (folder, name, skipped) => {
  const state = await readState(folder);
  const ticket = ticketNamed(state, name);
  const role = roleAt(ticket.step);
  const session = ticket.sessions[role]!;
  let terminal = session.terminal;
  try {
    // A command that was ended may have started the session without recording it.
    terminal = terminalOf(session) ?? null;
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
      if (role === 'deslop' && !(await beginDeslop(folder, name))) {
        say(name, 'its worktree has changes that are not committed, so there is no deslop before they are dealt with');
        return;
      }
      if (role === 'reviewer' && !(await beginReading(folder, name))) {
        return;
      }
      const { reopen } = current.sessions[role]!;
      let argv: string[];
      if (reopen) {
        // As it is now, after the reading of a Reviewer began.
        const latest = await readState(folder);
        const { message, owes } = reopening(folder, latest, ticketNamed(latest, name), role);
        // Recorded first, so that it counts also when this command is ended once the session is there.
        await updateState(folder, (each) => {
          ticketNamed(each, name).sessions[role]!.reopen!.owes = owes;
        });
        closeEarlierTab(name, session);
        argv = sessionArgv(folder, latest, ticketNamed(latest, name), role, session.id, { resumed: reopen.how === 'resume', message });
      } else {
        argv = sessionArgv(folder, now, current, role, session.id);
        // The answers are the Implementer's to be told.
        if (role === 'implementer' && current.untold.length > 0) {
          told = current.untold;
          argv[argv.length - 1] += `\n\n${settledBefore(folder, now, current).join('\n')}`;
        }
      }
      const labels = labelsOf(now, current, role, session.id, space);
      // Kept, so that it can be sent again if it is lost.
      writeFileSync(firstMessageOf(folder, name, role), argv.at(-1)!);
      terminal = herdr.startSession({ folder: worktree, parent, labels, argv });
    }
  } catch (error) {
    skipped.add(name);
    await updateState(folder, (now) => {
      const current = ticketNamed(now, name);
      if (!marked(current, 'open')) return;
      current.job = null;
      // A Blocker may have stopped it, but a deslop that was never started has left nothing behind.
      if (current.state !== 'running' && role === 'implementer') return;
      withdraw(current, role);
      log(now, `${name}: no tab could be opened`);
    });
    say(name, `no tab could be opened. ${(error as Error).message}\n"next" tries again when it is run again.`);
    return;
  }

  const paused = await updateState(folder, (now) => {
    const current = ticketNamed(now, name);
    current.sessions[role]!.terminal = terminal;
    current.sessions[role]!.startedAt = new Date().toISOString();
    // Paused while its session was started.
    if (now.paused && current.state !== 'stopped') current.sessions[role]!.pause = { pid: null };
    current.untold = current.untold.filter((number) => !told.includes(number));
    countTold(current, opened(current.sessions[role]!));
    // Stopped while its session was started.
    if (current.state === 'stopped') current.interrupt = { pid: null };
    log(now, `${name}: ${agentName[role]} runs in terminal ${terminal}`);
    return Boolean(now.paused);
  });
  let tab: string | null = null;
  try {
    tab = (await tabShowing(terminal))?.id ?? null;
    if (tab) herdr.renameTab(tab, tabName(name, role));
  } catch (error) {
    say(name, `its tab could not be named. ${(error as Error).message}`);
  }
  await updateState(folder, (now) => {
    const current = ticketNamed(now, name);
    current.sessions[role]!.tab = tab;
    if (marked(current, 'open')) current.job = null;
  });
  say(name, `opened a tab for ${agentName[role]}`);
  if (paused) await arrive({ ...session, terminal, startedAt: new Date().toISOString() });
};

export const firstMessageOf = (folder: string, name: string, role: AgentRole) => join(folder, 'sessions', `${name}-${role}.txt`);

/** A session that may have lost its first message. */
interface Started {
  /** The name of its worktree, and what its lines begin with. */
  name: string;
  said: string;
  role: AgentRole;
  agent: string;
  session: Session;
  need: () => Need | null;
  /** The session as it is in a later state. */
  of: (state: State) => Session;
}

function startedSessions({ tickets, finals }: State): Started[] {
  return [
    ...tickets.flatMap((ticket) =>
      (Object.keys(ticket.sessions) as AgentRole[]).map((role) => ({
        name: ticket.name,
        said: ticket.name,
        role,
        agent: agentName[role],
        session: ticket.sessions[role]!,
        need: () => needOf(ticket, role),
        of: (now: State) => ticketNamed(now, ticket.name).sessions[role]!,
      })),
    ),
    ...finals.flatMap((entry) =>
      entry.session
        ? [
            {
              name: finalNameOf(entry.repo),
              said: entry.repo,
              role: 'reviewer' as const,
              agent: 'its final Reviewer',
              session: entry.session,
              need: () => needOfFinal(entry),
              of: (now: State) => now.finals.find((each) => each.repo === entry.repo)!.session!,
            },
          ]
        : [],
    ),
  ];
}

/** Counts for the Ticket what the message told that its session was opened again with. */
function countTold(ticket: Ticket, owes: Reopen['owes']): void {
  if (!owes) return;
  ticket.untold = ticket.untold.filter((number) => !owes.answers.includes(number));
  // Each does nothing when a report that answers it came first.
  if (owes.failure) takeAttempt(ticket);
  if (owes.findings) takeRound(ticket);
}

/** Closes the tab of the session that ended, unless it holds another terminal. */
export function closeEarlierTab(name: string, { tab: id, earlier }: Session): void {
  const terminal = earlier?.at(-1);
  if (!terminal) return;
  try {
    const tab = herdr.tabOf({ id, terminal });
    if (tab && tab.terminals.every((each) => each.terminal === terminal)) herdr.closeTab(tab.id);
  } catch (error) {
    say(name, `the tab of the session that ended could not be closed. ${(error as Error).message}`);
  }
}

/**
 * The message a session is opened again with, from the script, with all that is owed to it at this point, and what of that
 * counts once it is started.
 */
function reopening(folder: string, state: State, ticket: Ticket, role: AgentRole) {
  const anew = ticket.sessions[role]!.reopen!.how === 'anew';
  const head = [
    `The factory's script, about your Ticket ${ticket.name}: your session had ended, and this is it again. Your files are as you left them, those not committed too.`,
  ];
  const owes = { answers: [] as number[], failure: false, findings: false };
  const before = anew ? [...firstMessageFor(folder, state, ticket, role), '', anotherHadBegun(folder, ticket.name)] : head;
  if (role === 'reviewer') {
    // A new session whose earlier one never handed over has its first message, and nothing to read again.
    const again = anew && !ticket.review!.read ? [] : readAgain(folder, state, ticket);
    return { message: [...before, ...again].join('\n'), owes };
  }
  const script = join(plugin, 'src/factory.ts');
  const report = `When you are done and everything is committed, hand over your report: node "${script}" report-done "<your report file>"`;
  // A new session knows none of the answers the earlier one was told.
  const answered = anew
    ? state.blockers.filter((blocker) => blocker.settled && concerns(blocker, ticket.name)).map((blocker) => blocker.number)
    : [];
  const untold = [...new Set([...answered, ...ticket.untold])];
  owes.answers = ticket.untold;
  owes.findings = Boolean(ticket.review?.send);
  // A new session has it in its first message.
  if (!anew) before.push(`Your Ticket: ${ticketFileOf(folder, ticket)}`);
  if (untold.length > 0) {
    const told = { ...ticket, untold };
    const answers = anew ? settledBefore(folder, state, told) : settledFor(folder, state, told, 'The documents were changed. Read these again:');
    before.push(...answers);
  }
  if (toSend(ticket)) {
    owes.failure = true;
    before.push('', ...messageOf(state, ticket, writeFailure(folder, ticket)).split('\n'));
  } else if (ticket.sentBack) before.push('', sentBefore(folder, ticket));
  if (openFindings(ticket).length > 0) {
    before.push('', `Findings of your Reviewer are open: ${writeFindings(folder, ticket)}`, ...answering(ticket));
  }
  return { message: [...before, '', anew ? report : `Go on where you were. ${report}`].join('\n'), owes };
}

/**
 * Sends each session that never got its first message the message again, once. It is claimed before it is sent, so that
 * two commands do not both do it.
 */
async function sendLost(folder: string): Promise<void> {
  const state = await readState(folder);
  if (state.paused) return;
  for (const { name, said, role, agent, session, need: needs, of } of startedSessions(state)) {
    let need: Need | null = null;
    try {
      need = needs();
    } catch {
      // "status" says that Herdr cannot be asked.
    }
    if (need?.kind !== 'lost' || session.resent) continue;
    const mark = (resent: boolean) =>
      updateState(folder, (now) => {
        const held = of(now);
        if (Boolean(held.resent) === resent) return false;
        Object.assign(held, { resent, ...(resent && { sentAt: new Date().toISOString() }) });
        if (resent) log(now, `${said}: the first message of ${agent} is sent again`);
        return true;
      });
    if (!(await mark(true))) continue;
    const problem = deliver(session, () => readFileSync(firstMessageOf(folder, name, role), 'utf8'));
    if (problem) await mark(false);
    else justSent.add(name);
    say(said, problem ? `the first message of ${agent} is not sent again, as ${problem}` : `${agent} never got its first message, which is sent again`);
  }
}

const sessionEnded = 'its session ended';

/** Why the session of a deslop is over without its command, or null while it may still get there. */
function deslopFailure(terminal: string, startedAt: string): string | null {
  const standing = herdr.standingOf(terminal);
  // What it waits for at a prompt is the user's, however long it takes.
  if (standing?.how === 'blocked') return null;
  if (standing?.how === 'ended') return sessionEnded;
  if (standing?.how === 'error') return `its session failed: ${standing.message}`;
  if (standing?.how === 'done') return 'its session finished its turn without "deslop-done"';
  const long = Date.now() - Date.parse(startedAt) > deslopMinutes * 60_000;
  return long ? `it ran for more than ${deslopMinutes} minutes` : null;
}

/** Looks at a deslop that is at work, and drops it when its session is over. */
const watch: Action = async (folder, name, skipped) => {
  skipped.add(skipKeys.watch({ name }));
  const ticket = ticketNamed(await readState(folder), name);
  let reason: string | null = null;
  try {
    if (ticket.deslop?.outcome === null) reason = deslopFailure(ticket.sessions.deslop!.terminal!, ticket.deslop.startedAt);
  } catch (error) {
    say(name, `Herdr could not be asked how its deslop is. ${(error as Error).message}`);
  }
  const dropped = await updateState(folder, (now) => {
    const current = ticketNamed(now, name);
    if (!marked(current, 'watch')) return false;
    current.job = null;
    // A Stopped one is cut short instead, and done again.
    if (!reason || current.state !== 'running' || current.step !== 'deslop' || current.deslop?.outcome !== null) return false;
    // One that was cut short by the end of its session is done again, once.
    const redo = reason === sessionEnded && !current.deslopEnded;
    Object.assign(current.deslop, { outcome: 'dropped', reason, again: false, redo });
    log(now, `${name}: deslop is dropped, as ${reason}`);
    return true;
  });
  if (dropped) say(name, `deslop is dropped, as ${reason}`);
};

/** Puts the worktree of a deslop that failed back, once its tab is closed, and goes on without it. */
const putBack: Action = async (folder, name) => {
  await updateState(folder, (now) => {
    const ticket = ticketNamed(now, name);
    if (!marked(ticket, 'putback')) return;
    ticket.job = null;
    const { deslop } = ticket;
    if (ticket.state !== 'running' || ticket.step !== 'deslop' || deslop?.outcome !== 'dropped') return;
    forgetDeslop(worktreeOf(folder, name), workspace.ticketBranchOf(now.feature, name), ticket);
    if (deslop.redo) {
      // Forgotten with its session, so that a new one is started.
      delete ticket.sessions.deslop;
      ticket.deslopEnded = true;
    } else {
      // What became of it is kept, so that it is not done again.
      ticket.deslop = { ...deslop, unhanded: false };
      ticket.step = stepAfter('deslop');
    }
    log(now, `${name}: its worktree is back at ${deslop.before}`);
  });
  say(name, 'its worktree is as it was before deslop');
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
      return current.state !== 'running' || Boolean(current.job?.cut);
    });
    // It was stopped or paused before the command was recorded, so whoever did that could not end it.
    if (stopped) endCommands(command);
  });
  if (!failure) return { failure: null, base, head };
  const reason = `"${failure.command}" exited ${failure.exitCode}`;
  return { failure: { kind: 'command' as const, reason, output: failure.output }, base, head };
}

/**
 * Takes deslop's commits off the branch while checks without them are under way. Also for checks that were cut short,
 * or did so before them: it does nothing when they are off already.
 */
function takeOffDeslop(folder: string, state: State, name: string): void {
  const { deslop } = ticketNamed(state, name);
  if (deslop?.outcome !== 'dropped' || deslop.again !== null) return;
  const worktree = worktreeOf(folder, name);
  if (workspace.holds(worktree, deslop.after!)) {
    workspace.restore(worktree, workspace.ticketBranchOf(state.feature, name), deslop.before);
  }
}

/**
 * Whether a failure may come from deslop: what it committed is in the branch, and can still be dropped without losing
 * what the Implementer committed after it.
 */
function mayBeDeslops(folder: string, state: State, ticket: Ticket, failure: Failure): boolean {
  const { deslop } = ticket;
  if (deslop?.outcome !== 'kept' || (failure.kind !== 'command' && failure.kind !== 'conflict')) return false;
  const integration = workspace.integrationBranchOf(state.feature);
  return workspace.nothingOnTopOf(worktreeOf(folder, ticket.name), deslop.after!, integration);
}

/** Records that the checks go on without deslop's commits, before they are taken off. */
const dropDeslop = (folder: string, name: string, failure: Failure) =>
  updateState(folder, (now) => {
    const ticket = ticketNamed(now, name);
    // Checks that a pause cut short say nothing of deslop.
    if (!marked(ticket, 'checks') || ticket.job!.cut || ticket.state !== 'running' || ticket.step !== 'checks') return false;
    Object.assign(ticket.deslop!, { outcome: 'dropped', reason: `${failure.reason} with its changes`, again: null });
    // The Reviewer has not read the work without them.
    if (ticket.review) ticket.review.due = true;
    log(now, `${name}: ${ticket.deslop!.reason}, so the checks run without them`);
    return true;
  });

/** Checks the Ticket's work, and once more without deslop's commits when it fails with them. */
async function checkWithAndWithoutDeslop(folder: string, name: string) {
  let state = await readState(folder);
  takeOffDeslop(folder, state, name);
  const result = await checkWorktree(folder, state, ticketNamed(state, name));
  const { failure } = result;
  if (!failure || !mayBeDeslops(folder, state, ticketNamed(state, name), failure)) return result;
  if (!(await dropDeslop(folder, name, failure))) return result;
  say(name, `${failure.reason} with deslop's changes, so the checks run without them`);
  state = await readState(folder);
  takeOffDeslop(folder, state, name);
  return checkWorktree(folder, state, ticketNamed(state, name));
}

const check: Action = async (folder, name) => {
  const state = await readState(folder);
  // What is left of checks that were cut short, which would work in the same worktree.
  const left = ticketNamed(state, name).job?.command;
  if (left) {
    say(name, 'ending what is left of the checks that were cut short');
    endCommands(left);
  }
  // A Blocker or a pause may have stopped it since it was claimed.
  if (ticketNamed(state, name).state !== 'running' || ticketNamed(await readState(folder), name).job?.cut) {
    await updateState(folder, (now) => {
      const ticket = ticketNamed(now, name);
      if (marked(ticket, 'checks')) ticket.job = null;
    });
    return;
  }
  const { failure, base, head } = await checkWithAndWithoutDeslop(folder, name);
  const { repo, takesIn } = ticketNamed(state, name);
  const clonePath = join(folder, repo);
  const diff = failure ? '' : workspace.diffIdBetween(clonePath, workspace.diffStart(clonePath, takesIn, base, head!), head!);
  const outcome = await updateState(folder, (now) => {
    const ticket = ticketNamed(now, name);
    if (!marked(ticket, 'checks')) return null;
    const { cut } = ticket.job!;
    ticket.job = null;
    // They run again after "resume", and this time takes no fix attempt.
    if (cut) return 'its checks were cut short by the pause';
    // A result for a Ticket that has moved since, or for commits that are not there any more, moves nothing on.
    if (ticket.state !== 'running' || ticket.step !== 'checks') return null;
    if (head && workspace.headCommit(worktreeOf(folder, name)) !== head) return null;
    // A deslop that was dropped for a failure runs again if the work fails without it too.
    if (ticket.deslop?.outcome === 'dropped' && ticket.deslop.again === null) ticket.deslop.again = failure !== null;
    if (failure) {
      ticket.failure = failure;
      log(now, `${name}: ${failure.reason}`);
      return failure.reason;
    }
    ticket.checked = { base, commit: head!, diff };
    ticket.step = stepAfterChecks(ticket);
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

/** The file in the report folder that holds all that is kept of the failure. */
function writeFailure(folder: string, ticket: Ticket): string {
  const reports = reportsOf(folder, ticket.name);
  const file = join(reports, `failure-${ticket.attempts + 1}.txt`);
  mkdirSync(reports, { recursive: true });
  writeFileSync(file, `${ticket.failure!.reason}\n\n${ticket.failure!.output}\n`);
  return file;
}

/** What is said of a failure that was sent and is not yet answered by a report. */
const sentBefore = (folder: string, ticket: Ticket) =>
  `You were sent this to fix: ${ticket.sentBack}. See ${join(reportsOf(folder, ticket.name), `failure-${ticket.attempts}.txt`)}`;

/** The Tickets whose Implementer this command sent a failure, and may not have started on it yet. */
const justSent = new Set<string>();

/** The findings that are open, as the Implementer is given them. */
export function writeFindings(folder: string, ticket: Ticket): string {
  const file = join(reportsOf(folder, ticket.name), `to-fix-${ticket.review!.readings}.md`);
  const text = openFindings(ticket).map(({ id, title, text, answer, why }) =>
    [
      `## ${id}: ${title}`,
      text,
      ...(answer ? [`The Implementer's answer: ${answer.how}, ${answer.text}`] : []),
      ...(why ? [`The Reviewer holds it open: ${why}`] : []),
    ].join('\n\n'),
  );
  writeFileSync(file, `${text.join('\n\n')}\n`);
  return file;
}

/** What the Implementer is told to do about findings. */
function answering(ticket: Ticket): string[] {
  const ids = openFindings(ticket).map((finding) => finding.id);
  return [
    'Fix each in your worktree and commit, or dispute it with a reason. Do not make the code worse to please a finding.',
    `Your next report needs a section "## Findings" with a line for each (${ids.join(', ')}): "${ids[0]}: fixed, <how>" or "${ids[0]}: disputed, <why>".`,
  ];
}

/** Sends the Implementer the findings that are to be fixed. It takes a Fix round only once they are sent. */
async function sendFindings(folder: string, state: State, ticket: Ticket, skipped: Set<string>): Promise<void> {
  const { name, review } = ticket;
  const round = review!.rounds + 1;
  const script = join(plugin, 'src/factory.ts');
  const problem = deliver(ticket.sessions.implementer!, () => {
    justSent.add(name);
    return [
      `The factory's script, about your Ticket ${name}: its Reviewer found what must be fixed, Fix round ${round} of ${fixRounds}.`,
      `The findings: ${review!.send}`,
      ...answering(ticket),
      `Then commit and hand over your report again: node "${script}" report-done "<your report file>"`,
    ].join('\n');
  });
  if (problem) skipped.add(name);
  await updateState(folder, (now) => {
    const current = ticketNamed(now, name);
    if (!marked(current, 'send')) return;
    current.job = null;
    if (problem) return;
    takeRound(current);
    current.sessions.implementer!.sentAt = new Date().toISOString();
    if (current.state === 'stopped') current.interrupt = { pid: null };
    log(now, `${name}: its findings are sent to its Implementer, as Fix round ${round}`);
  });
  say(
    name,
    problem
      ? `its findings are not sent, as ${problem}. "next" tries again when it is run again.`
      : `its findings are sent to its Implementer, as Fix round ${round} of ${fixRounds}`,
  );
}

/** What the Reviewer is told when it is to read again. */
function readAgain(folder: string, state: State, ticket: Ticket): string[] {
  const { read, readings } = ticket.review!;
  const worktree = worktreeOf(folder, ticket.name);
  const head = `The factory's script, about your Ticket ${ticket.name}: read again.`;
  // A reading that was cut short has handed nothing over.
  if (!read) return [head, 'Your reading does not count, so read it from the start.', ...reviewerPointers(folder, state, ticket)];
  const settled = state.blockers.filter(
    (blocker) => blocker.settled && blocker.settled.at > read.at && concerns(blocker, ticket.name),
  );
  const open = openFindings(ticket);
  // Those answered since the last reading.
  const answers = open.filter((finding) => !finding.unanswered);
  return [
    head,
    ...(workspace.holds(worktree, read.head)
      ? ['The commits since your last reading:', ...workspace.commitsBetween(worktree, read.head, 'HEAD').map((line) => `  ${line}`)]
      : [`The commit you read last, ${read.head}, is not in the branch any more, as deslop's commits were dropped: git diff ${read.head} HEAD`]),
    ...(answers.length > 0
      ? ["The Implementer's answers:", ...answers.map(({ id, answer }) => `  ${id}: ${answer!.how}, ${answer!.text}`)]
      : []),
    ...(settled.length > 0 ? ['Settled since:', ...settled.flatMap((blocker) => blockerAnswer(folder, blocker))] : []),
    ...(open.length > 0
      ? [
          `Open, after ${readings} reading(s), and to be judged in "## Earlier findings":`,
          ...open.map(({ id, title }) => `  ${id}: ${title}`),
        ]
      : []),
    ...reviewerPointers(folder, state, ticket),
  ];
}

const blockerAnswer = (folder: string, blocker: Blocker) => [
  `Blocker ${blocker.number}: ${blocker.problem}`,
  `The user's answer: ${blocker.settled!.answer}`,
  ...(blocker.settled!.how === 'amendment'
    ? ['The documents were changed. Read these again:', ...blocker.settled!.changed!.map((path) => `  ${join(folder, path)}`)]
    : []),
];

/** Asks the Reviewer, in the session it has, to read again. */
const ask: Action = async (folder, name, skipped) => {
  const release = (change: (current: Ticket) => void) =>
    updateState(folder, (now) => {
      const current = ticketNamed(now, name);
      if (!marked(current, 'review')) return;
      current.job = null;
      change(current);
    });
  if ((await readState(folder)).paused || !(await beginReading(folder, name))) {
    await release(() => {});
    return;
  }
  const state = await readState(folder);
  const ticket = ticketNamed(state, name);
  const problem = deliver(ticket.sessions.reviewer!, () => {
    justSent.add(name);
    return readAgain(folder, state, ticket).join('\n');
  });
  if (problem) skipped.add(name);
  await release((current) => {
    if (problem) current.review!.reading = null;
    else {
      current.sessions.reviewer!.sentAt = new Date().toISOString();
      if (current.state === 'stopped') current.interrupt = { pid: null };
    }
  });
  say(name, problem ? `its Reviewer is not asked to read again, as ${problem}. "next" tries again when it is run again.` : 'its Reviewer reads again');
};

/** Sends the failure to the Implementer in the session it has. It takes an attempt only once it is sent. */
export const send: Action = async (folder, name, skipped) => {
  const state = await readState(folder);
  const ticket = ticketNamed(state, name);
  // A report can be handed over while the Build is paused, and nothing follows from it until "resume".
  if (state.paused) {
    await updateState(folder, (now) => {
      const current = ticketNamed(now, name);
      if (marked(current, 'send')) current.job = null;
    });
    return;
  }
  if (!ticket.failure && ticket.review?.send && ticket.state === 'running') return sendFindings(folder, state, ticket, skipped);
  // Its report may have come since it was claimed, or a Blocker may have stopped it.
  if (!ticket.failure || ticket.state !== 'running') {
    await updateState(folder, (now) => {
      const current = ticketNamed(now, name);
      if (marked(current, 'send')) current.job = null;
    });
    return;
  }
  const attempt = ticket.attempts + 1;
  const problem = deliver(ticket.sessions.implementer!, () => {
    justSent.add(name);
    return messageOf(state, ticket, writeFailure(folder, ticket));
  });
  if (problem) skipped.add(name);
  await updateState(folder, (now) => {
    const current = ticketNamed(now, name);
    if (!marked(current, 'send')) return;
    current.job = null;
    if (problem) return;
    takeAttempt(current);
    current.sessions.implementer!.sentAt = new Date().toISOString();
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

const raisedBy = ({ ticket: raiser, from }: Blocker, ticket: Ticket) => {
  if (raiser !== ticket.name) return `raised by ${raiser}`;
  return from === 'reviewer' ? 'raised by your Reviewer' : from === 'orchestrator' ? 'raised over the findings of your Reviewer' : 'raised by you';
};

/** The Blockers that stopped or held the Ticket, which its Implementer has not been told of. */
const untoldOf = (state: State, ticket: Ticket) => state.blockers.filter((blocker) => ticket.untold.includes(blocker.number));

/** What the Impact check said of the Ticket, if it is the reason it waited. */
const foundBy = ({ affected }: Blocker, ticket: Ticket) =>
  affected
    .filter((each) => each.ticket === ticket.name && each.why === 'impact')
    .map(({ reason }) => `The Impact check found your work affected: ${reason}`);

/** What became of each of them: its answer and the documents it changed, or that it does not touch the Ticket. */
function settledFor(folder: string, state: State, ticket: Ticket, documentsChanged: string): string[] {
  return untoldOf(state, ticket).flatMap((blocker) => [
    '',
    `Blocker ${blocker.number}, ${raisedBy(blocker, ticket)}.`,
    `The problem: ${blocker.problem}`,
    // Of its own failure it has not seen the end.
    ...(blocker.renewsAttempts && blocker.ticket === ticket.name
      ? ['What failed last:', ...blocker.evidence.split(/\r?\n/).slice(-linesSent)]
      : []),
    ...foundBy(blocker, ticket),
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
    ...(openFindings(ticket).length > 0
      ? [`Findings of your Reviewer are open: ${writeFindings(folder, ticket)}`, ...answering(ticket), '']
      : []),
    ...(ticket.sentBack
      ? [`Before you were stopped: ${sentBefore(folder, ticket)}`]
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
  if (state.paused || ticket.state !== 'running' || ticket.untold.length === 0) return release(() => {});
  const problem = deliver(ticket.sessions.implementer!, () => {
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
    const session = current.sessions.implementer!;
    session.sentAt = new Date().toISOString();
    // The answers say what a pause interrupted it in.
    delete session.pause;
    // The message named the findings.
    takeRound(current);
    if (current.state === 'stopped') current.interrupt = { pid: null };
    log(now, `${name}: the answers are sent to its Implementer`);
  });
  say(name, problem ? `the answer is not sent, as ${problem}. "next" tries again when it is run again.` : 'told the answer, and goes on');
};

/** Ends the turn of the agent there, unless it has ended. Says why not when that is not to be done. */
function interruptAt(terminal: string): string {
  const standing = herdr.standingOf(terminal);
  // Esc would answer the question whether to trust the folder with no, which ends the session.
  if (standing?.how === 'blocked' && standing.message === 'trust this folder') {
    return 'it asks whether to trust the folder, which you answer in its tab';
  }
  // So may a session with no status and no turn, at a question that Herdr does not report.
  if (standing?.how === 'none' && standing.turn === 0) return 'it has no status, so it may wait at a question, which you answer in its tab';
  if (standing?.how !== 'ended') herdr.interrupt(terminal);
  return '';
}

/**
 * Cuts short the deslop of a Ticket that has left its Step: its tab is interrupted and closed, and only then is the
 * worktree put back and the deslop forgotten, so that it runs again. Says why not when the tab cannot be closed.
 */
async function cutDeslopShort(folder: string, name: string): Promise<string> {
  const state = await readState(folder);
  const session = ticketNamed(state, name).sessions.deslop!;
  try {
    // A command that was ended may have started the session without recording it.
    const terminal = terminalOf(session);
    if (terminal && !session.closed) {
      // Closing answers nothing, so a tab that asks whether to trust the folder is closed as well.
      interruptAt(terminal);
      if (!closeTabOf(state, { ...session, terminal })) return 'its tab holds a terminal that the script did not start';
    }
  } catch (error) {
    return (error as Error).message;
  }
  await updateState(folder, (now) => {
    const ticket = ticketNamed(now, name);
    if (!deslopCutShort(ticket, isAlive)) return;
    forgetDeslop(worktreeOf(folder, name), workspace.ticketBranchOf(now.feature, name), ticket);
    ticket.sessions.deslop!.closed = true;
    log(now, `${name}: its deslop is cut short, and its worktree is as it was before it`);
  });
  say(name, 'its deslop is cut short, and runs again after the next report');
  return '';
}

/**
 * Interrupts the tab of a Stopped Ticket, ends its checks and cuts its deslop short. What Herdr refuses is told and
 * recorded, and left for a later "next".
 */
export async function halt(folder: string, name: string, skipped = new Set<string>()): Promise<void> {
  const ticket = ticketNamed(await readState(folder), name);
  if (ticket.state !== 'running' && ticket.job?.command) endCommands(ticket.job.command);
  let problem = '';
  if (ticket.interrupt && ticket.state === 'stopped') {
    const { implementer, reviewer } = ticket.sessions;
    // At review its Reviewer is the one at work.
    for (const session of [implementer!, ...(ticket.step === 'review' && reviewer ? [reviewer] : [])]) {
      try {
        // A command that was ended may have started the session without recording it.
        const terminal = terminalOf(session);
        if (terminal) problem ||= interruptAt(terminal);
      } catch (error) {
        problem ||= (error as Error).message;
      }
    }
    if (problem) {
      say(name, `its tab could not be interrupted, and the guard refuses all but reading there. ${problem}\n"next" tries again.`);
    }
  }
  const left = deslopCutShort(ticket, isAlive) ? await cutDeslopShort(folder, name) : '';
  if (left) say(name, `the tab of its deslop could not be closed, and it does not go on before that. ${left}\n"next" tries again.`);
  problem ||= left;
  if (problem) skipped.add(name);
  await updateState(folder, (now) => {
    const current = ticketNamed(now, name);
    if (current.job && !isAlive(current.job.pid) && current.state !== 'running') current.job = null;
    if (!current.interrupt) return;
    current.interrupt = problem ? { pid: null } : null;
    // What became of a deslop that was cut short is logged where it is cut.
    if (left) log(now, `${name}: the tab of its deslop could not be closed: ${left}`);
    else if (current.state === 'stopped') log(now, `${name}: ${problem ? `its tab could not be interrupted: ${problem}` : 'its tab is interrupted'}`);
  });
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

/** Whether the Ticket has a failure that goes to nobody any more, so that "next" raises a Blocker for it. */
export const isStuck = (ticket: Ticket) =>
  ticket.state === 'running' && Boolean(ticket.failure) && !toSend(ticket) && !ticket.merge && !(ticket.job && isAlive(ticket.job.pid));

/**
 * Raises a Blocker in the name of each Ticket whose failure is not sent to its Implementer any more: its fix attempts
 * are used up, or its worktree is not on its branch.
 */
function raiseStuck(state: State): Blocker[] {
  // Nothing follows from a failure while the Build is paused.
  if (state.paused) return [];
  return state.tickets.flatMap((ticket) => {
    const { failure } = ticket;
    if (!isStuck(ticket)) return [];
    const spent = failure!.kind !== 'worktree';
    const problem = spent ? `${failure!.reason}, after ${fixAttempts} fix attempts` : failure!.reason;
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
        evidence: `${failure!.reason}\n${failure!.output}`,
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

/**
 * Closes the tab of a session, which may be gone already. False, with the tab left open, when it holds a terminal that the
 * script did not start.
 */
export function closeTabOf(state: State, { tab: id, terminal }: { tab: string | null; terminal: string }): boolean {
  const started = new Set(startedTerminals(state));
  started.add(terminal);
  const tab = herdr.tabOf({ id, terminal });
  if (tab && !tab.terminals.every((each) => started.has(each.terminal))) return false;
  if (tab) herdr.closeTab(tab.id);
  return true;
}

/**
 * Closes the tabs of a merged Ticket, and before that the tab of a deslop that is over, unless one holds a terminal that
 * the script did not start.
 */
const closeSession: Action = async (folder, name, skipped) => {
  const state = await readState(folder);
  const ticket = ticketNamed(state, name);
  const merged = ticket.state === 'merged';
  const roles = merged ? (Object.keys(ticket.sessions) as AgentRole[]) : deslopTabToClose(ticket) ? (['deslop'] as const) : [];
  const closed: AgentRole[] = [];
  for (const role of roles) {
    const session = ticket.sessions[role]!;
    if (!session.terminal || session.closed) continue;
    const its = role === 'implementer' ? 'its tab' : `its ${role} tab`;
    let ours = false;
    try {
      ours = closeTabOf(state, { tab: session.tab, terminal: session.terminal });
      say(name, `${its} is ${ours ? 'closed' : 'left open, as it holds a terminal that the script did not start'}`);
    } catch (error) {
      ours = false;
      say(name, `${its} could not be closed. ${(error as Error).message}`);
    }
    if (ours) closed.push(role);
    // A Ticket that is not merged goes on, and one whose deslop failed waits for the tab.
    else skipped.add(merged ? name : skipKeys.close(ticket));
  }
  await updateState(folder, (now) => {
    const current = ticketNamed(now, name);
    current.job = null;
    for (const role of closed) {
      current.sessions[role]!.closed = true;
      log(now, `${name}: the tab of ${agentName[role]} is closed`);
    }
  });
};

const actions: Record<Due['kind'], Action> = {
  open: openSession,
  watch,
  putback: putBack,
  checks: check,
  review: ask,
  send,
  resume,
  merge,
  close: closeSession,
  halt,
  'carry-on': (folder, name, skipped) =>
    carryOn(folder, name, () => justSent.add(name), () => skipped.add(name), (text) => say(name, text)),
  pause: async (folder, name, skipped) => {
    skipped.add(skipKeys.pause({ name }));
    for (const line of await interruptPaused(folder, name)) console.log(line);
  },
};

/** What an action could not do when it failed in a way that nobody foresaw. */
const couldNot: Record<Due['kind'], string> = {
  open: 'its session could not be started',
  watch: 'its deslop could not be looked at',
  putback: 'its worktree could not be put back to before deslop',
  checks: 'the checks could not be run',
  review: 'its Reviewer could not be asked',
  send: 'its failure could not be sent',
  resume: 'the answer could not be sent',
  halt: 'its tab could not be interrupted',
  'carry-on': 'it could not be told to go on',
  pause: 'it could not be interrupted',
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
    takeOver(state);
    state.nexts = [...state.nexts.filter(isAlive), process.pid];
  });
  try {
    return await doAllDue(folder);
  } finally {
    await updateState(folder, (state) => {
      state.nexts = state.nexts.filter((pid) => pid !== process.pid && isAlive(pid));
      // What is not due any more is news again when it comes back.
      const frozen = baselineProblems(folder, state).length > 0;
      const still = new Set([...dueNow(folder, state).map(nextKey), ...finalsDue(folder, state, frozen, new Set()).map(finalKey)]);
      state.told = state.told.filter((key) => !key.startsWith('next ') || still.has(key));
    });
  }
}

export const nextKey = ({ kind, ticket }: Due) => `next ${kind} ${ticket.name}`;

/**
 * Whether a Ticket waits for an Impact check. Asked in the same step that claims a merge, so that no Blocker comes
 * between the two.
 */
const waitsForImpact = (state: State) => (ticket: Ticket) => unreadFor(state.blockers, ticket).length > 0;

/** What a "next" that starts now would do, apart from looking at what is at work. */
export function dueNow(folder: string, state: State): Due[] {
  const tickets = structuredClone(state.tickets);
  settle(tickets);
  const frozen = baselineProblems(folder, state).length > 0;
  const found = due(tickets, frozen, new Set(), isAlive, waitsForImpact(state), Boolean(state.paused));
  return found.filter((each) => each.kind !== 'watch');
}

async function doAllDue(folder: string): Promise<number> {
  await sendLost(folder);
  const skipped = new Set<string>();
  const underWay = new Set<Promise<void>>();
  let failed = false;
  const stopListening = endCommandsWhenInterrupted();
  try {
    for (;;) {
      let raised: Blocker[] = [];
      let orchestrator: string | null = null;
      await noteEnded(folder);
      const { found, finals } = await updateState(folder, (state) => {
        raised = raiseStuck(state);
        orchestrator = state.orchestrator;
        settle(state.tickets);
        const frozen = baselineProblems(folder, state).length > 0;
        const found = due(state.tickets, frozen, skipped, isAlive, waitsForImpact(state), Boolean(state.paused));
        found.forEach((each) => claim(state, each));
        const finals = dueFinals(folder, state, frozen, skipped, justSent);
        return { found: found.map(({ kind, ticket }) => ({ kind, name: ticket.name })), finals };
      });
      for (const { number, ticket } of raised) {
        say(ticket, `raised Blocker ${number}. Show it to the user: blocker ${number}`);
        tellOrchestrator(orchestrator, `${ticket}: the script raised Blocker ${number}. Run "next".`);
      }
      for (const run of [...found.map(({ kind, name }) => () => perform(folder, kind, name, skipped)), ...finals]) {
        const action: Promise<void> = run().then((done) => {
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
  for (const { name, job, failure, review } of state.tickets) {
    if (!job || job.pid === process.pid || !isAlive(job.pid)) continue;
    const what = job.kind === 'send' && !failure && review?.send ? 'is sending its findings to its Implementer' : doing[job.kind];
    say(name, `left to another "next" (process ${job.pid}), which ${what}`);
  }
  console.log(ticketReport(folder, state));
  await printImpactChecks(folder, state);
  return failed ? 1 : 0;
}

/**
 * Prints the Impact checks that are due, and notes them as told, so that "news" does not tell of them again. Nothing is
 * asked while nothing merges: the Build is paused, or a document is not approved as it is.
 */
async function printImpactChecks(folder: string, state: State): Promise<void> {
  if (state.paused || baselineProblems(folder, state).length > 0) return;
  const lines = writeImpactChecks(folder, state);
  if (lines.length === 0) return;
  for (const line of lines) console.log(line);
  const keys = impactsDue(state).map(({ key }) => key);
  await updateState(folder, (now) => {
    now.told = [...new Set([...now.told, ...keys])];
  });
}

/** What the command that has a Ticket in hand does with it. */
const doing: Record<Job['kind'], string> = {
  open: 'is starting its session',
  watch: 'is looking at its deslop',
  putback: 'is putting its worktree back',
  checks: 'runs its checks',
  review: 'is asking its Reviewer',
  send: 'is sending its failure to its Implementer',
  resume: 'is telling its Implementer the answer',
  merge: 'is merging it',
  'carry-on': 'is telling its sessions to go on',
  close: 'is closing its tab',
  restart: 'is starting it over',
};

const indented = (text: string, by: string) => text.split(/\r?\n/).map((line) => `${by}${line}`).join('\n');

/** Who or what a Ticket waits for. */
function waitsFor(state: State, ticket: Ticket, frozen: boolean): string | null {
  const approvals = 'the documents to be approved as they are';
  if (ticket.state === 'merged') return null;
  if (state.paused && (ticket.state === 'running' || ticket.state === 'ready')) return 'resume, as the Build is paused';
  if (ticket.state === 'paused' || ticket.state === 'stopped' || ticket.state === 'held') {
    const open = state.blockers.filter((blocker) => unsettled(blocker) && concerns(blocker, ticket.name));
    return `an answer to Blocker ${open.map((blocker) => blocker.number).join(' and ')}`;
  }
  if (ticket.state === 'waiting') {
    const merged = new Set(state.tickets.filter((each) => each.state === 'merged').map((each) => each.name));
    return `${ticket.dependencies.filter((name) => !merged.has(name)).join(', ')} to be merged`;
  }
  if (ticket.state === 'ready') {
    if (ticket.deslop?.unhanded) return '"next", to close the tab of its deslop and put its worktree back';
    if (frozen) return approvals;
    const goesOn = ticket.untold.length > 0 && ticket.sessions.implementer?.terminal;
    const start = goesOn ? '"next", to tell it the answer' : '"next", to start it';
    return placesTaken(state.tickets) < atOnce ? start : 'a free place';
  }
  const busy = ticket.job && isAlive(ticket.job.pid) ? ticket.job.kind : null;
  const attempt = `fix attempt ${ticket.attempts + 1} of ${fixAttempts}`;
  if (ticket.sessions[roleAt(ticket.step)]?.reopen) return busy ? 'its session to be opened again' : '"next", to open its session again';
  if (ticket.untold.length > 0) return busy ? 'the answer to be sent to its Implementer' : '"next", to tell it the answer';
  if (toSend(ticket)) {
    return busy ? 'its failure to be sent to its Implementer' : `"next", to send its failure as ${attempt}: ${ticket.failure!.reason}`;
  }
  if (ticket.failure) return `"next", to raise a Blocker, as ${ticket.failure.reason}`;
  if (ticket.step === 'build') {
    if (ticket.review?.send) return busy ? 'the findings to be sent to its Implementer' : '"next", to send the findings to its Implementer';
    if (openFindings(ticket).some((finding) => finding.unanswered)) return "the Implementer's report, with an answer to each finding";
    return ticket.sentBack ? `the Implementer's report, as it was sent back: ${ticket.sentBack}` : "the Implementer's report";
  }
  if (ticket.step === 'deslop') return deslopWaitsFor(ticket, busy);
  if (ticket.step === 'checks') return busy ? 'the checks, which are running' : '"next", to run the checks';
  if (ticket.step === 'review') {
    if (ticket.review?.judge) return 'your judgement, as findings are left after the last Fix round: accept-review or escalate-review';
    if (ticket.review?.reading) return 'the end of its review';
    if (frozen) return approvals;
    if (!ticket.sessions.reviewer?.terminal) return busy ? 'its Reviewer to be started' : '"next", to start its Reviewer';
    return busy ? 'its Reviewer to be asked' : '"next", to ask its Reviewer to read again';
  }
  if (frozen) return approvals;
  const reading = impactWaitOf(state.blockers, ticket);
  if (reading) return reading;
  const before = mergingIn(state.tickets, ticket.repo, isAlive);
  return before && before !== ticket ? `its turn to merge in ${ticket.repo}, after ${before.name}` : 'the merge';
}

function deslopWaitsFor(ticket: Ticket, busy: Job['kind'] | null): string {
  const { deslop, sessions } = ticket;
  if (!deslop) return busy ? 'its deslop to be started' : '"next", to start its deslop';
  if (deslop.outcome === null) return 'the end of its deslop';
  return sessions.deslop?.closed ? '"next", to put its worktree back' : 'its deslop tab to be closed';
}

/** What became of the deslop of a Ticket, as far as that is settled. */
function deslopLines({ deslop }: Ticket): string[] {
  if (deslop?.outcome === 'kept') return ['deslop: kept', ...deslop.commits.map((commit) => `  ${commit}`)];
  if (deslop?.outcome === 'unchanged') return ['deslop: changed nothing'];
  if (deslop?.outcome !== 'dropped') return [];
  const again = deslop.again ? ". The checks fail without it too, and it runs again after the next report" : '';
  return [`deslop: dropped, as ${deslop.reason}${again}`];
}

/** The notes of the Reviewer, what was left for the Orchestrator to judge, and what it accepted. */
function reviewLines(ticket: Ticket): string[] {
  const { review } = ticket;
  if (!review) return [];
  const left = openFindings(ticket).flatMap(({ id, title, text, answer, why }) => [
    `  ${id}: ${title}`,
    indented(text, '    '),
    ...(answer ? [indented(`the Implementer: ${answer.how}, ${answer.text}`, '    ')] : []),
    ...(why ? [indented(`the Reviewer: open, ${why}`, '    ')] : []),
  ]);
  return [
    ...(review.judge ? ['findings left to judge:', ...left] : []),
    ...(review.accepted ? [`review accepted by the Orchestrator: ${review.accepted}`] : []),
    ...review.notes.map(({ title, text }) => `review note: ${title}: ${text.replace(/\s*\n\s*/g, ' ')}`),
  ];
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
  if (state.paused) {
    report.push(`The Build is paused, since ${state.paused.at}. Nothing starts, is checked, sent or merged until "resume".`);
  }
  report.push(...openBlockers(state), `Places taken: ${placesTaken(state.tickets)} of ${atOnce}`, 'Tickets:');
  for (const ticket of state.tickets) {
    report.push(`  ${ticket.name}: ${ticket.state}${ticket.step ? `, step ${ticket.step}` : ''}`);
    for (const role of Object.keys(ticket.sessions) as AgentRole[]) {
      const { terminal, closed } = ticket.sessions[role]!;
      if (terminal && !closed) report.push(`    tab: "${tabName(ticket.name, role)}" (terminal ${terminal})`);
    }
    if (ticket.state === 'running' && ticket.attempts > 0) {
      report.push(`    fix attempts: ${ticket.attempts} of ${fixAttempts}`);
    }
    const waiting = waitsFor(state, ticket, problems.length > 0);
    if (waiting) report.push(`    waits for: ${waiting}`);
    if (ticket.failure) report.push(indented(ticket.failure.output, '      '));
    for (const role of Object.keys(ticket.sessions) as AgentRole[]) {
      try {
        const need = needOf(ticket, role, justSent.has(ticket.name));
        if (need) report.push(`    session: ${need.text}`);
      } catch (error) {
        report.push(`    session: Herdr could not be asked how it is. ${(error as Error).message}`);
      }
    }
    report.push(...deslopLines(ticket).map((line) => `    ${line}`));
    report.push(...reviewLines(ticket).map((line) => indented(line, '    ')));
    if (ticket.report) report.push(`    choices made alone:\n${indented(ticket.report.choices, '      ')}`);
  }
  report.push(...finalLines(folder, state, justSent), ...landingLines(folder, state));
  return report.join('\n');
}

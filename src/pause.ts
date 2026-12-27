/**
 * Pausing the whole Build and going on with it: "pause", "resume", the interrupting of the sessions, and telling those
 * that were interrupted at work to go on. A pause is not a state of a Ticket: each keeps its state and Step.
 */
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { deliver, isStarting, isTakingUp, waitsFor } from './attention.ts';
import { endCommands } from './checks.ts';
import * as herdr from './herdr.ts';
import { plugin } from './places.ts';
import { terminalOf } from './reopen.ts';
import { Refusal } from './refusal.ts';
import {
  findFeatureFolder,
  isAlive,
  log,
  readState,
  updateState,
  type AgentRole,
  type Job,
  type Running,
  type Session,
  type State,
  type Ticket,
} from './state.ts';

const rolesOf = (ticket: Ticket) => Object.keys(ticket.sessions) as AgentRole[];

const ticketNamed = (state: State, name: string) => state.tickets.find((ticket) => ticket.name === name)!;

const agentName: Record<AgentRole, string> = { implementer: 'its Implementer', deslop: 'its deslop', reviewer: 'its Reviewer' };

/** A session that was just started takes a moment to show what it does, and is interrupted once it is there. */
export async function arrive(session: Session): Promise<void> {
  for (let tries = 0; tries < 20; tries++) {
    try {
      const seen = herdr.standingOf(session.terminal!);
      if (!seen || !isStarting(session, seen)) return;
    } catch {
      return;
    }
    await delay(250);
  }
}

/** What becomes of a session that the pause is to interrupt, and why it waits if it does. */
function interrupt(job: Job | null, session: Session): { how: 'interrupted' | 'not at work' | 'later'; why?: string } {
  const opening = job?.kind === 'open' && isAlive(job.pid);
  const terminal = session.terminal ?? (opening ? null : terminalOf(session));
  if (!terminal) return { how: opening ? 'later' : 'not at work' };
  const seen = herdr.standingOf(terminal);
  // Esc would answer a prompt, which is the user's to do.
  if (seen?.how === 'blocked') return { how: 'later', why: 'it is at a prompt, which you answer in its tab' };
  if (!seen || isStarting(session, seen) || (seen.how === 'none' && seen.turn === 0) || isTakingUp(session, seen)) {
    return { how: 'later', why: 'it has not started on anything yet, or waits at a question in its tab' };
  }
  if (seen.how !== 'working' && seen.how !== 'none') return { how: 'not at work' };
  herdr.interrupt(terminal);
  return { how: 'interrupted' };
}

/**
 * Interrupts the sessions of a Ticket that this command has claimed to interrupt. Returns a line for each that is left
 * for a later "next".
 */
export async function interruptPaused(folder: string, name: string): Promise<string[]> {
  const ticket = ticketNamed(await readState(folder), name);
  const left: string[] = [];
  for (const role of rolesOf(ticket)) {
    const session = ticket.sessions[role]!;
    if (typeof session.pause !== 'object' || session.pause.pid !== process.pid) continue;
    let outcome: ReturnType<typeof interrupt>;
    try {
      outcome = interrupt(ticket.job, session);
    } catch (error) {
      outcome = { how: 'later', why: (error as Error).message };
    }
    if (outcome.why) left.push(`${name}: ${agentName[role]} is not interrupted yet, as ${outcome.why}. "next" does it.`);
    await updateState(folder, (now) => {
      const current = ticketNamed(now, name);
      const held = current.sessions[role];
      if (held?.id !== session.id) return;
      if (outcome.how === 'interrupted') {
        // A reading ends with it and is asked for again, so there is nothing else for a Reviewer to go on with.
        if (role === 'reviewer') {
          if (current.review) current.review.reading = null;
          delete held.pause;
        } else held.pause = 'interrupted';
        log(now, `${name}: ${agentName[role]} is interrupted by the pause`);
      } else if (typeof held.pause === 'object' && held.pause.pid === process.pid) {
        if (outcome.how === 'later') held.pause = { pid: null };
        else delete held.pause;
      }
    });
  }
  return left;
}

/**
 * The same for the final Reviewer of a repo. The reading of one that was at work ends with it, and is asked for again
 * after "resume".
 */
export async function interruptFinal(folder: string, repo: string): Promise<string[]> {
  const entry = (await readState(folder)).finals.find((each) => each.repo === repo)!;
  const { session, job } = entry;
  if (!session || typeof session.pause !== 'object' || session.pause.pid !== process.pid) return [];
  let outcome: ReturnType<typeof interrupt>;
  try {
    outcome = interrupt(job, session);
  } catch (error) {
    outcome = { how: 'later', why: (error as Error).message };
  }
  await updateState(folder, (now) => {
    const current = now.finals.find((each) => each.repo === repo)!;
    const held = current.session;
    // Its report may have come meanwhile.
    if (held?.id !== session.id || current.read || typeof held.pause !== 'object' || held.pause.pid !== process.pid) return;
    if (outcome.how === 'later') held.pause = { pid: null };
    else delete held.pause;
    if (outcome.how === 'interrupted') {
      current.reading = null;
      log(now, `${repo}: its final Reviewer is interrupted by the pause`);
    }
  });
  return outcome.why ? [`${repo}: its final Reviewer is not interrupted yet, as ${outcome.why}. "next" does it.`] : [];
}

export async function pause(given: string[]): Promise<number> {
  if (given.length > 0) throw new Refusal('"pause" takes no arguments. It pauses the whole Build.');
  const folder = findFeatureFolder(process.cwd());
  const { names, repos, commands } = await updateState(folder, (state) => {
    if (!state.build) throw new Refusal('The Build has not started, so there is nothing to pause.');
    if (state.paused) throw new Refusal(`The Build is paused already, since ${state.paused.at}. Go on with "resume".`);
    state.paused = { at: new Date().toISOString() };
    const commands: Running[] = [];
    const names: string[] = [];
    if (state.catchingUp) {
      state.catchingUp.cut = true;
      if (state.catchingUp.command) commands.push(state.catchingUp.command);
    }
    for (const ticket of state.tickets) {
      const { job } = ticket;
      if (job?.kind === 'checks') {
        job.cut = true;
        if (job.command) commands.push(job.command);
      }
      // A Stopped one is halted already, or is about to be.
      if (ticket.state === 'merged' || ticket.interrupt) continue;
      for (const role of rolesOf(ticket)) {
        const session = ticket.sessions[role]!;
        // One that is being started is marked by the command that starts it.
        if (session.closed || (!session.terminal && job?.kind === 'open' && isAlive(job.pid))) continue;
        session.pause = { pid: process.pid };
        if (!names.includes(ticket.name)) names.push(ticket.name);
      }
    }
    const repos: string[] = [];
    for (const { repo, session, job, read } of state.finals) {
      // One that is being started is marked by the command that starts it.
      if (!session || session.closed || read || (!session.terminal && job?.kind === 'open' && isAlive(job.pid))) continue;
      session.pause = { pid: process.pid };
      repos.push(repo);
    }
    log(state, 'pause');
    return { names, repos, commands };
  });
  if (commands.length > 0) endCommands(...commands);
  for (const name of names) for (const line of await interruptPaused(folder, name)) console.log(line);
  for (const repo of repos) for (const line of await interruptFinal(folder, repo)) console.log(line);
  console.log('The Build is paused. Nothing starts, is checked, sent or merged until "resume".');
  return 0;
}

export async function resume(given: string[]): Promise<number> {
  if (given.length > 0) throw new Refusal('"resume" takes no arguments. It goes on with the whole Build.');
  const folder = findFeatureFolder(process.cwd());
  await updateState(folder, (state) => {
    if (!state.paused) throw new Refusal('The Build is not paused. Go on with "next".');
    const paused = Date.parse(state.paused.at);
    state.paused = null;
    for (const ticket of state.tickets) {
      const { deslop } = ticket;
      // The time of the pause does not count for it.
      if (deslop && deslop.outcome === null) {
        const startedAt = Date.parse(deslop.startedAt);
        deslop.startedAt = new Date(startedAt + Date.now() - Math.max(paused, startedAt)).toISOString();
      }
      for (const role of rolesOf(ticket)) {
        const session = ticket.sessions[role]!;
        // One that was not interrupted, or whose Ticket waits for it no longer, has nothing to go on with.
        if (session.pause !== 'interrupted' || !waitsFor(ticket, role)) delete session.pause;
      }
    }
    for (const { session } of state.finals) delete session?.pause;
    log(state, 'resume');
  });
  console.log('The Build goes on. Run "next": it tells the sessions that were interrupted to go on.');
  return 0;
}

function goOnMessage(name: string, role: AgentRole): string {
  const script = `node "${join(plugin, 'src/factory.ts')}"`;
  const handOver = role === 'deslop' ? `${script} deslop-done` : `${script} report-done "<your report file>"`;
  return [
    `The factory's script, about your Ticket ${name}: the Build was paused, which interrupted you, and goes on now. Go on where you were. Your files are as you left them.`,
    `When you are done and everything is committed, run in the worktree: ${handOver}`,
  ].join('\n');
}

/**
 * Tells each session of the Ticket that the pause interrupted at work to go on. `sent` is told when one was, and
 * `skipped` when one could not be.
 */
export async function carryOn(folder: string, name: string, sent: () => void, skipped: () => void, say: (text: string) => void) {
  const state = await readState(folder);
  const ticket = ticketNamed(state, name);
  const told: AgentRole[] = [];
  const dropped: AgentRole[] = [];
  for (const role of rolesOf(ticket)) {
    const session = ticket.sessions[role]!;
    if (session.pause !== 'interrupted' || state.paused) continue;
    if (!waitsFor(ticket, role)) {
      dropped.push(role);
      continue;
    }
    const problem = deliver(session, () => goOnMessage(name, role));
    if (problem) {
      skipped();
      say(`${agentName[role]} is not told to go on, as ${problem}. "next" tries again when it is run again.`);
      continue;
    }
    sent();
    told.push(role);
    say(`${agentName[role]} is told to go on`);
  }
  await updateState(folder, (now) => {
    const current = ticketNamed(now, name);
    if (current.job?.kind === 'carry-on' && current.job.pid === process.pid) current.job = null;
    for (const role of [...told, ...dropped]) {
      const held = current.sessions[role];
      if (held?.pause !== 'interrupted') continue;
      delete held.pause;
      if (told.includes(role)) {
        held.sentAt = new Date().toISOString();
        log(now, `${name}: ${agentName[role]} is told to go on after the pause`);
      }
    }
  });
}

/**
 * Carrying on after an interruption: who the Orchestrator is, and the sessions that ended while their Ticket still waits
 * for them.
 */
import { randomUUID } from 'node:crypto';
import * as herdr from './herdr.ts';
import { toSend } from './lifecycle.ts';
import { isAlive, log, readState, updateState, type AgentRole, type Session, type State, type Ticket } from './state.ts';

/**
 * Whoever runs "build" or "next" from a terminal is the Orchestrator from then on. A new one has heard nothing, so that
 * "news" tells it all that holds.
 */
export function takeOver(state: State): void {
  const terminal = process.env.HC_TERMINAL_ID;
  if (!terminal || terminal === state.orchestrator) return;
  state.orchestrator = terminal;
  state.told = [];
}

/** The terminal of a session, also one that a command started and was ended before it recorded it. */
export const terminalOf = (session: Session) =>
  session.terminal ?? herdr.terminalLabelled('factory.session', session.id, session.earlier);

/**
 * How a session that has ended is opened again, or null when it is left to the user. It is resumed, unless it was
 * resumed already and ended before its first turn was over, as it cannot be resumed then: a new one takes its place,
 * once until a hand-over.
 */
export function planFor({ resumed, anew, turned }: Session): 'resume' | 'anew' | null {
  if (turned || (!resumed && !anew)) return 'resume';
  return resumed && !anew ? 'anew' : null;
}

/** A hand-over shows that the session works, so that the count of its openings starts anew. */
export function handedOver(ticket: Ticket, role: AgentRole): void {
  const session = ticket.sessions[role];
  if (!session) return;
  delete session.resumed;
  delete session.anew;
  delete session.turned;
}

/**
 * Whether the Ticket has a session of this role that it waits for, or has something for. Not one of a Paused, Stopped or
 * Held Ticket, which is opened when the Ticket goes on. A deslop is not opened again: it is dropped and done again.
 */
function isWanted(ticket: Ticket, role: AgentRole): boolean {
  const { state, step, failure, review, untold } = ticket;
  if (role === 'deslop') return false;
  if (role === 'reviewer') return state === 'running' && step === 'review' && !review?.judge;
  if (state === 'ready') return untold.length > 0;
  if (state !== 'running') return false;
  // A failure that is not sent any more becomes a Blocker.
  if (failure) return toSend(ticket);
  const paused = ticket.sessions.implementer!.pause === 'interrupted';
  return step === 'build' || untold.length > 0 || Boolean(review?.send) || paused;
}

/**
 * Marks each session that is wanted and has ended, so that "next" opens it again. One that Herdr cannot be asked about is
 * left for "status" to tell of.
 */
export async function noteEnded(folder: string): Promise<void> {
  const state = await readState(folder);
  for (const ticket of state.tickets) {
    if ((ticket.job && isAlive(ticket.job.pid)) || ticket.interrupt) continue;
    for (const role of Object.keys(ticket.sessions) as AgentRole[]) {
      const session = ticket.sessions[role]!;
      const { terminal } = session;
      if (!terminal || session.closed || !isWanted(ticket, role)) continue;
      let seen: herdr.Standing | undefined;
      try {
        seen = herdr.standingOf(terminal);
      } catch {
        continue;
      }
      if (!seen) continue;
      // Herdr may not know the turns of one that has ended, so they are noted while it can say them.
      const turned = seen.turn > 0 && !session.turned && Boolean(session.resumed || session.anew);
      if (seen.how !== 'ended' && !turned) continue;
      await updateState(folder, (now) => {
        const current = now.tickets.find((each) => each.name === ticket.name)!;
        const held = current.sessions[role];
        if (now.paused || held?.terminal !== terminal) return;
        if (turned) held.turned = true;
        const how = seen.how === 'ended' ? planFor(held) : null;
        if (!how || !isWanted(current, role)) return;
        Object.assign(held, { terminal: null, earlier: [...(held.earlier ?? []), terminal], reopen: { how } });
        if (how === 'anew') held.id = randomUUID();
        delete held.turned;
        log(now, `${ticket.name}: the session of its ${role} has ended, and is ${how === 'anew' ? 'started anew' : 'resumed'}`);
      });
    }
  }
}

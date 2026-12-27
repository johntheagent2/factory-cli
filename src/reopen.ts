/**
 * Carrying on after an interruption: who the Orchestrator is, and the sessions that ended while their Ticket still waits
 * for them.
 */
import { randomUUID } from 'node:crypto';
import * as herdr from './herdr.ts';
import { toSend } from './lifecycle.ts';
import { finalNameOf, finalRepoOf, reportsOf } from './places.ts';
import { isAlive, log, readState, updateState, type AgentRole, type Reopen, type Session, type State, type Ticket } from './state.ts';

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
export function handedOver(session: Session | null | undefined): void {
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

/** A session of a Ticket or of a final review, with who has it, and whether that waits for it. */
interface Held {
  /** The Ticket, or the name of the final review. */
  name: string;
  role: AgentRole;
  session: Session;
  wanted: boolean;
}

/**
 * The sessions that may have to be opened again: those of Tickets and of final Reviewers that no command has in hand. A
 * final Reviewer is wanted until its report is taken.
 */
function heldSessions({ tickets, finals }: State): Held[] {
  const busy = (job: Ticket['job']) => Boolean(job && isAlive(job.pid));
  const ofTickets = tickets
    .filter((ticket) => !busy(ticket.job) && !ticket.interrupt)
    .flatMap((ticket) =>
      (Object.keys(ticket.sessions) as AgentRole[]).map((role) => ({
        name: ticket.name,
        role,
        session: ticket.sessions[role]!,
        wanted: isWanted(ticket, role),
      })),
    );
  const ofFinals = finals.flatMap(({ repo, job, session, read }) =>
    session && !busy(job) ? [{ name: finalNameOf(repo), role: 'reviewer' as const, session, wanted: !read }] : [],
  );
  return [...ofTickets, ...ofFinals];
}

const sameAs = (one: Held) => (other: Held) => other.name === one.name && other.role === one.role;

/**
 * Marks each session that is wanted and has ended, so that "next" opens it again. One that Herdr cannot be asked about is
 * left for "status" to tell of.
 */
export async function noteEnded(folder: string): Promise<void> {
  for (const found of heldSessions(await readState(folder))) {
    const { session, wanted } = found;
    const { terminal } = session;
    if (!wanted || !terminal || session.closed) continue;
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
      const current = heldSessions(now).find(sameAs(found));
      const held = current?.session;
      if (now.paused || held?.terminal !== terminal) return;
      if (turned) held.turned = true;
      const how = seen.how === 'ended' ? planFor(held) : null;
      if (!how || !current!.wanted) return;
      Object.assign(held, { terminal: null, earlier: [...(held.earlier ?? []), terminal], reopen: { how } });
      if (how === 'anew') held.id = randomUUID();
      delete held.turned;
      log(now, `${found.name}: the session of its ${found.role} has ended, and is ${how === 'anew' ? 'started anew' : 'resumed'}`);
    });
  }
}

/**
 * Starts the count anew for each session that has ended and is waited for, so that the next "next" opens also one that was
 * left to the user. Says which.
 */
export async function countAnew(folder: string): Promise<string[]> {
  const said: string[] = [];
  for (const found of heldSessions(await readState(folder))) {
    const { terminal, closed, resumed, anew } = found.session;
    if (!found.wanted || !terminal || closed || !(resumed || anew)) continue;
    try {
      if (herdr.standingOf(terminal)?.how !== 'ended') continue;
    } catch {
      continue;
    }
    await updateState(folder, (now) => {
      const held = heldSessions(now).find(sameAs(found))?.session;
      if (held?.terminal !== terminal) return;
      handedOver(held);
      const repo = finalRepoOf(now, found.name);
      const name = repo ?? found.name;
      const agent = `${repo ? 'final ' : ''}${found.role === 'reviewer' ? 'Reviewer' : 'Implementer'}`;
      log(now, `${name}: the session of its ${agent} is tried again`);
      said.push(`${name}: the session of its ${agent} is tried again.`);
    });
  }
  return said;
}

/** Records that a session that was to be opened again is there, and returns what its message told. */
export function opened(session: Session): Reopen['owes'] {
  if (!session.reopen) return undefined;
  const { how, owes } = session.reopen;
  if (how === 'anew') Object.assign(session, { anew: true, resumed: false });
  else session.resumed = true;
  delete session.reopen;
  delete session.pause;
  delete session.sentAt;
  delete session.resent;
  return owes;
}

/** What a session that takes the place of one that ended is told beside its first message. */
export const anotherHadBegun = (folder: string, name: string) =>
  `Another session had begun this work and ended. The work is in the worktree, and your report folder ${reportsOf(folder, name)} may hold notes.`;

/** The terminals of every session that the script started, those that ended among them. */
export const startedTerminals = ({ tickets, finals }: State) =>
  [...tickets.flatMap((ticket) => Object.values(ticket.sessions)), ...finals.flatMap(({ session }) => session ?? [])].flatMap(
    ({ terminal, earlier = [] }) => [terminal, ...earlier],
  );

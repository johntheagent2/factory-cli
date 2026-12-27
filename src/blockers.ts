import type { AffectedTicket, Blocker, State, Ticket, TicketState } from './state.ts';

/**
 * Contracts and Spec items share one namespace, in which case and space do not count, nor the zeros before the number of
 * a story.
 */
export const nameKey = (name: string) =>
  name.trim().toLowerCase().replace(/\s+/g, ' ').replace(/^story 0*(?=\d+$)/, 'story ');

/** A Blocker that is not settled keeps its Tickets waiting. */
export const unsettled = (blocker: Blocker) => !blocker.settled;

export const isAffected = (affected: AffectedTicket[], ticket: string) => affected.some((other) => other.ticket === ticket);

/** Whether the Blocker keeps this Ticket waiting: it raised it, or is affected by it. */
export const concerns = (blocker: Blocker, ticket: string) => blocker.ticket === ticket || isAffected(blocker.affected, ticket);

/**
 * The Affected Tickets: those that declare a name in question, those `amended` in their own file, those the Impact check
 * `found`, and all that depends on them or on the raiser.
 */
export function affectedTickets(
  tickets: Pick<Ticket, 'name' | 'dependencies' | 'provides' | 'uses'>[],
  raiser: string,
  inQuestion: string[],
  amended: string[] = [],
  found: string[] = [],
): AffectedTicket[] {
  const named = new Set(inQuestion.map(nameKey));
  const declared = new Set(
    tickets.filter((ticket) => [...ticket.provides, ...ticket.uses].some((name) => named.has(nameKey(name)))).map((ticket) => ticket.name),
  );
  const reached = new Set([raiser, ...declared, ...amended, ...found]);
  for (let before = 0; before !== reached.size; ) {
    before = reached.size;
    for (const ticket of tickets) {
      if (ticket.dependencies.some((dependency) => reached.has(dependency))) reached.add(ticket.name);
    }
  }
  return tickets
    .filter(({ name }) => name !== raiser && reached.has(name))
    .map(({ name }): AffectedTicket => {
      const why = declared.has(name) ? 'declared' : amended.includes(name) ? 'amended' : found.includes(name) ? 'impact' : 'dependent';
      return { ticket: name, why };
    });
}

/**
 * Puts among the Blocker's Affected Tickets those that its names and what the Impact check found now reach, as when the
 * check finds one, or an Amendment changes the Tickets. None is taken out, so that what the check found is not lost.
 */
export function reachFurther(tickets: Ticket[], blocker: Blocker): void {
  const found = blocker.affected.filter(({ why }) => why === 'impact').map(({ ticket }) => ticket);
  const now = affectedTickets(tickets, blocker.ticket, blocker.inQuestion, [], found);
  blocker.affected.push(...now.filter(({ ticket }) => !isAffected(blocker.affected, ticket)));
  // What it affects without a draft is not let go of with the draft.
  if (blocker.draft) blocker.draft.added = blocker.draft.added.filter((name) => !isAffected(now, name));
}

/** The state of a Paused, Stopped, Held or new Ticket while only these Blockers are not settled. */
export function stateAfterSettling(
  ticket: Pick<Ticket, 'name' | 'dependencies'>,
  tickets: Pick<Ticket, 'name' | 'state'>[],
  open: Blocker[],
  begun: boolean,
): TicketState {
  if (open.some((blocker) => blocker.ticket === ticket.name)) return 'paused';
  if (open.some((blocker) => isAffected(blocker.affected, ticket.name))) return begun ? 'stopped' : 'held';
  const merged = (name: string) => tickets.some((other) => other.name === name && other.state === 'merged');
  return ticket.dependencies.every(merged) ? 'ready' : 'waiting';
}

const halted: TicketState[] = ['paused', 'stopped', 'held'];

/**
 * Gives every Ticket the state that the open Blockers leave it in. A merged one and one whose merge has begun are left
 * as they are. A Ticket that had begun keeps its worktree and session. Each that waits is told the answers when it goes
 * on or starts, as it reads the documents that raised the question, which an answer does not change.
 */
export function applyBlockers({ tickets, blockers }: Pick<State, 'tickets' | 'blockers'>): void {
  const open = blockers.filter(unsettled);
  for (const ticket of tickets) {
    if (ticket.state === 'merged' || ticket.merge) continue;
    const over = open.filter((blocker) => concerns(blocker, ticket.name));
    if (over.length === 0 && !halted.includes(ticket.state)) continue;
    const begun = Boolean(ticket.sessions.implementer);
    const was = ticket.state;
    ticket.state = stateAfterSettling(ticket, tickets, open, begun);
    // A reading that is under way does not count, and what was left to judge is for the next reading.
    if (ticket.review && ticket.state !== 'running') ticket.review.reading = null;
    if (ticket.review && ticket.state !== 'paused' && ticket.state !== 'stopped') ticket.review.judge = false;
    if (halted.includes(ticket.state)) ticket.untold = [...new Set([...ticket.untold, ...over.map((blocker) => blocker.number)])];
    if (!begun) continue;
    if (ticket.state === 'paused' || ticket.state === 'stopped') {
      ticket.step ??= 'build';
      if (ticket.state === 'stopped' && was === 'running') ticket.interrupt = { pid: null };
    } else {
      // It goes on at build, and what was reported and checked before the answer no longer counts.
      Object.assign(ticket, { step: null, report: null, checked: null, failure: null, interrupt: null });
      // Deslop is done again, as the Implementer changes its work. One that is unfinished is cut short first.
      if (!ticket.deslop?.unhanded) ticket.deslop = null;
    }
  }
}

/** Records a Blocker of a Ticket, and gives every Ticket the state it is now in. */
export function raiseBlocker(
  state: State,
  raised: Omit<Blocker, 'number' | 'affected' | 'raisedAt' | 'settled'>,
): Blocker {
  const blocker: Blocker = {
    ...raised,
    number: state.blockers.length + 1,
    affected: affectedTickets(state.tickets, raised.ticket, raised.inQuestion),
    raisedAt: new Date().toISOString(),
    settled: null,
  };
  state.blockers.push(blocker);
  applyBlockers(state);
  return blocker;
}

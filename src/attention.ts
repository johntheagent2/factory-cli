/** How a session stands, for "status", "next" and "news" alike, and what may be typed into it. */
import * as herdr from './herdr.ts';
import { planFor } from './reopen.ts';
import { toSend } from './lifecycle.ts';
import type { AgentRole, FinalReview, Session, Ticket } from './state.ts';

/** How long a session may be quiet, or without a status after its start, before that means something. */
const quietMs = 60_000;

const at = (time: string | undefined) => (time ? Date.parse(time) : 0);

/**
 * A session with no turn yet and no status, or idle, for a short while is only starting. Later, the first waits at a
 * question that Herdr does not report, such as whether to trust the report folder, and the second never got its first
 * message.
 */
export const isStarting = (session: Session, { how, turn }: herdr.Standing) =>
  turn === 0 && (how === 'none' || how === 'idle') && Date.now() - at(session.startedAt) <= quietMs;

export const isAtQuestion = (session: Session, seen: herdr.Standing) =>
  seen.how === 'none' && seen.turn === 0 && !isStarting(session, seen);

/** Whether the session has not yet taken up what was typed into it, which leaves it as it was for a moment. */
export const isTakingUp = ({ sentAt }: Session, { how, since }: herdr.Standing) =>
  (how === 'done' || how === 'idle') && since !== undefined && sentAt !== undefined && since <= at(sentAt) && Date.now() - at(sentAt) < quietMs;

export interface Need {
  kind: 'trust' | 'prompt' | 'question' | 'failed' | 'ended' | 'finished' | 'idle' | 'lost';
  /** Said after "its session", or after the name of its tab. */
  text: string;
  /** For "idle": it has been so for more than a minute. */
  long: boolean;
}

/** What each role hands over with, which a session that stopped short of it is without. */
const handOver: Record<AgentRole, string> = { implementer: 'a report', deslop: '"deslop-done"', reviewer: '"report-review"' };

/** Whether the Ticket waits for the session of this role, as far as its Step says. */
export function waitsFor({ state, step, deslop, review }: Ticket, role: AgentRole): boolean {
  if (state !== 'running') return false;
  if (role === 'implementer') return step === 'build';
  if (role === 'deslop') return step === 'deslop' && deslop?.outcome === null;
  return step === 'review' && !review?.judge;
}

/** Whether the script has still to type something into the session, so that a quiet one is as it is to be. */
function isOwed(ticket: Ticket, role: AgentRole): boolean {
  if (ticket.sessions[role]!.pause === 'interrupted') return true;
  if (role === 'implementer') return toSend(ticket) || ticket.untold.length > 0 || Boolean(ticket.review?.send);
  // One that has not been asked has finished its last turn.
  return role === 'reviewer' && !ticket.review?.reading;
}

/**
 * What may need somebody about the session of a role whose Ticket waits for it, or null. `sent` says that this command
 * has just typed into it. Throws when Herdr cannot be asked.
 */
export function needOf(ticket: Ticket, role: AgentRole, sent = false): Need | null {
  const session = ticket.sessions[role];
  if (!session?.terminal || session.closed || !waitsFor(ticket, role)) return null;
  return needFor(session, role, isOwed(ticket, role), sent);
}

/** The same for the final Reviewer of a repo, who is waited for until its report is taken. */
export function needOfFinal({ session, reading, read }: FinalReview, sent = false): Need | null {
  if (!session?.terminal || session.closed || read) return null;
  // One that was interrupted has still to be asked again.
  return needFor(session, 'reviewer', !reading, sent);
}

/** `owed` says that the script has still to type something into the session. */
function needFor(session: Session, role: AgentRole, owed: boolean, sent: boolean): Need | null {
  const seen = herdr.standingOf(session.terminal!);
  if (!seen) return null;
  const { how, message } = seen;
  const need = (kind: Need['kind'], text: string, long = false): Need => ({ kind, text, long });
  if (how === 'blocked') {
    return message === 'trust this folder'
      ? need('trust', 'waits for you in its tab: Claude Code asks whether to trust the folder')
      : need('prompt', `is at a prompt (${message || 'unknown'}), and waits for you in its tab`);
  }
  if (how === 'error') return need('failed', `failed: ${message}`);
  if (how === 'ended') {
    // Herdr may not know the turns of one that has ended later, so one that it knows now counts.
    const plan = planFor({ ...session, turned: session.turned || seen.turn > 0 });
    const left = ': it ended twice before its first turn was over. Read in its tab why, and run "build" and "next" to try again';
    const again = role === 'deslop' ? '' : plan ? ', and "next" opens it again' : left;
    return need('ended', `has ended without ${handOver[role]}${again}`);
  }
  if (isAtQuestion(session, seen)) {
    return need('question', 'has had no status since it started, so it waits for you in its tab, where Claude Code may ask whether to trust the report folder');
  }
  if ((how !== 'done' && how !== 'idle') || sent || owed || isTakingUp(session, seen)) return null;
  if (how === 'done') return need('finished', `finished its turn without ${handOver[role]}. Read in its tab what it needs`);
  const long = Date.now() - Math.max(seen.since ?? 0, at(session.sentAt), at(session.startedAt)) > quietMs;
  if (seen.turn === 0 && long) {
    return need(
      'lost',
      session.resent
        ? 'did not take up its first message, also when it was sent again. Write in its tab what it is to do'
        : 'never got its first message, which "next" sends again',
    );
  }
  return need('idle', 'was interrupted or has only just started, and goes on when somebody writes in its tab', long);
}

/**
 * Types the message into the session, and says why not when it cannot be. What is typed at a prompt would answer it,
 * which is the user's to do. `message` is made only when it is sent.
 */
export function deliver(session: Session, message: () => string): string {
  try {
    const seen = herdr.standingOf(session.terminal!);
    if (seen?.how === 'ended') return 'its session has ended';
    if (seen?.how === 'blocked') return 'its session is at a prompt, which you answer in its tab';
    if (seen?.how === 'none' && seen.turn === 0) return 'its session has no status, so it may wait at a question, which you answer in its tab';
    herdr.send(session.terminal!, message());
    return '';
  } catch (error) {
    return (error as Error).message;
  }
}

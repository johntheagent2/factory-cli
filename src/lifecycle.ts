/**
 * The documents that are approved, in the order in which they may be, and whether an approval holds. And the life of a
 * Ticket: which Step follows which, and what is due.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { AgentRole, Approval, Approvals, DocumentKind, Job, Session, Step, Ticket } from './state.ts';
import * as workspace from './workspace.ts';

interface Definition {
  title: string;
  /** Where its files are said to be. */
  place: string;
  /** The files and folders of the Feature folder that hold them. */
  roots: string[];
  /** Whether a path under the roots is one of its files. */
  belongs: (path: string) => boolean;
  /** Whether the document is there with these files. */
  present: (paths: string[]) => boolean;
  /** The documents it rests on, which are approved before it. */
  restsOn: DocumentKind[];
}

export const documents: Record<DocumentKind, Definition> = {
  spec: {
    title: 'Spec',
    place: 'docs/spec.md',
    roots: ['docs/spec.md'],
    belongs: (path) => path === 'docs/spec.md',
    present: (paths) => paths.length > 0,
    restsOn: [],
  },
  design: {
    title: 'design',
    place: 'docs/design.md',
    roots: ['docs/design.md', 'docs/design'],
    belongs: (path) => path === 'docs/design.md' || path.startsWith('docs/design/'),
    present: (paths) => paths.includes('docs/design.md'),
    restsOn: ['spec'],
  },
  breakdown: {
    title: 'breakdown',
    place: 'docs/issues/*.md',
    roots: ['docs/issues'],
    belongs: (path) => /^docs\/issues\/[^/]+\.md$/.test(path),
    present: (paths) => paths.length > 0,
    restsOn: ['spec', 'design'],
  },
};

export const documentKinds = Object.keys(documents) as DocumentKind[];

export interface File {
  path: string;
  content: Buffer;
}

const byPath = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function filesUnder(folder: string, path: string): string[] {
  const at = join(folder, path);
  if (!existsSync(at)) return [];
  if (!statSync(at).isDirectory()) return [path];
  return readdirSync(at).flatMap((name) => filesUnder(folder, `${path}/${name}`));
}

/** The files of the document as they are in the Feature folder, committed or not. */
export function filesOf(folder: string, kind: DocumentKind): File[] {
  const { roots, belongs } = documents[kind];
  return roots
    .flatMap((root) => filesUnder(folder, root))
    .filter(belongs)
    .sort(byPath)
    .map((path) => ({ path, content: readFileSync(join(folder, path)) }));
}

/** What is kept beside the documents, with no approval of its own. */
const notes = ['docs/GLOSSARY.md', 'docs/adr', 'docs/research'];

/** Commits the glossary, the ADRs and the research notes as they are, on their own, when any of them has changed. */
export function commitNotes(folder: string, feature: string): void {
  const onDisk = notes.flatMap((root) => filesUnder(folder, root));
  workspace.commitOnly(folder, notes, () => true, onDisk, `Feature ${feature}: the glossary, the decisions and the research notes`);
}

/** The documents this command has read from a commit, which never changes what is in it. */
const read = new Map<string, File[]>();

export const approvedFiles = (folder: string, kind: DocumentKind, commit: string): File[] => {
  const key = [folder, kind, commit].join('\0');
  let files = read.get(key);
  if (!files) {
    const { roots, belongs } = documents[kind];
    files = workspace
      .filesAt(folder, commit, roots)
      .filter(belongs)
      .sort(byPath)
      .map((path) => ({ path, content: workspace.fileAt(folder, commit, path) }));
    read.set(key, files);
  }
  return files;
};

export const isText = (content: Buffer) => !content.includes(0);

/** The content without the line endings that git changes. A file with a NUL byte is left as it is, as git does. */
const comparable = (content: Buffer) =>
  isText(content) ? Buffer.from(content.toString('latin1').replaceAll('\r\n', '\n'), 'latin1') : content;

const hashOf = (content: string | Buffer) => createHash('sha256').update(content).digest('hex');

/** Names the content of the files, so that what was shown can be told from what came later. */
export const fingerprintOf = (files: File[]) =>
  hashOf(files.map(({ path, content }) => `${path}\0${hashOf(comparable(content))}\n`).join('')).slice(0, 12);

export interface Change {
  path: string;
  how: 'added' | 'changed' | 'removed';
}

/** How the document differs from what was approved. */
export function changesSince(folder: string, kind: DocumentKind, approval: Approval): Change[] {
  const hashes = (files: File[]) => new Map(files.map(({ path, content }) => [path, hashOf(comparable(content))]));
  const before = hashes(approvedFiles(folder, kind, approval.commit));
  const now = hashes(filesOf(folder, kind));
  return [...new Set([...before.keys(), ...now.keys()])].sort(byPath).flatMap((path): Change[] => {
    if (!before.has(path)) return [{ path, how: 'added' }];
    if (!now.has(path)) return [{ path, how: 'removed' }];
    return before.get(path) === now.get(path) ? [] : [{ path, how: 'changed' }];
  });
}

export type Standing = { status: 'missing' | 'not approved' | 'approved' } | { status: 'lapsed'; why: string };

/**
 * Where a document stands. An approval holds while the document is what was approved, and each approval it rests on
 * holds and is of what it was of when this one was given.
 */
export function standingOf(folder: string, approvals: Approvals, kind: DocumentKind): Standing {
  const files = filesOf(folder, kind);
  if (!documents[kind].present(files.map((file) => file.path))) return { status: 'missing' };
  const approval = approvals[kind];
  if (!approval) return { status: 'not approved' };

  const reasons: string[] = [];
  if (fingerprintOf(files) !== approval.fingerprint) {
    const changes = changesSince(folder, kind, approval).map(({ path, how }) => `${how} ${path}`);
    reasons.push(`it was approved with other content (${changes.join(', ')})`);
  }
  for (const under of documents[kind].restsOn) {
    const { title } = documents[under];
    const standing = standingOf(folder, approvals, under);
    if (standing.status !== 'approved') reasons.push(`the ${title} is ${standing.status}`);
    else if (approvals[under]!.fingerprint !== approval.restsOn[under]) {
      reasons.push(`the ${title} was approved again with other content`);
    }
  }
  return reasons.length === 0 ? { status: 'approved' } : { status: 'lapsed', why: reasons.join('; ') };
}

/** The Steps of a Ticket in order. */
const steps: Step[] = ['build', 'deslop', 'checks', 'review', 'merge'];

/** The Step a Ticket goes back to when the integration branch moved since its checks. */
export const stepWhenMoved: Step = 'checks';

/** The Step a Ticket goes back to when a failure is sent to its Implementer, who reports again. */
export const stepWhenFailed: Step = 'build';

/** How many times a Ticket's Implementer is sent a failure to fix, over checks and conflicts together. */
export const fixAttempts = 3;

/** Whether the failure of the Ticket goes to its Implementer. Otherwise the Orchestrator has to judge it. */
export const toSend = ({ failure, attempts }: Ticket) =>
  failure !== null && failure.kind !== 'worktree' && attempts < fixAttempts;

/** Records that the failure reached the Implementer, which takes one of the attempts. The only place that counts. */
export function takeAttempt(ticket: Ticket): void {
  if (!toSend(ticket)) return;
  ticket.attempts += 1;
  ticket.sentBack = ticket.failure!.reason;
  ticket.failure = null;
}

/** The Step that follows, or null when the Ticket is merged. */
export const stepAfter = (step: Step): Step | null => steps[steps.indexOf(step) + 1] ?? null;

/**
 * The Step that follows an Implementer's report. Deslop is done once, and again only when what it did was dropped with a
 * failure of the Implementer's own work.
 */
export function stepAfterReport(ticket: Ticket): Step {
  if (ticket.deslop?.again) ticket.deslop = null;
  return ticket.deslop ? stepAfter('deslop')! : stepAfter('build')!;
}

/**
 * The Step that follows checks that pass. The Reviewer reads the work, unless nothing changed it since it last did, as
 * when the script only merged the integration branch again.
 */
export const stepAfterChecks = ({ review }: Ticket): Step => (review && !review.due ? stepAfter('review')! : stepAfter('checks')!);

/** The role of the agent that a Ticket has at work at this Step. */
export const roleAt = (step: Ticket['step']): AgentRole =>
  step === 'deslop' ? 'deslop' : step === 'review' ? 'reviewer' : 'implementer';

/** How many times findings go to the Implementer before the Orchestrator judges what is left. */
export const fixRounds = 2;

export const openFindings = ({ review }: Ticket) => review?.findings.filter((finding) => finding.open) ?? [];

/** Records that the findings reached the Implementer, which takes one of the Fix rounds. The only place that counts. */
export function takeRound({ review }: Ticket): void {
  if (!review?.send) return;
  review.rounds += 1;
  review.send = null;
}

/** How long a deslop may take, from the start of its session. */
export const deslopMinutes = 20;

/**
 * Puts the worktree back and forgets what deslop did, for whatever cuts a deslop short. Its session must be at work no
 * more. Nothing happens once its work was handed over or the worktree put back.
 */
export function forgetDeslop(worktree: string, branch: string, ticket: Ticket): void {
  if (!ticket.deslop?.unhanded) return;
  workspace.restore(worktree, branch, ticket.deslop.before);
  ticket.deslop = null;
}

/**
 * Whether a deslop that has not handed over is to be cut short, as its Ticket was stopped, or has gone on since. Not
 * while a command is still starting its session, or is starting the Ticket over, which keeps what the deslop left.
 */
export function deslopCutShort({ deslop, state, step, job }: Ticket, isAlive: (pid: number) => boolean): boolean {
  if (!deslop?.unhanded || ((job?.kind === 'open' || job?.kind === 'restart') && isAlive(job.pid))) return false;
  return state !== 'running' || step !== 'deslop';
}

/** Whether the tab of a Ticket's deslop is to be closed, which is as soon as its deslop is not at work. */
export function deslopTabToClose(ticket: Ticket): boolean {
  const session = ticket.sessions.deslop;
  if (!session?.terminal || session.closed) return false;
  return ticket.step !== 'deslop' || ticket.deslop?.outcome !== null;
}

/**
 * What is due of a Ticket at deslop. A dropped one has its worktree put back only once its tab is closed, so that
 * nothing of its session works there any more.
 */
function dueInDeslop(ticket: Ticket, skipped: Set<string>): Due['kind'] | null {
  if (!ticket.deslop) return 'open';
  if (ticket.deslop.outcome === null) return skipped.has(skipKeys.watch(ticket)) ? null : 'watch';
  const session = ticket.sessions.deslop;
  return session?.terminal && !session.closed ? null : 'putback';
}

/** What a command leaves alone for the rest of its run without leaving the Ticket alone. */
export const skipKeys = {
  watch: (ticket: { name: string }) => `${ticket.name} watch`,
  pause: (ticket: { name: string }) => `${ticket.name} pause`,
  close: (ticket: { name: string }) => `${ticket.name} close`,
};

/** How many Tickets are under way at once. A Ticket takes a place from build to merge, also while it has a failure. */
export const atOnce = 3;

export const placesTaken = (tickets: Ticket[]) => tickets.filter((ticket) => ticket.state === 'running').length;

/** Makes ready every waiting Ticket whose dependencies are all merged. */
export function settle(tickets: Ticket[]): void {
  const merged = new Set(tickets.filter((ticket) => ticket.state === 'merged').map((ticket) => ticket.name));
  for (const ticket of tickets) {
    if (ticket.state === 'waiting' && ticket.dependencies.every((name) => merged.has(name))) ticket.state = 'ready';
  }
}

/** Whether a pause has still to interrupt the session, and no command is doing that. */
export const isToInterrupt = ({ pause }: Session, isAlive: (pid: number) => boolean) =>
  typeof pause === 'object' && !(pause.pid !== null && isAlive(pause.pid));

/** "halt" interrupts a Stopped Ticket's tab and ends what is left of its checks, and "pause" does what a pause has left. */
export interface Due {
  kind: Exclude<Job['kind'], 'restart'> | 'halt' | 'pause';
  ticket: Ticket;
}

/** The Ticket whose merge a command has in hand in this repo, if any. A repo takes one merge at a time. */
export const mergingIn = (tickets: Ticket[], repo: string, isAlive: (pid: number) => boolean) =>
  tickets.find((ticket) => ticket.repo === repo && ticket.job?.kind === 'merge' && isAlive(ticket.job.pid));

/**
 * All that is due and can be done at the same time. A Ticket that a command is working on, one that failed and one in
 * `skipped` are left alone. While `frozen`, as the Baseline is not approved as it is, nothing starts or merges. One
 * that `waits` for an Impact check is not merged, and keeps no other from being merged. While `paused`, only interrupts
 * are done and a merge that has begun completes.
 */
export function due(
  tickets: Ticket[],
  frozen: boolean,
  skipped: Set<string>,
  isAlive: (pid: number) => boolean,
  waits: (ticket: Ticket) => boolean,
  paused = false,
): Due[] {
  const free = (ticket: Ticket) =>
    !skipped.has(ticket.name) && !(ticket.job && isAlive(ticket.job.pid)) && !isToHalt(ticket, isAlive);
  const merging = new Set(tickets.filter((ticket) => mergingIn(tickets, ticket.repo, isAlive)).map((ticket) => ticket.repo));
  const found: Due[] = tickets
    .filter((ticket) => !skipped.has(ticket.name) && isToHalt(ticket, isAlive))
    .map((ticket): Due => ({ kind: 'halt', ticket }));
  if (paused) {
    for (const ticket of tickets) {
      const waiting = Object.values(ticket.sessions).some((session) => isToInterrupt(session, isAlive));
      if (ticket.state !== 'merged' && !ticket.interrupt && waiting && !skipped.has(skipKeys.pause(ticket))) {
        found.push({ kind: 'pause', ticket });
      }
      if (ticket.merge && free(ticket)) found.push({ kind: 'merge', ticket });
    }
    return found;
  }
  for (const ticket of tickets.filter(free)) {
    if (ticket.state === 'merged') {
      const open = Object.values(ticket.sessions).some((session) => session.terminal && !session.closed);
      if (open) found.push({ kind: 'close', ticket });
    } else if (ticket.state !== 'running') continue;
    // A command that ended while it opened the tab left its mark.
    else if (ticket.job?.kind === 'open') found.push({ kind: 'open', ticket });
    // Its session ended, and whatever it is owed is in the message it is opened again with.
    else if (ticket.sessions[roleAt(ticket.step)]?.reopen) {
      if (!frozen) found.push({ kind: 'open', ticket });
    }
    // It goes on after a Blocker, which its Implementer is to be told before anything else.
    else if (ticket.untold.length > 0) found.push({ kind: 'resume', ticket });
    // It goes on after a pause.
    else if (Object.values(ticket.sessions).some((session) => session.pause === 'interrupted')) {
      found.push({ kind: 'carry-on', ticket });
    }
    else if (deslopTabToClose(ticket) && !skipped.has(skipKeys.close(ticket))) found.push({ kind: 'close', ticket });
    else if (ticket.failure) {
      if (toSend(ticket)) found.push({ kind: 'send', ticket });
    }
    else if (ticket.review?.send) found.push({ kind: 'send', ticket });
    else if (ticket.step === 'deslop') {
      const kind = dueInDeslop(ticket, skipped);
      if (kind) found.push({ kind, ticket });
    }
    else if (ticket.step === 'checks') found.push({ kind: 'checks', ticket });
    // Nobody is asked to read documents that are not approved as they are.
    else if (ticket.step === 'review' && !frozen && !ticket.review?.reading && !ticket.review?.judge) {
      found.push({ kind: ticket.sessions.reviewer?.terminal ? 'review' : 'open', ticket });
    }
    else if (ticket.step === 'merge' && !frozen && !merging.has(ticket.repo) && !waits(ticket)) {
      merging.add(ticket.repo);
      found.push({ kind: 'merge', ticket });
    }
  }
  if (!frozen) {
    const ready = inOrder(tickets).filter((ticket) => ticket.state === 'ready' && free(ticket));
    const places = Math.max(0, atOnce - placesTaken(tickets));
    // One that had begun and has its session goes on in it.
    found.push(
      ...ready.slice(0, places).map((ticket): Due => ({ kind: ticket.sessions.implementer?.terminal ? 'resume' : 'open', ticket })),
    );
  }
  return found;
}

/**
 * Whether the Ticket's tab is still to be interrupted or its deslop to be cut short and no command is doing that, or a
 * command that is gone left one of the repo's commands running for a Ticket that is not at work.
 */
function isToHalt(ticket: Ticket, isAlive: (pid: number) => boolean): boolean {
  const { interrupt, job, state } = ticket;
  if (interrupt) return !(interrupt.pid !== null && isAlive(interrupt.pid));
  if (deslopCutShort(ticket, isAlive)) return true;
  return state !== 'running' && Boolean(job?.command) && !isAlive(job!.pid);
}

/** The Tickets with each after those it depends on, and otherwise as they are. */
function inOrder(tickets: Ticket[]): Ticket[] {
  const byName = new Map(tickets.map((ticket) => [ticket.name, ticket]));
  const placed = new Set<Ticket>();
  const place = (ticket: Ticket) => {
    if (placed.has(ticket)) return;
    ticket.dependencies.forEach((name) => place(byName.get(name)!));
    placed.add(ticket);
  };
  tickets.forEach(place);
  return [...placed];
}

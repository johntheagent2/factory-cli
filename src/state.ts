import { existsSync, linkSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { Refusal } from './refusal.ts';

export const stateName = 'factory-state.json';

export interface Commands {
  install: string;
  typecheck: string;
  test: string;
}

/** The result of running the commands on the main branch. */
export interface Proof {
  commit: string;
  ok: boolean;
  /** The first command that failed, how it exited and the end of what it printed. */
  failure?: { command: string; exitCode: number | null; output: string };
}

/** A repo of the Feature. What the user has not yet confirmed is null. */
export interface Repo {
  /** The folder of its clone in the Feature folder. */
  name: string;
  remote: string;
  /** The branch its remote names as the default. */
  main: string;
  role: 'change' | 'read-only' | null;
  commands: Commands | null;
  gitNetwork: boolean | null;
  proof: Proof | null;
}

export type DocumentKind = 'spec' | 'design' | 'breakdown';

/** The user's approval of a document, which holds only while what it was given for is still so. */
export interface Approval {
  /** The commit of the Feature folder that holds what was approved. */
  commit: string;
  fingerprint: string;
  /** The fingerprints of the approvals it rests on, as they were when it was given. */
  restsOn: Partial<Record<DocumentKind, string>>;
  at: string;
}

export type Approvals = Partial<Record<DocumentKind, Approval>>;

export type TicketState = 'waiting' | 'ready' | 'running' | 'paused' | 'stopped' | 'held' | 'merged';

export type Step = 'build' | 'deslop' | 'checks' | 'review' | 'merge';

/** The session of an agent in a tab of its own. */
export interface Session {
  /** The session id of Claude Code, which the script chooses. */
  id: string;
  /** Null until Herdr has said it. */
  terminal: string | null;
  tab: string | null;
  /** Set once its tab is closed or gone. */
  closed: boolean;
  /** When its terminal was recorded. */
  startedAt?: string;
  /** When the script last typed a message into it. */
  sentAt?: string;
  /** Set once its first message was sent again, as it was lost. */
  resent?: boolean;
  /**
   * Set by a pause: an object while the session is still to be interrupted, with the process that is doing that, and
   * "interrupted" once it was at work and is to be told to go on after "resume".
   */
  pause?: { pid: number | null } | 'interrupted';
  /** The terminals it ran in before, each of which ended. */
  earlier?: string[];
  /** Set while it is to be opened again. */
  reopen?: Reopen;
  /** What it was opened as, when it is not the first of the session: resumed, or a new one in its place. */
  resumed?: boolean;
  anew?: boolean;
  /** Set once a turn of one opened again is over, so that it can be resumed. */
  turned?: boolean;
}

export interface Reopen {
  how: 'resume' | 'anew';
  /** What its message told, which counts once it is started: the answers, the failure and the findings. */
  owes?: { answers: number[]; failure: boolean; findings: boolean };
}

/** The agents that run in a tab of their own for a Ticket. */
export type AgentRole = 'implementer' | 'deslop' | 'reviewer';

/** The deslop of a Ticket's work, from the moment its session is started. */
export interface Deslop {
  /** The commit of the Ticket's branch before it, which dropping its work goes back to. */
  before: string;
  /** The commit it reported done at, or null. */
  after: string | null;
  /** When its session was started. */
  startedAt: string;
  /** Null while it is at work. */
  outcome: 'kept' | 'unchanged' | 'dropped' | null;
  /** The commits it made, a line for each, when they were reported. */
  commits: string[];
  /** Why it was dropped. */
  reason: string | null;
  /**
   * Whether the worktree may hold what its session did and did not hand over: until "deslop-done", or until it is put
   * back. No Implementer works in the worktree meanwhile.
   */
  unhanded: boolean;
  /**
   * For a dropped one: whether it runs again after the next report, as the checks failed without it too. Null until
   * checks without it have said so.
   */
  again: boolean | null;
  /** Set on one that was dropped as its session ended, so that it is done again. */
  redo?: boolean;
}

/** What a Reviewer said must be fixed. */
export interface Finding {
  /** The reading that found it and its place there, such as "1.2". */
  id: string;
  title: string;
  text: string;
  open: boolean;
  /** What the Implementer said of it last. */
  answer: { how: 'fixed' | 'disputed'; text: string } | null;
  /** The Implementer's next report has to answer it: set by each reading, and by the answer to an escalation. */
  unanswered: boolean;
  /** Why the Reviewer holds it open, from a later reading. */
  why: string | null;
}

/** The review of a Ticket, from the start of its first reading. */
export interface Review {
  /** Set while the Reviewer reads: the commit that was checked out when the reading began. */
  reading: { head: string } | null;
  /** The last reading that was handed over. */
  read: { head: string; at: string } | null;
  /** How many were handed over. */
  readings: number;
  /** The work may have changed since the last reading that was handed over, so the Reviewer reads after the checks. */
  due: boolean;
  findings: Finding[];
  notes: { title: string; text: string }[];
  /** How many times findings were sent to the Implementer. */
  rounds: number;
  /** The file with the findings that are to be sent, until they reach the Implementer. */
  send: string | null;
  /** Findings are left after the last Fix round, and the Orchestrator has to judge them. */
  judge: boolean;
  /** The reason with which the Orchestrator accepted what was left. */
  accepted: string | null;
}

/** The process of a command of a repo that is running, and the times between which it was started. */
export interface Running {
  pid: number;
  /** Milliseconds since 1970. They tell it from a later process with the same number. */
  from: number;
  to: number;
}

/** A command of the script doing something for a Ticket that another must not do at the same time. */
export interface Job {
  /** "resume" sends an Implementer the answers to the Blockers that stopped it, and "restart" starts a Ticket over. */
  kind: 'open' | 'watch' | 'putback' | 'checks' | 'review' | 'send' | 'resume' | 'carry-on' | 'merge' | 'close' | 'restart';
  pid: number;
  /** Set on checks that a pause cut short, whose result does not count. */
  cut?: boolean;
  /** While the checks run: the command of the repo that runs now. It outlives the script when that is ended. */
  command?: Running;
}

/** Why a Ticket stays at its Step, or was sent back. */
export interface Failure {
  /** A "worktree" that is not on the Ticket's branch is not sent to the Implementer. */
  kind: 'command' | 'conflict' | 'uncommitted' | 'worktree';
  reason: string;
  /** The end of what the command printed, or the files in question. */
  output: string;
}

/** A Ticket of the approved breakdown, and where its Build stands. */
export interface Ticket {
  name: string;
  title: string;
  repo: string;
  dependencies: string[];
  provides: string[];
  uses: string[];
  state: TicketState;
  /** Set while the Ticket is running, paused or stopped. */
  step: Step | null;
  job: Job | null;
  sessions: Partial<Record<AgentRole, Session>>;
  /** Null until its session is started, and again when it is to run again. */
  deslop: Deslop | null;
  /** Set once a deslop was done again as its session ended, which happens once. */
  deslopEnded?: boolean;
  /** Null until its first reading has begun. */
  review: Review | null;
  /** What the Implementer handed over. */
  report: { path: string; choices: string; at: string } | null;
  /** What failed, until it is sent to the Implementer. It stays when it is not to be sent. */
  failure: Failure | null;
  /** How many fix attempts it has had, which is how many failures were sent to its Implementer. */
  attempts: number;
  /** The reason of the failure the Implementer was sent, until its next report. */
  sentBack: string | null;
  /**
   * The commit whose checks passed, the commit of the integration branch that is merged into it, and the id of what the
   * one holds beyond the other, by which an Impact check is told from that of other content.
   */
  checked: { base: string; commit: string; diff: string } | null;
  /** Which commit goes on top of which, recorded before the merge. */
  merge: { onto: string; commit: string } | null;
  /** The numbers of the Blockers that stopped or held it, whose answers its Implementer has not been told. */
  untold: number[];
  /** Set while its tab is still to be interrupted, with the process that is doing that, if one is. */
  interrupt: { pid: number | null } | null;
  /**
   * Set on a fix Ticket, which is in the state only: the file with its text, in its report folder, which stands for
   * the one in "docs/issues/".
   */
  fix?: string;
  /**
   * Set on a fix Ticket that takes the main branch in: the commit of it that it merges. Once its branch holds it, its
   * diff is against that commit, so that what others did there is not taken for the Ticket's.
   */
  takesIn?: string;
}

/** The review of the whole diff of a repo that changed, and what the user said of that diff. */
export interface FinalReview {
  repo: string;
  job: Job | null;
  /** The session of its Reviewer, or null before one is started. */
  session: Session | null;
  /** The diff the Reviewer is asked to read. */
  reading: { base: string; head: string } | null;
  /** Set when its report is taken. The review is not repeated. */
  read: { at: string; head: string } | null;
  notes: { title: string; text: string }[];
  /**
   * The user's approval, which holds while the diff has this fingerprint.
   * `mergedIn` is set when "catch-up" changed the diff: the commit of the main branch that it merged.
   */
  approval: { commit: string; fingerprint: string; at: string; mergedIn?: string } | null;
}

/** What became of a repo after its final diff was approved. */
export interface Landing {
  repo: string;
  /** The commit of the main branch that the integration branch took in at the last "catch-up", or null. */
  caughtUp: string | null;
  /** Recorded before a push, which may be cut off after it has arrived. */
  pushing: { branch: string; commit: string } | null;
  pushed: { branch: string; commit: string; at: string } | null;
  /** The commit of the Feature folder that holds the PR text of what was pushed, or null. */
  text: string | null;
}

/**
 * A Ticket that a Blocker affects: it declares a name in question or one the drafted Amendment changes, its own file is
 * changed by that draft, the Impact check found it, or it depends on such a Ticket.
 */
export interface AffectedTicket {
  ticket: string;
  why: 'declared' | 'amended' | 'impact' | 'dependent';
  /** For one that the Impact check found: what it answered, and what in the diff shows it. */
  verdict?: 'affected' | 'unclear';
  reason?: string;
}

/** A problem that an agent may not settle alone. Its number is its place in the list, from 1. */
export interface Blocker {
  number: number;
  /** The Ticket that raised it. */
  ticket: string;
  problem: string;
  evidence: string;
  /** Names of Contracts and stories. */
  inQuestion: string[];
  options: { title: string; text: string }[];
  recommendation: { option: string; why: string };
  affected: AffectedTicket[];
  /** Set on the one that the script raises after the last fix attempt, whose answer gives the attempts anew. */
  renewsAttempts: boolean;
  /** Set on the one raised over the findings that are left, whose answer gives the Fix rounds anew. */
  renewsRounds?: boolean;
  /** Who raised it, when that was not the Ticket's Implementer or the script. */
  from?: 'reviewer' | 'orchestrator';
  raisedAt: string;
  /** How it was settled, which leaves it open while null. An Amendment names the documents it changed. */
  settled: { how: 'answer' | 'amendment'; answer: string; at: string; changed?: string[] } | null;
  /** The diffs that the Impact check found not affected by it, each by its Ticket and id. */
  cleared?: { ticket: string; diff: string }[];
  /** The Amendment that is being drafted to settle it, in "drafts/blocker-<number>/". */
  draft?: Draft | null;
}

export interface Draft {
  /** The approvals of the documents that were copied. */
  base: Record<DocumentKind, { commit: string; fingerprint: string }>;
  /** The Baseline whose difference from the copied one the Orchestrator has been told, as its fingerprints. */
  seen: string;
  /** What "propose-amendment" last showed, and the Baseline it was compared with. */
  proposed: { fingerprint: string; baseline: string } | null;
  /** The Tickets that the proposal added to the affected ones, which are freed when it no longer touches them. */
  added: string[];
}

export interface State {
  approvals: Approvals;
  /** Set once the Build has started. */
  build: { startedAt: string } | null;
  /** Set while the whole Build is paused, which is not a state of a Ticket. */
  paused: { at: string } | null;
  /** The processes of "next" that run, the process of the "news" that looks, and the news that was told and still holds. */
  nexts: number[];
  newsPid: number | null;
  told: string[];
  /** The terminal of the Orchestrator, which last ran "build" or "next". */
  orchestrator: string | null;
  tickets: Ticket[];
  blockers: Blocker[];
  finals: FinalReview[];
  landings: Landing[];
  /** The process that is running "catch-up", while one is, with the command of a repo that it runs. */
  catchingUp: { pid: number; command?: Running; cut?: boolean } | null;
  feature: string;
  repos: Repo[];
  /** The process that is running the commands of the repos, while one is. */
  proving: { pid: number; startedAt: string } | null;
  log: { at: string; text: string }[];
}

export const log = (state: State, text: string) => void state.log.push({ at: new Date().toISOString(), text });

/** The Ticket of this name, which is refused with the names there are when the Build has none. */
export function ticketOf({ tickets }: Pick<State, 'tickets'>, name: string): Ticket {
  const ticket = tickets.find((each) => each.name === name);
  if (ticket) return ticket;
  const names = tickets.map((each) => each.name).join(', ');
  throw new Refusal(`The Build has no Ticket "${name}". ${names ? `The Tickets are: ${names}.` : 'It has none.'}`);
}

/** The Feature folder that this folder is in. */
export function findFeatureFolder(from: string): string {
  for (let folder = resolve(from); ; folder = dirname(folder)) {
    if (existsSync(join(folder, stateName))) return folder;
    if (folder === dirname(folder)) {
      throw new Refusal(
        `${from} is in no Feature folder. Run the command in one, or make one with: init <name> <repo>...`,
      );
    }
  }
}

export function isAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** What Windows answers while another process has the file open, or is deleting it. */
const busy = new Set(['EPERM', 'EACCES', 'EBUSY']);

const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code ?? '';

const patienceMs = 30_000;

async function patiently<T>(run: () => T): Promise<T> {
  for (const until = Date.now() + patienceMs; ; await delay(10)) {
    try {
      return run();
    } catch (error) {
      if (!busy.has(codeOf(error)) || Date.now() > until) throw error;
    }
  }
}

/** Creates the lock with this process in it, in one step, so that it is never seen empty. False if there is one. */
function claim(lock: string): boolean {
  const own = `${lock}.${process.pid}`;
  writeFileSync(own, String(process.pid));
  try {
    linkSync(own, lock);
    return true;
  } catch (error) {
    if (codeOf(error) === 'EEXIST' || busy.has(codeOf(error))) return false;
    throw error;
  } finally {
    rmSync(own, { force: true });
  }
}

/** The process the lock names, or null when it cannot be read at this moment or is gone. */
function holderOf(lock: string): number | null {
  try {
    return Number(readFileSync(lock, 'utf8'));
  } catch (error) {
    if (codeOf(error) === 'ENOENT' || busy.has(codeOf(error))) return null;
    throw error;
  }
}

/**
 * Removes the lock of a process that is `gone`. Only the holder of a second lock does so, and it looks again first, so
 * that no two processes can remove each other's new lock. The process has to be known as gone before this look: one that
 * is alive may release the lock and end just after it, and then the lock is another's.
 */
function breakStale(lock: string, gone: number): void {
  const breaking = `${lock}.break`;
  if (!claim(breaking)) {
    const other = holderOf(breaking);
    if (other !== null && !isAlive(other) && holderOf(breaking) === other) rmSync(breaking, { force: true });
    return;
  }
  try {
    if (holderOf(lock) === gone) rmSync(lock, { force: true });
  } finally {
    rmSync(breaking, { force: true });
  }
}

/**
 * Removes the lock of this process. Windows may answer that the file is busy and delete it all the same, so each try
 * looks whose lock it is: by then it may be another's.
 */
function release(lock: string): void {
  try {
    if (readFileSync(lock, 'utf8') === String(process.pid)) unlinkSync(lock);
  } catch (error) {
    if (codeOf(error) !== 'ENOENT') throw error;
  }
}

/** Runs with the lock file held, which no two processes hold at once, waiting for it as long as `waitMs`. */
async function locked<T>(lock: string, waitMs: number, held: string, run: () => T | Promise<T>): Promise<T> {
  const until = Date.now() + waitMs;
  while (!claim(lock)) {
    const holder = holderOf(lock);
    if (holder !== null && !isAlive(holder)) breakStale(lock, holder);
    else if (Date.now() > until) {
      throw new Refusal(
        `${held} is locked by process ${holder}. Run the command again once it ends, or delete ${lock} if it is no command of this script.`,
      );
    }
    await delay(5 + Math.random() * 20);
  }
  try {
    return await run();
  } finally {
    await patiently(() => release(lock));
  }
}

/** What every state has, by the kind of value it holds. */
const parts: Record<keyof State, 'a text' | 'a list' | 'an object' | 'an object or null' | 'a value or null'> = {
  feature: 'a text',
  repos: 'a list',
  approvals: 'an object',
  proving: 'an object or null',
  build: 'an object or null',
  paused: 'an object or null',
  nexts: 'a list',
  newsPid: 'a value or null',
  told: 'a list',
  orchestrator: 'a value or null',
  tickets: 'a list',
  blockers: 'a list',
  finals: 'a list',
  landings: 'a list',
  catchingUp: 'an object or null',
  log: 'a list',
};

const isOfKind = (value: unknown, kind: (typeof parts)[keyof State]) => {
  const object = typeof value === 'object' && value !== null && !Array.isArray(value);
  if (kind === 'a text') return typeof value === 'string';
  if (kind === 'a list') return Array.isArray(value);
  if (kind === 'an object') return object;
  if (kind === 'an object or null') return object || value === null;
  return value === null || typeof value !== 'object';
};

/** What is wrong with the text as a state, or null. */
function damageOf(text: string): string | null {
  let state: unknown;
  try {
    state = JSON.parse(text);
  } catch (error) {
    return `it is not JSON: ${(error as Error).message}`;
  }
  if (!isOfKind(state, 'an object')) return 'it holds no object';
  for (const [name, kind] of Object.entries(parts)) {
    if (!Object.hasOwn(state as object, name)) return `it has no "${name}"`;
    if (!isOfKind((state as Record<string, unknown>)[name], kind)) return `"${name}" is not ${kind}`;
  }
  return null;
}

/** The state that the text of the file holds. A damaged one is refused, and so never written over. */
export function parseState(folder: string, text: string): State {
  const damage = damageOf(text);
  if (damage) {
    throw new Refusal(
      `${join(folder, stateName)} is damaged, as ${damage}. Nothing was written to it. Put back an earlier copy of it, if you have one, and run the command again.`,
    );
  }
  return JSON.parse(text) as State;
}

/** Replaces the file as a whole. */
async function writeState(folder: string, state: State): Promise<void> {
  const file = join(folder, stateName);
  const next = `${file}.${process.pid}.tmp`;
  writeFileSync(next, `${JSON.stringify(state, null, 2)}\n`);
  await patiently(() => renameSync(next, file));
}

export const createState = (folder: string, state: State) => writeState(folder, state);

/** The state as it was last written, without waiting for its lock, which a write does not need to be read. */
export async function readState(folder: string): Promise<State> {
  return parseState(folder, await patiently(() => readFileSync(join(folder, stateName), 'utf8')));
}

/**
 * Reads the state, lets `change` alter it, and writes it, with no other command in between. Nothing is written when
 * `change` throws. It is to be short: a check or a clone never runs in it.
 */
export function updateState<T>(folder: string, change: (state: State) => T): Promise<T> {
  return locked(join(folder, `${stateName}.lock`), patienceMs, 'The state', async () => {
    const state = await readState(folder);
    const result = change(state);
    await writeState(folder, state);
    return result;
  });
}

/** How long one git may wait for another to add its worktree, which checks out a whole repo. */
const worktreePatienceMs = 600_000;

/**
 * Runs `add` while no other command adds a worktree to the clone, as git trips over the half-written entry of another,
 * and "worktree prune" can take it away.
 */
export const oneWorktreeAtATime = (folder: string, repo: string, add: () => void) =>
  locked(join(folder, `${stateName}.${repo}.worktrees.lock`), worktreePatienceMs, `Adding worktrees of ${repo}`, add);

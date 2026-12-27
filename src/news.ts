/**
 * "news": how the Orchestrator hears of things without the user asking. It runs as a background command of the
 * Orchestrator, whose end wakes it. It looks every few seconds, ends as soon as there is something new, and prints a
 * line for each. Each is told once: the state keeps what was told while it holds. It types into no session.
 */
import { setTimeout as delay } from 'node:timers/promises';
import { needOf, needOfFinal, type Need } from './attention.ts';
import * as herdr from './herdr.ts';
import { finalKey, finalNews, finalsDone, finalsDue, readTipsFromFiles, tabNameOf, type FinalDue } from './final.ts';
import { planFor } from './reopen.ts';
import { impactsDue } from './impact.ts';
import { deslopMinutes, type Due } from './lifecycle.ts';
import { baselineProblems, dueNow, isStuck, nextKey } from './next.ts';
import { Refusal } from './refusal.ts';
import { tabName } from './sessions.ts';
import { findFeatureFolder, isAlive, readState, updateState, type AgentRole, type Session, type State, type Ticket } from './state.ts';

const lookEveryMs = 3000;

interface Item {
  key: string;
  line: string;
  /** It holds, so that what was told of it stays told, and is no news now. */
  quiet?: boolean;
}

interface Seen {
  items: Item[];
  /** The terminals that Herdr could not be asked about, whose news is neither new nor over. */
  unknown: string[];
}

/** What the Orchestrator is to do about it. */
function toDo(role: AgentRole, { kind }: Need, resent: boolean): string {
  const bySelf = role === 'deslop' && (kind === 'failed' || kind === 'ended' || kind === 'finished');
  return bySelf || (kind === 'lost' && !resent) ? 'Run "next".' : 'Tell the user.';
}

/** What may need somebody about a session, as `needs` finds it, which is returned. */
function needNews(
  folder: string,
  state: State,
  { name, tab, about }: { name: string; tab: string; about: string },
  role: AgentRole,
  session: Session,
  needs: () => Need | null,
  seen: Seen,
): Need | null {
  let need: Need | null;
  try {
    need = needs();
  } catch {
    seen.unknown.push(session.terminal!);
    return null;
  }
  // A short silence is nothing, and while the Build is paused sessions are to be quiet.
  if (need?.kind === 'ended' && role !== 'deslop' && planFor(session)) {
    // It is nothing for the user. Nothing is opened while the Build is paused or a document is not approved.
    const quiet = state.nexts.some(isAlive) || Boolean(state.paused) || baselineProblems(folder, state).length > 0;
    const line = `${name}: "next" has something to do, to open the session in the tab "${tab}" again. Run "next".`;
    seen.items.push({ key: `${session.terminal} ended`, line, quiet });
  } else if (need && !(need.kind === 'idle' && (!need.long || state.paused))) {
    const resent = Boolean(session.resent);
    seen.items.push({
      key: `${session.terminal} ${need.kind}${need.kind === 'lost' && resent ? ' again' : ''}`,
      line: `${about} ${need.text}. ${toDo(role, need, resent)}`,
    });
  }
  return need;
}

function sessionNews(folder: string, state: State, ticket: Ticket, role: AgentRole, seen: Seen): void {
  const session = ticket.sessions[role]!;
  const { name } = ticket;
  const tab = tabName(name, role);
  const about = `${name}: its session in the tab "${tab}"`;
  const need = needNews(folder, state, { name, tab, about }, role, session, () => needOf(ticket, role), seen);
  const { deslop } = ticket;
  const atPrompt = need?.kind === 'prompt' || need?.kind === 'trust' || need?.kind === 'question';
  if (role !== 'deslop' || state.paused || atPrompt || ticket.state !== 'running' || ticket.step !== 'deslop' || deslop?.outcome !== null) return;
  if (Date.now() - Date.parse(deslop.startedAt) > deslopMinutes * 60_000) {
    seen.items.push({ key: `${session.terminal} overtime`, line: `${about} has run for more than ${deslopMinutes} minutes. Run "next".` });
  }
}

/** Whether a session that the pause could not interrupt yet can be interrupted now. */
const canBeInterrupted = (sessions: Session[]) =>
  sessions.some((session) => {
    if (typeof session.pause !== 'object' || !session.terminal) return false;
    try {
      return herdr.standingOf(session.terminal)?.how === 'working';
    } catch {
      return false;
    }
  });

const what: Partial<Record<Due['kind'], string>> = {
  open: 'start a session',
  checks: 'run the checks',
  merge: 'merge',
  send: 'send its Implementer what is to be fixed',
  review: 'ask its Reviewer to read again',
  resume: 'tell its Implementer the answer',
  'carry-on': 'tell its sessions to go on',
  close: 'close its tabs',
  halt: 'interrupt its tabs',
  pause: 'interrupt its tabs',
  putback: 'put its worktree back',
};

const finalWhat: Record<FinalDue['kind'], string> = {
  open: 'start its final Reviewer',
  ask: 'ask its final Reviewer to read again',
  close: 'close its final review tab',
  pause: 'interrupt its final Reviewer',
};

/** The Impact checks that wait, which "next" prints. */
function impactNews(folder: string, state: State): Item[] {
  const due = impactsDue(state);
  if (due.length === 0) return [];
  const quiet = state.nexts.some(isAlive) || Boolean(state.paused) || baselineProblems(folder, state).length > 0;
  return due.map(({ name, key }) => ({ key, line: `${name}: an Impact check is due. Run "next", which prints it.`, quiet }));
}

/** What "next" has to do while none runs, such as after a line that was lost. */
function nextNews(folder: string, state: State): Item[] {
  if (state.nexts.some(isAlive)) return [];
  const due = dueNow(folder, state).filter(({ kind, ticket }) => kind !== 'pause' || canBeInterrupted(Object.values(ticket.sessions)));
  const items = due.map((each) => ({
    key: nextKey(each),
    line: `${each.ticket.name}: "next" has something to do, to ${what[each.kind] ?? each.kind}. Run "next".`,
  }));
  for (const each of finalsDue(folder, state, baselineProblems(folder, state).length > 0, new Set())) {
    const { session } = state.finals.find((entry) => entry.repo === each.repo) ?? {};
    if (each.kind === 'pause' && !canBeInterrupted([session!])) continue;
    items.push({ key: finalKey(each), line: `${each.repo}: "next" has something to do, to ${finalWhat[each.kind]}. Run "next".` });
  }
  if (!state.paused) {
    for (const { name } of state.tickets.filter(isStuck)) {
      items.push({ key: `next blocker ${name}`, line: `${name}: "next" has something to do, to raise a Blocker. Run "next".` });
    }
  }
  return items;
}

const allMerged = ({ tickets }: State) => tickets.every((ticket) => ticket.state === 'merged');

function look(folder: string, state: State): Seen {
  const seen: Seen = { items: [], unknown: [] };
  if (state.paused) {
    seen.items.push({ key: `paused ${state.paused.at}`, line: 'The Build is paused. It goes on when the user says so, with "resume".' });
  }
  if (allMerged(state)) seen.items.push({ key: 'merged', line: 'Every Ticket is merged.' });
  for (const ticket of state.tickets) {
    for (const role of Object.keys(ticket.sessions) as AgentRole[]) sessionNews(folder, state, ticket, role, seen);
  }
  for (const entry of state.finals) {
    const tab = tabNameOf(entry.repo);
    const owner = { name: entry.repo, tab, about: `${entry.repo}: its final Reviewer in the tab "${tab}"` };
    if (entry.session) needNews(folder, state, owner, 'reviewer', entry.session, () => needOfFinal(entry), seen);
  }
  if (allMerged(state)) seen.items.push(...finalNews(folder, state));
  seen.items.push(...impactNews(folder, state), ...nextNews(folder, state));
  return seen;
}

/** What is told after this look: what still holds of what was told, and what is new. */
function toldAfter(told: string[], { items, unknown }: Seen) {
  const holds = new Set(items.map((item) => item.key));
  const kept = told.filter((key) => holds.has(key) || unknown.some((terminal) => key.startsWith(`${terminal} `)));
  const fresh = items.filter((item) => !item.quiet && !told.includes(item.key));
  return { fresh, told: [...kept, ...fresh.map((item) => item.key)] };
}

export async function news(given: string[]): Promise<number> {
  if (given.length > 0) throw new Refusal('"news" takes no arguments.');
  const folder = findFeatureFolder(process.cwd());
  // The one that looked until now ends by itself.
  await updateState(folder, (state) => {
    if (!state.build) throw new Refusal('The Build has not started. Start it with "build".');
    state.newsPid = process.pid;
  });
  readTipsFromFiles();
  for (;;) {
    const state = await readState(folder);
    if (state.newsPid !== process.pid) return 0;
    const seen = look(folder, state);
    const after = toldAfter(state.told, seen);
    // The lock is taken only when there is something to write.
    if (after.fresh.length > 0 || after.told.length !== state.told.length) {
      const fresh = await updateState(folder, (now) => {
        if (now.newsPid !== process.pid) return null;
        const latest = toldAfter(now.told, seen);
        now.told = latest.told;
        return latest.fresh;
      });
      if (!fresh) return 0;
      if (fresh.length > 0) {
        console.log(fresh.map((item) => item.line).join('\n'));
        return 0;
      }
    } else if (finalsDone(folder, state)) return 0;
    await delay(lookEveryMs);
  }
}

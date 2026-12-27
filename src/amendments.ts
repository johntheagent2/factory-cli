/**
 * Changing the Baseline to settle a Blocker: the draft, what it would change and whom it touches, its approval and its
 * rejection. And starting a Ticket over, when its work no longer fits.
 */
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { affectedTickets, applyBlockers, concerns, isAffected, nameKey, reachFurther, unsettled } from './blockers.ts';
import { endCommands } from './checks.ts';
import { blockerNumbered, renew, unstarted } from './commands.ts';
import * as herdr from './herdr.ts';
import { approvedFiles, commitNotes, documentKinds, documents, filesOf, fingerprintOf, isText, settle, type File } from './lifecycle.ts';
import { haltStopped, listed } from './next.ts';
import { worktreeOf } from './places.ts';
import { startedTerminals, terminalOf } from './reopen.ts';
import { Refusal } from './refusal.ts';
import {
  findFeatureFolder,
  isAlive,
  log,
  oneWorktreeAtATime,
  ticketOf,
  updateState,
  type Blocker,
  type DocumentKind,
  type State,
  type Ticket,
} from './state.ts';
import { designProblems, namedTexts, readBreakdown } from './tickets.ts';
import * as workspace from './workspace.ts';

const draftOf = (folder: string, number: number) => join(folder, 'drafts', `blocker-${number}`);

/** The open Blocker of this number. */
function openBlocker(state: State, number: string): Blocker {
  const blocker = blockerNumbered(state, number);
  if (!unsettled(blocker)) throw new Refusal(`Blocker ${blocker.number} is settled already: ${blocker.settled!.answer}`);
  return blocker;
}

function onlyNumber([number, ...rest]: string[], command: string): string {
  if (!number || rest.length > 0) throw new Refusal(`Give the number of one Blocker.\nUsage: ${command} <blocker>`);
  return number;
}

const noDraft = (number: number) => new Refusal(`No Amendment is drafted for Blocker ${number}. Start one with "draft-amendment ${number}".`);

/** Which Baseline is approved, as the fingerprints of its documents. */
const baselineOf = (state: State) => documentKinds.map((kind) => state.approvals[kind]!.fingerprint).join(' ');

/** Each file of each document, by its path. */
type Files = Map<string, Buffer>;

const byPath = (files: File[]): Files => new Map(files.map(({ path, content }) => [path, content]));

const approvedDocuments = (folder: string, commits: Record<DocumentKind, { commit: string }>): Files =>
  byPath(documentKinds.flatMap((kind) => approvedFiles(folder, kind, commits[kind].commit)));

const documentsIn = (root: string): Files => byPath(documentKinds.flatMap((kind) => filesOf(root, kind)));

const approvalsOf = (state: State) => state.approvals as Record<DocumentKind, { commit: string }>;

/** Equal as documents are, without the line endings that git changes. */
const same = (path: string, one: Buffer | undefined, other: Buffer | undefined) =>
  one === undefined || other === undefined ? one === other : fingerprintOf([{ path, content: one }]) === fingerprintOf([{ path, content: other }]);

const differing = (one: Files, other: Files) =>
  [...new Set([...one.keys(), ...other.keys()])].sort().filter((path) => !same(path, one.get(path), other.get(path)));

const textOf = (files: Files, path: string) => files.get(path)?.toString('utf8') ?? '';

const ticketFile = (name: string) => `docs/issues/${name}.md`;

const hasBegun = (ticket: Ticket) => Object.keys(ticket.sessions).length > 0;

export async function draftAmendment(args: string[]): Promise<number> {
  const number = onlyNumber(args, 'draft-amendment');
  const folder = findFeatureFolder(process.cwd());
  const said = await updateState(folder, (state) => {
    const blocker = openBlocker(state, number);
    const root = draftOf(folder, blocker.number);
    if (blocker.draft && existsSync(root)) return `The draft of Blocker ${blocker.number} is in ${join(root, 'docs')}. Nothing changed.`;
    rmSync(root, { recursive: true, force: true });
    for (const [path, content] of approvedDocuments(folder, approvalsOf(state))) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), content);
    }
    const base = Object.fromEntries(
      documentKinds.map((kind) => {
        const { commit, fingerprint } = state.approvals[kind]!;
        return [kind, { commit, fingerprint }];
      }),
    ) as Record<DocumentKind, { commit: string; fingerprint: string }>;
    blocker.draft = { base, seen: baselineOf(state), proposed: null, added: blocker.draft?.added ?? [] };
    log(state, `draft-amendment ${blocker.number}`);
    return `The documents are copied to ${join(root, 'docs')}. Change them there, then run "propose-amendment ${blocker.number}".`;
  });
  console.log(said);
  return 0;
}

/**
 * What another Amendment, or an approval, changed since the draft was made, which the draft would take back. Nothing
 * once the draft has each such file anew and the difference has been told.
 */
function overtaken(folder: string, state: State, blocker: Blocker, draft: Files): string[] {
  const { base, seen } = blocker.draft!;
  const copied = approvedDocuments(folder, base);
  const approved = approvedDocuments(folder, approvalsOf(state));
  const moved = differing(copied, approved).filter((path) => !same(path, draft.get(path), approved.get(path)));
  const untouched = moved.filter((path) => same(path, draft.get(path), copied.get(path)));
  if (moved.length === 0 || (untouched.length === 0 && seen === baselineOf(state))) return [];
  const root = draftOf(folder, blocker.number);
  return [
    `The Baseline was amended since the draft was made. Bring what differs into the draft, in ${join(root, 'docs')}, then run "propose-amendment ${blocker.number}" again:`,
    ...differing(copied, approved).map((path) => {
      const kind = documentKinds.find((each) => documents[each].belongs(path))!;
      return `${path}, now as in commit ${state.approvals[kind]!.commit.slice(0, 10)}: git -C "${folder}" diff ${base[kind].commit.slice(0, 10)} ${state.approvals[kind]!.commit.slice(0, 10)} -- ${path}`;
    }),
  ];
}

/**
 * The Tickets of the Build whose files are gone, and those changed ones that may not be: a Ticket stays, and `fixed` says
 * which of them stay as they are.
 */
function keptProblems(
  state: State,
  read: { name: string }[],
  changed: string[],
  fixed: (ticket: Ticket) => boolean,
  refusal: { fixed: (ticket: Ticket, how: 'changes' | 'removes or renames') => string; gone: (ticket: Ticket) => string },
): string[] {
  // A fix Ticket is in the state only, so the breakdown does not name it.
  return state.tickets
    .filter((ticket) => !ticket.fix)
    .flatMap((ticket) => {
      const gone = !read.some((each) => each.name === ticket.name);
      if (fixed(ticket) && (gone || changed.includes(ticketFile(ticket.name)))) {
        return [refusal.fixed(ticket, gone ? 'removes or renames' : 'changes')];
      }
      return gone ? [refusal.gone(ticket)] : [];
    });
}

const isMerging = (ticket: Ticket) => ticket.state === 'merged' || Boolean(ticket.merge);

/**
 * Why the breakdown as it is on disk cannot take the place of the approved one while the Build runs. A Ticket that has
 * begun stays as it is, as nobody would tell its Implementer of a change.
 */
export function rebuildProblems(folder: string, state: State): string[] {
  const now = documentsIn(folder);
  const changed = differing(approvedDocuments(folder, approvalsOf(state)), now);
  const read = [...now.keys()].filter(documents.breakdown.belongs).map((path) => ({ name: path.slice('docs/issues/'.length, -'.md'.length) }));
  const back = (ticket: Ticket) => `A Ticket stays: put ${ticketFile(ticket.name)} back.`;
  return keptProblems(state, read, changed, (ticket) => hasBegun(ticket) || isMerging(ticket), {
    fixed: (ticket, how) =>
      `The breakdown ${how} the Ticket ${ticket.name}, which has begun or is merged: put ${ticketFile(ticket.name)} back. Such a change goes through an Amendment, once a Blocker is open.`,
    gone: (ticket) => `The breakdown removes or renames the Ticket ${ticket.name}. ${back(ticket)}`,
  });
}

/** Takes over the Tickets of a Baseline that was approved during the Build, and gives each the state it is now in. */
export function takeTickets(state: State, tickets: ReturnType<typeof readBreakdown>['tickets']): void {
  readAgain(state, tickets);
  applyBlockers(state);
  settle(state.tickets);
}

/** Checks the draft against the Baseline and the Tickets as they are, and names everything that is wrong with it. */
function checkDraft(folder: string, state: State, draft: Files) {
  const approved = approvedDocuments(folder, approvalsOf(state));
  const changed = differing(approved, draft);
  const problems: string[] = [];
  for (const kind of documentKinds) {
    const { present, place } = documents[kind];
    if (!present([...draft.keys()].filter(documents[kind].belongs))) problems.push(`There is no ${place} in the draft.`);
  }
  const design = textOf(draft, 'docs/design.md');
  if (draft.has('docs/design.md')) problems.push(...designProblems(design));
  const files = [...draft.keys()].filter(documents.breakdown.belongs).map((path) => ({
    name: path.slice('docs/issues/'.length, -'.md'.length),
    markdown: textOf(draft, path),
  }));
  const read = readBreakdown({ tickets: files, spec: textOf(draft, 'docs/spec.md'), design, repos: state.repos, folder });
  problems.push(...read.problems);
  problems.push(
    ...keptProblems(state, read.tickets, changed, isMerging, {
      fixed: (ticket, how) =>
        how === 'changes'
          ? `The draft changes the Ticket ${ticket.name}, whose work is merged or being merged. Put its file back, and add a new Ticket that repairs the work.`
          : `The draft removes or renames the Ticket ${ticket.name}. A Ticket stays: put ${ticketFile(ticket.name)} back.`,
      gone: (ticket) => `The draft removes or renames the Ticket ${ticket.name}. A Ticket stays: put ${ticketFile(ticket.name)} back.`,
    }),
  );
  for (const ticket of state.tickets.filter((each) => !each.fix && !isMerging(each) && hasBegun(each))) {
    const now = read.tickets.find((each) => each.name === ticket.name);
    if (now?.repo && now.repo !== ticket.repo) {
      problems.push(`The draft moves the Ticket ${ticket.name}, which has begun, to another repo. Add a new Ticket instead.`);
    }
  }
  if (changed.length === 0) problems.push('The draft changes nothing. A Blocker that needs no change is settled with "answer".');

  const before = namedTexts(textOf(approved, 'docs/spec.md'), textOf(approved, 'docs/design.md'));
  const after = namedTexts(textOf(draft, 'docs/spec.md'), design);
  const names = new Set([...new Set([...before.keys(), ...after.keys()])].filter((name) => before.get(name) !== after.get(name)));
  return { approved, changed, problems, names, tickets: read.tickets };
}

const refuseWith = (what: string, problems: string[]) => new Refusal(`${what}:\n${listed(problems)}`);

/** The difference of the changed files, as the user is to see it. */
function differenceOf(folder: string, state: State, number: number, approved: Files, draft: Files, changed: string[]): string[] {
  return changed.map((path) => {
    const content = draft.get(path);
    if (!approved.has(path)) {
      const text = isText(content!) ? content!.toString('utf8').replace(/\r?\n$/, '').split(/\r?\n/).map((line) => `+${line}`).join('\n') : '(not text)';
      return `===== added: ${path}\n${text}`;
    }
    const kind = documentKinds.find((each) => documents[each].belongs(path))!;
    const diff = workspace.changesIn(folder, draftOf(folder, number), state.approvals[kind]!.commit, path);
    return `===== ${content === undefined ? 'removed' : 'changed'}: ${path}\n${diff}`;
  });
}

/** Takes what the draft added to the affected Tickets out again, and lets go those that nothing else keeps. */
function withdraw(state: State, blocker: Blocker, keep: string[]): void {
  const gone = (blocker.draft?.added ?? []).filter((name) => !keep.includes(name));
  blocker.affected = blocker.affected.filter(({ ticket }) => !gone.includes(ticket));
  applyBlockers(state);
  for (const ticket of state.tickets) {
    // One that had not begun has nothing to be told. One that had is told to go on.
    if (gone.includes(ticket.name) && !hasBegun(ticket)) ticket.untold = ticket.untold.filter((number) => number !== blocker.number);
  }
}

export async function proposeAmendment(args: string[]): Promise<number> {
  const number = onlyNumber(args, 'propose-amendment');
  const folder = findFeatureFolder(process.cwd());
  const outcome = await updateState(folder, (state) => {
    const blocker = openBlocker(state, number);
    if (!blocker.draft) throw noDraft(blocker.number);
    const draft = documentsIn(draftOf(folder, blocker.number));
    const behind = overtaken(folder, state, blocker, draft);
    if (behind.length > 0) {
      // Recorded, so that it is told once for a draft that then has the other change in it.
      blocker.draft.seen = baselineOf(state);
      return { refused: behind };
    }
    const { approved, changed, problems, names } = checkDraft(folder, state, draft);
    if (problems.length > 0) throw refuseWith('The Amendment is not proposed', problems);

    const amendedTickets = state.tickets.filter((ticket) => changed.includes(ticketFile(ticket.name))).map((ticket) => ticket.name);
    const touched = affectedTickets(state.tickets, blocker.ticket, [...names], amendedTickets);
    // What the Blocker affects without the draft stays as it is.
    const own = blocker.affected.filter(({ ticket }) => !blocker.draft!.added.includes(ticket));
    const added = touched.filter(({ ticket }) => !isAffected(own, ticket));
    withdraw(state, blocker, added.map(({ ticket }) => ticket));
    blocker.affected = [...own, ...added];
    blocker.draft.added = added.map(({ ticket }) => ticket);
    const fingerprint = fingerprintOf([...draft].map(([path, content]) => ({ path, content })));
    blocker.draft.proposed = { fingerprint, baseline: baselineOf(state) };
    applyBlockers(state);
    settle(state.tickets);
    const stopped = state.tickets.filter((each) => each.state === 'stopped' && each.interrupt && concerns(blocker, each.name));
    for (const each of stopped) each.interrupt = { pid: process.pid };
    log(state, `propose-amendment ${blocker.number}: ${fingerprint}`);

    const declares = (ticket: Ticket) => [...ticket.provides, ...ticket.uses].some((name) => names.has(nameKey(name)));
    return {
      stopped: stopped.map((each) => each.name),
      said: [
        ...differenceOf(folder, state, blocker.number, approved, draft, changed),
        '===== Tickets that wait for this Blocker',
        ...state.tickets
          .filter((each) => concerns(blocker, each.name) && each.state !== 'merged')
          .map((each) => `${each.name}: ${each.state}`),
        ...state.tickets
          .filter((each) => (each.state === 'merged' || each.merge) && declares(each))
          .map(
            (each) =>
              `${each.name} is merged or being merged, and declares something the draft changes. If the change makes its work wrong, the draft needs a new Ticket that repairs it.`,
          ),
        `===== Fingerprint: ${fingerprint}`,
        `Show the user the difference. They approve it with: approve amendment ${blocker.number} ${fingerprint} '<their answer>'. Or drop it with "reject-amendment ${blocker.number}".`,
      ],
    };
  });
  if ('refused' in outcome) throw new Refusal(outcome.refused!.join('\n  '));
  // Stopped by now, so that the guard refuses while their tabs are interrupted.
  await haltStopped(folder, outcome.stopped);
  console.log(outcome.said.join('\n'));
  return 0;
}

export async function rejectAmendment(args: string[]): Promise<number> {
  const number = onlyNumber(args, 'reject-amendment');
  const folder = findFeatureFolder(process.cwd());
  const settled = await updateState(folder, (state) => {
    const blocker = openBlocker(state, number);
    if (!blocker.draft) throw noDraft(blocker.number);
    withdraw(state, blocker, []);
    blocker.draft = null;
    settle(state.tickets);
    log(state, `reject-amendment ${blocker.number}`);
    return blocker.number;
  });
  rmSync(draftOf(folder, settled), { recursive: true, force: true });
  console.log(`The draft is dropped, and Blocker ${settled} stays open. Run "next".`);
  return 0;
}

/**
 * Writes the changed documents and commits them. Done again after a command that was ended, it finds them written or
 * committed already.
 */
function commitDocuments(folder: string, draft: Files, changed: string[], message: string): string {
  for (const path of changed) {
    const content = draft.get(path);
    if (content === undefined) rmSync(join(folder, path), { force: true });
    else {
      mkdirSync(dirname(join(folder, path)), { recursive: true });
      writeFileSync(join(folder, path), content);
    }
  }
  return workspace.commitOnly(
    folder,
    documentKinds.flatMap((kind) => documents[kind].roots),
    (path) => documentKinds.some((kind) => documents[kind].belongs(path)),
    [...documentsIn(folder).keys()],
    message,
  );
}

/** Takes over the Tickets as the breakdown now reads. Each keeps its state and work, and new ones are added. */
function readAgain(state: State, tickets: ReturnType<typeof readBreakdown>['tickets']): void {
  const fixes = state.tickets.filter((ticket) => ticket.fix);
  state.tickets = tickets.map((read) => {
    const ticket = state.tickets.find((each) => each.name === read.name);
    if (!ticket) return unstarted(read);
    const { title, dependencies, provides, uses } = read;
    return Object.assign(ticket, { title, repo: read.repo!, dependencies, provides, uses });
  });
  state.tickets.push(...fixes);
  // A Ticket that is new, or declares or depends on other things, may fall under a Blocker that is still open.
  for (const blocker of state.blockers.filter(unsettled)) {
    reachFurther(state.tickets, blocker);
  }
  // What depends on one that has not merged waits for it.
  const merged = new Set(state.tickets.filter((each) => each.state === 'merged').map((each) => each.name));
  for (const ticket of state.tickets) {
    if (ticket.state === 'ready' && !ticket.dependencies.every((name) => merged.has(name))) ticket.state = 'waiting';
  }
}

export async function approveAmendment([number, given, text, ...rest]: string[]): Promise<number> {
  const usage = 'approve amendment <blocker> <fingerprint> "<answer>"';
  const answer = text?.trim();
  if (!number || !given || !answer || rest.length > 0) {
    throw new Refusal(`Give the number of the Blocker, the fingerprint that "propose-amendment" printed, and the answer, in quotes.\nUsage: ${usage}`);
  }
  const folder = findFeatureFolder(process.cwd());
  const { done, stopped } = await updateState(folder, (state) => {
    const blocker = openBlocker(state, number);
    if (!blocker.draft) throw noDraft(blocker.number);
    const draft = documentsIn(draftOf(folder, blocker.number));
    const fingerprint = fingerprintOf([...draft].map(([path, content]) => ({ path, content })));
    const { proposed } = blocker.draft;
    const again = `Run "propose-amendment ${blocker.number}" again, and have the user approve what it prints.`;
    if (!proposed || proposed.fingerprint !== given || fingerprint !== given) {
      throw new Refusal(`The draft is not what was proposed as ${given}. ${again}`);
    }
    if (proposed.baseline !== baselineOf(state)) throw new Refusal(`The Baseline was amended since the draft was proposed. ${again}`);
    const { approved, changed, problems, tickets } = checkDraft(folder, state, draft);
    // A document that is neither as approved nor as drafted was changed by somebody, which this would overwrite.
    const current = documentsIn(folder);
    problems.push(
      ...differing(approved, current)
        .filter((path) => !same(path, current.get(path), draft.get(path)))
        .map((path) => `${path} is not as it was approved. Put it back, or approve it, and then ${again}`),
    );
    if (problems.length > 0) throw refuseWith('The Amendment is not approved', problems);

    commitNotes(folder, state.feature);
    const commit = commitDocuments(folder, draft, changed, `Feature ${state.feature}: Amendment for Blocker ${blocker.number}`);
    const fingerprints: Partial<Record<DocumentKind, string>> = {};
    for (const kind of documentKinds) {
      const held = approvedFiles(folder, kind, commit);
      fingerprints[kind] = fingerprintOf(held);
      const drafted = [...draft].filter(([path]) => documents[kind].belongs(path)).map(([path, content]) => ({ path, content }));
      if (fingerprints[kind] !== fingerprintOf(drafted.sort((a, b) => (a.path < b.path ? -1 : 1)))) {
        throw new Refusal(`The commit ${commit.slice(0, 10)} does not hold the ${documents[kind].title} of the draft. ${again}`);
      }
      state.approvals[kind] = {
        commit,
        fingerprint: fingerprints[kind]!,
        restsOn: Object.fromEntries(documents[kind].restsOn.map((under) => [under, fingerprints[under]!])),
        at: new Date().toISOString(),
      };
    }

    blocker.settled = { how: 'amendment', answer, at: new Date().toISOString(), changed };
    blocker.draft = null;
    renew(state, blocker);
    takeTickets(state, tickets);
    const stopped = state.tickets.filter((each) => each.state === 'stopped' && each.interrupt?.pid === null).map((each) => each.name);
    for (const each of state.tickets) if (stopped.includes(each.name)) each.interrupt = { pid: process.pid };
    log(state, `approve amendment ${blocker.number}: ${given} at ${commit}: ${answer}`);
    return { done: { number: blocker.number, commit, changed }, stopped };
  });
  // Only now that the state says it is settled: until then, running the command again needs the draft.
  rmSync(draftOf(folder, done.number), { recursive: true, force: true });
  await haltStopped(folder, stopped);
  console.log(`The Amendment for Blocker ${done.number} is approved, as of commit ${done.commit.slice(0, 10)}:\n${listed(done.changed)}`);
  console.log('Run "next": it tells the Implementers who waited what changed, as places are free.');
  return 0;
}

/**
 * Closes the tabs of all sessions of the Ticket, and throws with none closed when one of them cannot be, as nothing may
 * work in the worktree while its work is moved.
 */
function closeTabs(state: State, ticket: Ticket): void {
  const started = new Set(startedTerminals(state));
  const open = Object.values(ticket.sessions).flatMap((session) => {
    if (session.closed) return [];
    // A command that was ended may have started the session without recording it.
    const terminal = terminalOf(session);
    if (!terminal) return [];
    started.add(terminal);
    return [{ id: session.tab, terminal }];
  });
  const tabs = open.flatMap((session) => {
    const tab = herdr.tabOf(session);
    if (!tab) {
      if (herdr.standingOf(session.terminal)?.how !== 'ended') throw new Error(`no tab shows the terminal ${session.terminal}, which still runs.`);
      return [];
    }
    if (!tab.terminals.every((each) => started.has(each.terminal))) {
      throw new Error('its tab holds a terminal that the script did not start. Move that one elsewhere.');
    }
    return [tab.id];
  });
  for (const tab of new Set(tabs)) herdr.closeTab(tab);
}

export async function startOver([name, ...rest]: string[]): Promise<number> {
  if (!name || rest.length > 0) throw new Refusal('Give the name of one Ticket.\nUsage: start-over <ticket>');
  const folder = findFeatureFolder(process.cwd());
  const claimed = await updateState(folder, (state) => {
    const ticket = ticketOf(state, name);
    const waits = ['ready', 'waiting'].includes(ticket.state) && hasBegun(ticket);
    if ((ticket.state !== 'paused' && ticket.state !== 'stopped' && !waits) || ticket.merge) {
      throw new Refusal(
        `${name} is ${ticket.state}. Only a Paused or Stopped Ticket, or one that has begun and waits to go on, is started over.`,
      );
    }
    // A Ticket that is being halted is marked by its interrupt.
    const holder = [ticket.job?.pid, ticket.interrupt?.pid].find((pid) => pid && isAlive(pid));
    if (holder) throw new Refusal(`Another command has ${name} in hand, as process ${holder}. Run this again once it ends.`);
    const command = ticket.job?.command;
    ticket.job = { kind: 'restart', pid: process.pid, ...(command && { command }) };
    return { state, ticket: structuredClone(ticket) };
  });
  const release = () =>
    updateState(folder, (state) => {
      const ticket = state.tickets.find((each) => each.name === name)!;
      if (ticket.job?.kind === 'restart' && ticket.job.pid === process.pid) ticket.job = null;
    });

  const { state, ticket } = claimed;
  let earlier: string | null;
  try {
    try {
      closeTabs(state, ticket);
    } catch (error) {
      throw new Refusal(`${name} is not started over, and nothing is changed, as a tab of it cannot be closed: ${(error as Error).message}`);
    }
    if (ticket.job?.command) endCommands(ticket.job.command);
    const clonePath = join(folder, ticket.repo);
    const branch = workspace.ticketBranchOf(state.feature, name);
    earlier = workspace.keepEarlier(clonePath, worktreeOf(folder, name), branch);
    await oneWorktreeAtATime(folder, ticket.repo, () => workspace.dropWorktree(clonePath, worktreeOf(folder, name), branch));
  } catch (error) {
    await release();
    throw error;
  }

  await updateState(folder, (now) => {
    const current = now.tickets.find((each) => each.name === name)!;
    const halted = current.state === 'paused' || current.state === 'stopped';
    Object.assign(current, {
      // A new one, not started yet. It still counts as begun, so that a Blocker keeps the Ticket Stopped.
      sessions: { implementer: { id: randomUUID(), terminal: null, tab: null, closed: false } },
      step: halted ? 'build' : null,
      job: null,
      // It is deslopped again after its next report.
      deslop: null,
      // It has no review, and gets a new Reviewer.
      review: null,
      report: null,
      failure: null,
      checked: null,
      interrupt: null,
      sentBack: null,
      attempts: 0,
      // The new session knows none of the answers its earlier one was told.
      untold: now.blockers.filter((blocker) => concerns(blocker, name)).map((blocker) => blocker.number),
    });
    log(now, `start-over ${name}: its earlier work is on ${earlier ?? 'no branch, as there was none'}`);
  });
  console.log(
    earlier
      ? `${name} starts over. Its earlier work is on the branch ${earlier} of ${ticket.repo}, without the files that git ignores.`
      : `${name} starts over. It had no work to keep.`,
  );
  console.log('Run "next". A Ticket that waits for a Blocker starts once that is settled.');
  return 0;
}

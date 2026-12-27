/**
 * The Impact check: before a Ticket merges while a Blocker that names something is open, a read-only agent reads its diff
 * for a use of what is in question that the Ticket does not declare. The Orchestrator starts it, and records here what it
 * answers.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyBlockers, concerns, reachFurther, unsettled } from './blockers.ts';
import { blockerNumbered } from './commands.ts';
import { haltStopped } from './next.ts';
import { plugin, reportsOf, worktreeOf } from './places.ts';
import { Refusal } from './refusal.ts';
import { findFeatureFolder, log, updateState, type Blocker, type State, type Ticket } from './state.ts';
import * as workspace from './workspace.ts';

/**
 * Names the content of a diff, so that two are told apart by what they change: without the line numbers and object ids,
 * which change as the branch it is against moves. Of a binary file the ids are all there is to tell one content from
 * another, so they stay. Carried over from the factory.
 */
export function diffIdOf(diff: string): string {
  const normalized = diff
    .split(/^(?=diff --git )/m)
    .filter(Boolean)
    .map((section) => {
      const binary = /^(Binary files |GIT binary patch)/m.test(section);
      return section
        .split('\n')
        .filter((line) => binary || !line.startsWith('index '))
        .map((line) => (line.startsWith('@@ ') ? '@@' : line))
        .join('\n');
    });
  return createHash('sha256').update(normalized.join(''), 'latin1').digest('hex');
}

/** The diff id of what `commit` holds beyond `base`, read byte for byte. */
export const diffIdBetween = (clonePath: string, base: string, commit: string) =>
  diffIdOf(workspace.diffBetween(clonePath, base, commit).toString('latin1'));

const idOf = (ticket: Ticket) => ticket.checked!.diff.slice(0, 12);

/**
 * The Blockers for which the Ticket needs a verdict before it merges: those that are open, name something, do not have it
 * waiting already and have not found its diff, as it is now, not affected. None for a merge that is claimed, which
 * completes.
 */
export function unreadFor(blockers: Blocker[], ticket: Ticket): Blocker[] {
  if (ticket.state !== 'running' || ticket.step !== 'merge' || ticket.merge || !ticket.checked) return [];
  return blockers.filter(
    (blocker) =>
      unsettled(blocker) &&
      blocker.inQuestion.length > 0 &&
      !concerns(blocker, ticket.name) &&
      !blocker.cleared?.some((each) => each.ticket === ticket.name && each.diff === ticket.checked!.diff),
  );
}

const numbersOf = (blockers: Blocker[]) => blockers.map((blocker) => blocker.number).join(' and ');

/** What a Ticket that waits for the check waits for, or null. */
export function impactWaitOf(blockers: Blocker[], ticket: Ticket): string | null {
  const unread = unreadFor(blockers, ticket);
  return unread.length > 0 ? `an Impact check for Blocker ${numbersOf(unread)}` : null;
}

const verdicts = ['affected', 'not-affected', 'unclear'] as const;
type Verdict = (typeof verdicts)[number];

const commandOf = (ticket: string, id: string) =>
  `node "${join(plugin, 'src/factory.ts')}" impact ${ticket} ${id} <blocker> <affected|not-affected|unclear> '<reason>'`;

/** The question about one Ticket, with all the Blockers it needs a verdict on. */
function questionOf(folder: string, state: State, ticket: Ticket, blockers: Blocker[], diff: string): string {
  const docs = join(folder, 'docs');
  return [
    `# Impact check ${idOf(ticket)} of the Ticket ${ticket.name}`,
    [
      `The diff of the Ticket against the integration branch, whole: ${diff}`,
      `The work of the Ticket, to read around the diff: ${worktreeOf(folder, ticket.name)}`,
      `Spec: ${join(docs, 'spec.md')}`,
      `Design: ${join(docs, 'design.md')}`,
      `Ticket: ${join(docs, 'issues', `${ticket.name}.md`)}`,
    ].join('\n'),
    ...blockers.flatMap((blocker) => [
      `## Blocker ${blocker.number}, raised by ${blocker.ticket}`,
      `### Problem\n\n${blocker.problem}`,
      `### Evidence\n\n${blocker.evidence}`,
      `### Contracts and stories in question, which may therefore change\n\n${blocker.inQuestion.join(', ')}`,
      `### Options\n\n${blocker.options.map(({ title, text }) => `#### ${title}\n\n${text}`).join('\n\n')}`,
    ]),
  ].join('\n\n');
}

/** The Tickets that wait for a check, each with the key by which the news of it is told once for each check id. */
export const impactsDue = (state: State) =>
  state.tickets
    .filter((ticket) => unreadFor(state.blockers, ticket).length > 0)
    .map((ticket) => ({ name: ticket.name, key: `impact ${ticket.name} ${idOf(ticket)}` }));

/**
 * Writes the diff and the question of each check that is due into the report folder of its Ticket, and returns what the
 * Orchestrator is told of them.
 */
export function writeImpactChecks(folder: string, state: State): string[] {
  return state.tickets.flatMap((ticket) => {
    const blockers = unreadFor(state.blockers, ticket);
    if (blockers.length === 0) return [];
    const reports = reportsOf(folder, ticket.name);
    const id = idOf(ticket);
    const diff = join(reports, `impact-${id}.diff`);
    const question = join(reports, `impact-${id}.md`);
    const { base, commit } = ticket.checked!;
    mkdirSync(reports, { recursive: true });
    writeFileSync(diff, workspace.diffBetween(join(folder, ticket.repo), base, commit));
    writeFileSync(question, `${questionOf(folder, state, ticket, blockers, diff)}\n`);
    return [
      `${ticket.name}: an Impact check is due for Blocker ${numbersOf(blockers)}. Start a "factory:impact" subagent with this path as its whole message: ${question}`,
      `${ticket.name}: then record its verdict on each Blocker: ${commandOf(ticket.name, id)}`,
    ];
  });
}

export async function impact([name, id, number, verdict, given, ...rest]: string[]): Promise<number> {
  const usage = "impact <ticket> <check id> <blocker> <affected|not-affected|unclear> '<reason>'";
  const reason = given?.trim();
  if (!name || !id || !number || !reason || rest.length > 0 || !verdicts.includes(verdict as Verdict)) {
    throw new Refusal(`Give the Ticket, the id of the check, the Blocker, the verdict and the reason, in quotes.\nUsage: ${usage}`);
  }
  const folder = findFeatureFolder(process.cwd());
  const { said, stopped } = await updateState(folder, (state) => {
    const ticket = state.tickets.find((each) => each.name === name);
    if (!ticket) throw new Refusal(`The Build has no Ticket "${name}".`);
    const blocker = blockerNumbered(state, number);
    const needless = (why: string) => ({ said: `${why}, so it needs no verdict. Nothing is recorded. Run "next".`, stopped: [] as string[] });
    if (!unsettled(blocker)) return needless(`Blocker ${blocker.number} is settled`);
    if (blocker.inQuestion.length === 0) return needless(`Blocker ${blocker.number} names no Contract or story`);
    // A stopped one keeps its Step and what was checked, so that the verdicts of its other Blockers still count.
    if (ticket.step !== 'merge' || ticket.merge || !ticket.checked || idOf(ticket) !== id) {
      throw new Refusal(
        `The check ${id} of ${name} is out of date: its diff has changed since, or it does not wait to merge. Nothing is recorded. Run "next", which says whether a check is due, and have the new one read.`,
      );
    }
    // What is found of it already stands.
    if (verdict === 'not-affected' && concerns(blocker, name)) return needless(`${name} waits for Blocker ${blocker.number} already`);
    const { diff } = ticket.checked;
    blocker.cleared = (blocker.cleared ?? []).filter((each) => each.ticket !== name || each.diff !== diff);
    log(state, `impact ${name} ${id} ${blocker.number} ${verdict}: ${reason}`);
    if (verdict === 'not-affected') {
      blocker.cleared.push({ ticket: name, diff });
      return { said: `${name}: found not affected by Blocker ${blocker.number}. Run "next".`, stopped: [] };
    }
    const found = { ticket: name, why: 'impact' as const, verdict: verdict as 'affected' | 'unclear', reason };
    blocker.affected = [...blocker.affected.filter((each) => each.ticket !== name), found];
    // What a drafted Amendment added as well is not let go of with it.
    if (blocker.draft) blocker.draft.added = blocker.draft.added.filter((each) => each !== name);
    reachFurther(state.tickets, blocker);
    applyBlockers(state);
    const halting = state.tickets.filter((each) => each.state === 'stopped' && each.interrupt?.pid === null);
    for (const each of halting) each.interrupt = { pid: process.pid };
    return {
      said: `${name}: ${ticket.state}, as Blocker ${blocker.number} ${verdict === 'affected' ? 'affects it' : 'may affect it'}. Run "next".`,
      stopped: halting.map((each) => each.name),
    };
  });
  await haltStopped(folder, stopped);
  console.log(said);
  return 0;
}

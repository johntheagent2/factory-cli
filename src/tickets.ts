/** Reading Ticket files strictly, and the design's Contracts. Carried over from the factory. */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { nameKey } from './blockers.ts';
import type { Repo } from './state.ts';

/** Each heading of this depth with the lines under it. A "#" in a code block is no heading. */
function sections(lines: string[], depth: number): { heading: string; lines: string[] }[] {
  const marks = '#'.repeat(depth);
  const found: { heading: string; lines: string[] }[] = [];
  let fence = '';
  let open = false;
  for (const line of lines) {
    const fenced = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (fenced && !fence) fence = fenced;
    else if (fenced && fenced.startsWith(fence)) fence = '';
    const heading = fence ? null : /^(#+)\s+(.*?)\s*$/.exec(line);
    if (heading && heading[1].length <= depth) {
      open = heading[1] === marks;
      if (open) found.push({ heading: heading[2], lines: [] });
    } else if (open) found.at(-1)!.lines.push(line);
  }
  return found;
}

/** The lines of the "##" section with this heading, in any case, or undefined when there is none. */
export const sectionOf = (markdown: string, heading: string) =>
  sections(markdown.split(/\r?\n/), 2).find((section) => section.heading.toLowerCase() === heading.toLowerCase())?.lines;

/** Why the design cannot be approved as it reads. */
export function designProblems(markdown: string): string[] {
  return ['Contracts', 'Breaking changes']
    .filter((heading) => !sectionOf(markdown, heading)?.join('').trim())
    .map((heading) => `docs/design.md needs a section "## ${heading}". Write "None" in it if there is nothing to list.`);
}

const slug = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export interface Ticket {
  name: string;
  title: string;
  /** The folder name of the repo it changes, or null when it names none that may change. */
  repo: string | null;
  dependencies: string[];
  provides: string[];
  uses: string[];
}

function checkName(name: string): void {
  if (!slug.test(name) || name === 'integration') {
    throw new Error(`Rename the Ticket file "${name}.md": use lowercase letters and digits separated by single hyphens, and not "integration".`);
  }
}

/** The value of the one line with this label, or null. Refuses what it cannot read, so that no line is ignored. */
function labelled(ticket: string, markdown: string, label: string, example: string): string | null {
  const like = new RegExp(`^\\s*(?:(?:[-*+>]|#+)\\s+)?(?:\\*\\*${label}\\*\\*|\\*{0,2}${label}\\s*(?::|$))`, 'i');
  const lines = markdown.split(/\r?\n/).filter((line) => like.test(line));
  if (lines.length === 0) return null;
  const how = `one line, like "**${label}:** ${example}"`;
  if (lines.length > 1) throw new Error(`Ticket ${ticket} has more than one "${label}" line. Keep ${how}.`);
  const line = new RegExp(`^\\s*(?:[-*+]\\s+)?\\*{0,2}${label}\\*{0,2}\\s*:\\*{0,2}(.*)$`, 'i').exec(lines[0]);
  if (!line) throw new Error(`Ticket ${ticket}: write "${lines[0].trim()}" as ${how}.`);
  return line[1].replace(/\*+\s*$/, '').trim();
}

/** The path of the repo that may change which the "Repo" line names. Every Ticket needs one. */
function repoOf(ticket: string, markdown: string, repos: Repo[]): string {
  const changing = repos.filter((repo) => repo.role === 'change').map((repo) => repo.name);
  const how = `Write "**Repo:** <name>" with a repo that may change: ${changing.join(', ') || 'none is confirmed yet'}.`;
  const value = labelled(ticket, markdown, 'Repo', changing[0] ?? '<name>');
  if (value === null) throw new Error(`Ticket ${ticket} has no "Repo" line. ${how}`);
  if (value === '') throw new Error(`Ticket ${ticket} has an empty "Repo" line. ${how}`);
  const found = repos.find((repo) => repo.name.toLowerCase() === value.toLowerCase());
  if (!found) throw new Error(`Ticket ${ticket} names the repo ${value}, which the Feature does not have. ${how}`);
  if (found.role === null) {
    throw new Error(`Ticket ${ticket} names the repo ${value}, which is not confirmed yet. Record it with "confirm-repo ${found.name}".`);
  }
  if (found.role !== 'change') throw new Error(`Ticket ${ticket} names the repo ${value}, which is only for reading. ${how}`);
  return found.name;
}

/** The names in the "Provides" or "Uses" line. */
function declared(ticket: string, markdown: string, label: 'Provides' | 'Uses'): string[] {
  const value = labelled(ticket, markdown, label, 'Parser, Story 12');
  if (value === null || /^none\.?$/i.test(value)) return [];
  const names = new Map<string, string>();
  for (const name of value.split(',').map((part) => part.trim())) {
    if (!name) {
      throw new Error(`Ticket ${ticket} has an empty entry in its "${label}" line. Write it like "**${label}:** Parser, Story 12", or "None".`);
    }
    if (!names.has(nameKey(name))) names.set(nameKey(name), name);
  }
  return [...names.values()];
}

/** The Tickets named in the "Blocked by" line. Refuses what it cannot read, so that no dependency is ignored. */
function dependenciesOf(ticket: string, markdown: string, names: string[]): string[] {
  const refuse = (why: string) =>
    new Error(`${why}. Write "**Blocked by:** 01, 02" with the numbers of Ticket files, or "None".`);
  const lines = markdown.split(/\r?\n/);
  const declared = lines.filter((line) => /^\s*(?:(?:[-*+>]|#+)\s+)?\**blocked by\b/i.test(line));
  if (declared.length === 0) return [];
  if (declared.length > 1) throw refuse(`Ticket ${ticket} has more than one "Blocked by" line`);
  const line = /^\s*(?:[-*+]\s+)?\*{0,2}blocked by\*{0,2}\s*:\*{0,2}(.*)$/i.exec(declared[0]);
  if (!line) throw refuse(`Ticket ${ticket}: "${declared[0].trim()}" is not one line with its value`);
  const next = (lines[lines.indexOf(declared[0]) + 1] ?? '').replace(/^\s*(?:[-*+]\s+)?/, '');
  if (/^#?\d/.test(next) || names.some((name) => next.startsWith(name))) {
    throw refuse(`Ticket ${ticket}: put everything it depends on in the "Blocked by" line itself, not in "${next}"`);
  }
  let value = line[1].replace(/\*+\s*$/, '').trim();
  for (let before = ''; before !== value; ) {
    before = value;
    value = value.replace(/\([^()]*\)/g, '');
  }
  if (/^none\b[^\d,;]*$/i.test(value) && !names.includes(value)) return [];
  const referenced = (reference: string): string => {
    if (!reference) throw refuse(`Ticket ${ticket} has an empty reference in its "Blocked by" line`);
    if (names.includes(reference)) return reference;
    // A title may follow the number. A further number in an unmarked title could be a second reference, so it is refused.
    const numbered = /^#?(\d+)(?:\s*:[^;]*|(?![\w-])\D*)$/.exec(reference);
    const matches = numbered ? names.filter((name) => Number(/^\d+(?=-|$)/.exec(name)?.[0]) === Number(numbered[1])) : [];
    if (matches.length === 1) return matches[0];
    const found = matches.length === 0 ? 'no Ticket' : `several Tickets: ${matches.join(', ')}`;
    throw refuse(`Ticket ${ticket} depends on "${reference}", which matches ${found}`);
  };
  return [...new Set(value.split(',').map((part) => referenced(part.trim())))];
}

/** A cycle of dependencies as its path, or undefined. */
function cycleOf(tickets: Ticket[]): string | undefined {
  const dependencies = new Map(tickets.map((ticket) => [ticket.name, ticket.dependencies]));
  const acyclic = new Set<string>();
  function visit(name: string, path: string[]): string[] | undefined {
    if (path.includes(name)) return [...path.slice(path.indexOf(name)), name];
    if (acyclic.has(name)) return;
    for (const dependency of dependencies.get(name)!) {
      const cycle = visit(dependency, [...path, name]);
      if (cycle) return cycle;
    }
    acyclic.add(name);
  }
  for (const ticket of tickets) {
    const cycle = visit(ticket.name, []);
    if (cycle) return cycle.join(' → ');
  }
}

interface Contract {
  name: string;
  /** What its "Exists in" line says, for one that no Ticket has to provide. */
  existsIn: string | null;
}

function contractsOf(design: string): Contract[] {
  return sections(sectionOf(design, 'Contracts') ?? [], 3).map(({ heading, lines }) => {
    const outside = lines.join('\n').replace(/^\s*(`{3,}|~{3,})[\s\S]*?^\s*\1\s*$/gm, '');
    const exists = /^\s*(?:[-*]\s+)?\**Exists in\**\s*:\**[ \t]*(.*)$/im.exec(outside)?.[1];
    return { name: heading.replaceAll('`', '').trim(), existsIn: exists ?? null };
  });
}

/** What is wrong with a Contract that is said to exist, or null. */
function missingFrom(folder: string, repos: Repo[], name: string, existsIn: string): string | null {
  const [repo, file] = existsIn.split(',').map((part) => part.replaceAll('`', '').trim());
  if (!repo || !file) return `docs/design.md: say the repo and the file of the Contract ${name}, as "Exists in: <repo>, <file>".`;
  const found = repos.find((each) => each.name.toLowerCase() === repo.toLowerCase());
  if (!found) return `${name} is said to exist in ${repo}, which the Feature does not have.`;
  const clone = resolve(join(folder, found.name));
  const at = resolve(clone, file);
  if (!at.startsWith(`${clone}${sep}`) || !existsSync(at) || !statSync(at).isFile()) {
    return `${name} is said to exist in ${repo}, which has no file ${file}.`;
  }
  if (!readFileSync(at, 'utf8').includes(name)) {
    return `${name} is said to exist in ${file} of ${repo}, which does not hold that name.`;
  }
  return null;
}

/** The numbers of the Spec's stories. */
function storiesOf(spec: string): Set<number> {
  const lines = sectionOf(spec, 'User Stories') ?? [];
  return new Set(lines.flatMap((line) => /^(\d+)[.)]\s/.exec(line)?.slice(1).map(Number) ?? []));
}

/** The text of each Contract of the design and each story of the Spec, by its name's key, to see which of them changed. */
export function namedTexts(spec: string, design: string): Map<string, string> {
  const texts = new Map<string, string>();
  const trimmed = (lines: string[]) => lines.map((line) => line.trimEnd()).join('\n').trim();
  for (const { heading, lines } of sections(sectionOf(design, 'Contracts') ?? [], 3)) {
    texts.set(nameKey(heading.replaceAll('`', '')), trimmed(lines));
  }
  let story: string[] | null = null;
  const stories = new Map<string, string[]>();
  for (const line of sectionOf(spec, 'User Stories') ?? []) {
    const number = /^(\d+)[.)]\s+(.*)$/.exec(line);
    if (number) stories.set(`story ${Number(number[1])}`, (story = [number[2]!]));
    else if (/^#/.test(line)) story = null;
    else story?.push(line);
  }
  for (const [name, lines] of stories) texts.set(name, trimmed(lines));
  return texts;
}

/** The names that a Blocker may put in question: the design's Contracts and the Spec's stories. */
export const knownNames = (spec: string, design: string) => ({
  contracts: contractsOf(design).map((contract) => contract.name),
  stories: [...storiesOf(spec)].map((number) => `Story ${number}`),
});

export interface BlockerFile {
  problem: string;
  evidence: string;
  inQuestion: string[];
  options: { title: string; text: string }[];
  recommendation: { option: string; why: string };
}

/** Reads the file of a Blocker, and says all that is wrong with it. */
export function readBlockerFile(markdown: string, known: ReturnType<typeof knownNames>) {
  const problems: string[] = [];
  const text = (heading: string) => sectionOf(markdown, heading)?.join('\n').trim() ?? '';
  const needed = (heading: string) => {
    const found = text(heading);
    if (!found) problems.push(`It needs a section "## ${heading}" with its text.`);
    return found;
  };
  const problem = needed('Problem');
  const evidence = needed('Evidence');

  const inQuestion: string[] = [];
  const names = new Map([...known.contracts, ...known.stories].map((name) => [nameKey(name), name]));
  const listed = needed('In question');
  if (!/^(?:[-*+]\s+)?none\.?$/i.test(listed)) {
    const given = listed.split(/\r?\n/).flatMap((line) => line.replace(/^\s*[-*+]\s+/, '').split(','));
    for (const each of given.map((name) => name.replaceAll('`', '').trim()).filter(Boolean)) {
      const name = names.get(nameKey(each));
      if (name) inQuestion.push(name);
      else {
        problems.push(
          `"## In question" names ${each}, which is not known. The Contracts are: ${known.contracts.join(', ') || 'none'}. The stories are: ${known.stories.join(', ') || 'none'}. Write "None" if it puts none in question.`,
        );
      }
    }
  }

  const options = sections(sectionOf(markdown, 'Options') ?? [], 3).map(({ heading, lines }) => ({
    title: heading,
    text: lines.join('\n').trim(),
  }));
  if (options.length < 2 || options.length > 3 || options.some((option) => !option.title || !option.text)) {
    problems.push('It needs a section "## Options" with two or three "### <option>" headings, each with its text.');
  }
  if (new Set(options.map((option) => nameKey(option.title))).size < options.length) {
    problems.push('Give each option of "## Options" a heading of its own.');
  }

  // The first line starts with the heading of the option, and what follows says why.
  const recommended = needed('Recommendation').replace(/^[\s#>*_`-]+/, '');
  const chosen = [...options]
    .sort((a, b) => b.title.length - a.title.length)
    .find(({ title }) => recommended.toLowerCase().startsWith(title.toLowerCase()) && !/^\w/.test(recommended.slice(title.length)));
  const why = chosen ? recommended.slice(chosen.title.length).replace(/^[\s.,:;*_`)—–-]+/, '') : '';
  if (recommended && !why) {
    problems.push(
      `Start "## Recommendation" with the heading of one option (${options.map((option) => option.title).join(' | ')}), then say why.`,
    );
  }
  const read: BlockerFile = { problem, evidence, inQuestion: [...new Set(inQuestion)], options, recommendation: { option: chosen?.title ?? '', why } };
  return { read, problems };
}

export interface Breakdown {
  /** The Ticket files by their names without ".md". */
  tickets: { name: string; markdown: string }[];
  spec: string;
  design: string;
  repos: Repo[];
  /** The Feature folder, where the clones are. */
  folder: string;
}

/** Reads every Ticket, and returns all that keeps them from being built. */
export function readBreakdown({ tickets: files, spec, design, repos, folder }: Breakdown) {
  const problems: string[] = [];
  const names = files.map((file) => file.name);
  let dependenciesRead = true;
  const tickets = files.map(({ name, markdown }): Ticket => {
    const read = <T>(part: () => T, otherwise: T): T => {
      try {
        return part();
      } catch (error) {
        problems.push((error as Error).message);
        return otherwise;
      }
    };
    read(() => checkName(name), undefined);
    return {
      name,
      title: /^# +(.+)$/m.exec(markdown)?.[1].trim() ?? name,
      repo: read(() => repoOf(name, markdown, repos), null),
      dependencies: read(() => {
        try {
          return dependenciesOf(name, markdown, names);
        } catch (error) {
          dependenciesRead = false;
          throw error;
        }
      }, []),
      provides: read(() => declared(name, markdown, 'Provides'), []),
      uses: read(() => declared(name, markdown, 'Uses'), []),
    };
  });

  const cycle = cycleOf(tickets);
  if (cycle) {
    problems.push(`The Tickets depend on each other in a cycle: ${cycle}. Take one of these out of its "Blocked by" line.`);
  }

  const contracts = new Map<string, Contract>();
  for (const contract of contractsOf(design)) {
    if (contracts.has(nameKey(contract.name))) problems.push(`docs/design.md names the Contract ${contract.name} twice.`);
    contracts.set(nameKey(contract.name), contract);
    if (contract.existsIn !== null) {
      const problem = missingFrom(folder, repos, contract.name, contract.existsIn);
      if (problem) problems.push(problem);
    }
  }

  const stories = storiesOf(spec);
  const isStory = (name: string) => /^story\s+\d+$/i.test(name);
  const providers = new Map<string, string[]>();
  for (const { name, provides } of tickets) {
    for (const each of provides) providers.set(nameKey(each), [...(providers.get(nameKey(each)) ?? []), name]);
  }
  for (const [key, who] of providers) {
    const contract = contracts.get(key);
    if (contract && who.length > 1) problems.push(`${contract.name} is provided by two Tickets: ${who.join(', ')}. Leave it to one.`);
  }

  const byName = new Map(tickets.map((ticket) => [ticket.name, ticket]));
  const below = (name: string, seen = new Set<string>()): Set<string> => {
    for (const each of byName.get(name)!.dependencies) {
      if (seen.has(each)) continue;
      seen.add(each);
      below(each, seen);
    }
    return seen;
  };
  for (const { name, provides, uses } of tickets) {
    for (const each of new Map([...provides, ...uses].map((name) => [nameKey(name), name])).values()) {
      const known = isStory(each) ? stories.has(Number(/\d+/.exec(each)![0])) : contracts.has(nameKey(each));
      if (!known) {
        problems.push(
          `Ticket ${name} names ${each}, which is neither a Contract of docs/design.md nor a story of the Spec. Write the name of a "### " heading under "## Contracts", or "Story <number>".`,
        );
      }
    }
    const under = below(name);
    for (const each of uses) {
      const contract = contracts.get(nameKey(each));
      if (!contract) continue;
      const who = providers.get(nameKey(each));
      if (!who) {
        if (contract.existsIn === null) {
          problems.push(
            `Ticket ${name} uses ${each}, which no Ticket provides and docs/design.md does not name as existing. Add it to a "Provides" line, or "Exists in: <repo>, <file>" under its heading.`,
          );
        }
      } else if (dependenciesRead && !who.includes(name) && !who.some((provider) => under.has(provider))) {
        problems.push(
          `Ticket ${name} uses ${each} without depending on ${who.join(' or ')}, which provides it. Name it in the "Blocked by" line.`,
        );
      }
    }
  }
  return { tickets, problems };
}

/** What a Reviewer hands over, and what is wrong with the file. `open` are the numbers of the findings that were open. */
export function readReviewFile(markdown: string, open: string[]) {
  const problems: string[] = [];
  const titled = (heading: string) => {
    const lines = sectionOf(markdown, heading);
    const found = sections(lines ?? [], 3).map((each) => ({ title: each.heading, text: each.lines.join('\n').trim() }));
    const none = /^none\.?$/i.test(lines?.join('\n').trim() ?? '');
    if (!none && (found.length === 0 || found.some((each) => !each.text))) {
      problems.push(`The file needs a section "## ${heading}" with a "### <title>" and its text for each, or "None".`);
    }
    return found;
  };
  const mustFix = titled('Must fix');
  const notes = titled('Notes');
  const earlier = numbered(sectionOf(markdown, 'Earlier findings') ?? [], ['settled', 'open']);
  for (const id of open) {
    if (!earlier.has(id)) {
      problems.push(`Say in "## Earlier findings" what became of ${id}: "${id}: settled, <why>" or "${id}: open, <why>".`);
    }
  }
  return { mustFix, notes, earlier, problems };
}

/** The lines "1.2: <word>, <text>" of a section, by their numbers. A line that is none goes on the one before it. */
export function numbered<Word extends string>(lines: string[], words: Word[]): Map<string, { how: Word; text: string }> {
  const found = new Map<string, { how: Word; text: string }>();
  const start = new RegExp(`^\\s*(?:[-*+]\\s+)?\\**(\\d+\\.\\d+)\\**\\s*:\\s*(${words.join('|')})\\b\\s*[,:]\\s*(\\S.*)$`, 'i');
  let last: { how: Word; text: string } | undefined;
  for (const line of lines) {
    const match = start.exec(line);
    if (match) {
      last = { how: match[2]!.toLowerCase() as Word, text: match[3]!.trim() };
      found.set(match[1]!, last);
    } else if (last && line.trim()) last.text += `\n${line.trim()}`;
  }
  return found;
}

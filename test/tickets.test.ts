/** What the script reads in Tickets and Contracts before it lets a breakdown be approved. */
import { readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { approve, design, feature, fingerprintOf, spec, ticket } from './documents.ts';
import { factory, ok, stateOf, write } from './support.ts';

/** The Contracts A, B and C, which Tickets are to provide. */
const contracts = '### A\n\n### B\n\n### `Greeter`';

let folder: string;
let inDesign: string;

/** Writes and approves the design with these Contracts, unless it is the one approved. */
async function designWith(section: string) {
  if (section === inDesign) return;
  write(folder, 'docs/design.md', design(section));
  await approve(folder, 'design');
  inDesign = section;
}

beforeAll(async () => {
  folder = await feature('web', 'library', 'notes');
  await ok(folder, 'confirm-repo', 'web', '--change', '--no-git-network', '--test=git status');
  await ok(folder, 'confirm-repo', 'library', '--read-only', '--no-git-network');
  write(folder, 'docs/spec.md', spec);
  write(folder, 'web/src/clock.ts', 'export class Clock {}\n');
  await approve(folder, 'spec');
  await designWith(contracts);
});

/** Puts exactly these Tickets in place and returns what "show" says would refuse the breakdown, or "". */
async function problemsOf(tickets: Record<string, string>): Promise<string> {
  const issues = join(folder, 'docs/issues');
  for (const file of readdirSync(issues)) rmSync(join(issues, file));
  for (const [name, markdown] of Object.entries(tickets)) write(folder, `docs/issues/${name}.md`, markdown);
  const output = await ok(folder, 'show', 'breakdown');
  return /===== Approving it would be refused:\n([\s\S]*?)\n=====/.exec(output)?.[1] ?? '';
}

const provider = (names: string) => ticket({ Provides: names });

describe('"Blocked by"', () => {
  // Ticket 03 uses what 01 provides, which is accepted only when it is read as depending on 01.
  const tickets = (blockedBy: string) => ({
    '01-a': provider('A'),
    '02-b': provider('B'),
    '03-c': `# C\n\n**Repo:** web\n**Uses:** A\n${blockedBy}\n`,
  });

  it.each([
    '01-a',
    '1',
    '01',
    '#01',
    '01: First thing',
    '01 (One Ticket, from start to merge)',
    '02 — Second thing, 01-a',
    '01, 01-a, #1',
  ])('"%s" is read as a dependency on the first Ticket', async (value) => {
    expect(await problemsOf(tickets(`**Blocked by:** ${value}`))).toBe('');
  });

  it.each(['blocked by: 01', 'Blocked by: 01', '**Blocked by**: 01', '- **Blocked by:** 01'])(
    'is understood as the line "%s", also with the line endings of Windows',
    async (line) => {
      const all = tickets(line);
      all['03-c'] = all['03-c'].replaceAll('\n', '\r\n');

      expect(await problemsOf(all)).toBe('');
    },
  );

  it.each(['None', 'None (can start immediately)', 'None. Can start immediately'])('"%s" is read as nothing', async (value) => {
    expect(await problemsOf(tickets(`**Blocked by:** ${value}`))).toContain('Ticket 03-c uses A without depending on 01-a');
  });

  it.each([
    ['a heading', '## Blocked by\n\n- 01'],
    ['a line without a colon', 'Blocked by 01'],
    ['a second line', '**Blocked by:** None\n\n**Blocked by:** 01'],
    ['None together with a reference', '**Blocked by:** None, 01'],
    ['references separated by semicolons', '**Blocked by:** 01: First; 02: Second'],
    ['a value that goes on in the next line', '**Blocked by:** 01 (First)\n02 (Second)'],
    ['a list below the value', '**Blocked by:** 01\n- 02-b'],
  ])('written as %s is refused instead of ignored', async (_, text) => {
    const problems = await problemsOf(tickets(text));

    expect(problems).toContain('Ticket 03-c');
    expect(problems).toContain('"**Blocked by:** 01, 02"');
  });

  it.each([
    ['an unknown number', '07', 'Ticket 02-b depends on "07", which matches no Ticket'],
    ['an unknown name', '01-z', 'Ticket 02-b depends on "01-z", which matches no Ticket'],
    ['free text', 'the first one', 'Ticket 02-b depends on "the first one", which matches no Ticket'],
    ['two numbers without a comma', '01 and 03', 'Ticket 02-b depends on "01 and 03", which matches no Ticket'],
    ['an empty value', '', 'Ticket 02-b has an empty reference in its "Blocked by" line'],
    ['an empty part', '01,', 'Ticket 02-b has an empty reference in its "Blocked by" line'],
    ['a number that several Tickets have', '3', 'Ticket 02-b depends on "3", which matches several Tickets: 03-c, 03-d'],
    ['itself', '02', '02-b → 02-b'],
  ])('that names %s is refused', async (_, value, message) => {
    const tickets = { '01-a': ticket(), '02-b': ticket({ 'Blocked by': value }), '03-c': ticket(), '03-d': ticket() };

    expect(await problemsOf(tickets)).toContain(message);
  });

  it('that goes round in a cycle is refused with its path', async () => {
    const tickets = {
      '01-a': ticket({ 'Blocked by': '02' }),
      '02-b': ticket({ 'Blocked by': '03' }),
      '03-c': ticket({ 'Blocked by': '01' }),
    };

    expect(await problemsOf(tickets)).toContain('01-a → 02-b → 03-c → 01-a');
  });
});

describe('"Repo"', () => {
  it.each([
    ['no line', '# A\n', 'Ticket 01-a has no "Repo" line'],
    ['an empty line', '**Repo:**\n', 'Ticket 01-a has an empty "Repo" line'],
    ['two lines', '**Repo:** web\n**Repo:** web\n', 'Ticket 01-a has more than one "Repo" line'],
    ['an unknown repo', '**Repo:** wbe\n', 'Ticket 01-a names the repo wbe, which the Feature does not have'],
    ['a read-only repo', '**Repo:** library\n', 'Ticket 01-a names the repo library, which is only for reading'],
    ['a repo that is not confirmed', '**Repo:** notes\n', 'Ticket 01-a names the repo notes, which is not confirmed yet'],
  ])('refuses %s', async (_, markdown, message) => {
    expect(await problemsOf({ '01-a': markdown })).toContain(message);
  });

  it('is read in any case', async () => {
    expect(await problemsOf({ '01-a': ticket({ Repo: 'Web' }) })).toBe('');
  });
});

describe('a Ticket file', () => {
  it.each(['Say-hello', 'two_words', 'integration'])('named %s is refused', async (name) => {
    expect(await problemsOf({ [name]: ticket() })).toContain(`Rename the Ticket file "${name}.md"`);
  });

  it.each([
    ['an empty entry', '**Uses:** A,', 'Ticket 01-a has an empty entry in its "Uses" line'],
    ['a heading', '## Provides\n\n- A', 'write "## Provides" as one line, like "**Provides:** Parser, Story 12"'],
    ['two lines', '**Uses:** A\n**Uses:** B', 'Ticket 01-a has more than one "Uses" line'],
  ])('with a list written as %s is refused', async (_, text, message) => {
    expect(await problemsOf({ '01-a': `**Repo:** web\n${text}\n` })).toContain(message);
  });
});

describe('the names a Ticket provides and uses', () => {
  it('are Contracts or numbered stories, in any case, and several Tickets may name one story', async () => {
    const tickets = {
      '01-a': ticket({ Provides: 'greeter, Story 1', Uses: 'None' }),
      '02-b': ticket({ 'Blocked by': '01', Provides: 'story 1', Uses: 'GREETER, Story 2' }),
      // Through 02, and by what it provides itself.
      '03-c': ticket({ 'Blocked by': '02', Provides: 'B', Uses: 'Greeter, B' }),
    };

    expect(await problemsOf(tickets)).toBe('');
  });

  it('are refused when they are neither', async () => {
    const problems = await problemsOf({ '01-a': ticket({ Uses: 'Waver, Story 9' }) });

    expect(problems).toContain('Ticket 01-a names Waver, which is neither a Contract of docs/design.md nor a story of the Spec');
    expect(problems).toContain('Ticket 01-a names Story 9, which is neither');
  });

  it('are refused for a Contract that nobody provides, that two provide, or that is used without its provider', async () => {
    const problems = await problemsOf({
      '01-a': ticket({ Provides: 'A', Uses: 'Greeter' }),
      '02-b': ticket({ Provides: 'A' }),
      '03-c': ticket({ Uses: 'A' }),
    });

    expect(problems).toContain('Ticket 01-a uses Greeter, which no Ticket provides');
    expect(problems).toContain('A is provided by two Tickets: 01-a, 02-b');
    expect(problems).toContain('Ticket 03-c uses A without depending on 01-a or 02-b');
  });

  it('are all refused in one go, which the approval is refused for', async () => {
    await problemsOf({ '01-a': ticket({ Repo: 'wbe', Uses: 'Waver' }), '02-b': ticket({ 'Blocked by': '07' }) });

    const { code, stderr } = await factory(folder, 'approve', 'breakdown', await fingerprintOf(folder, 'breakdown'));

    expect(code).not.toBe(0);
    expect(stderr).toContain('names the repo wbe');
    expect(stderr).toContain('names Waver');
    expect(stderr).toContain('depends on "07"');
    expect(stateOf(folder).approvals.breakdown).toBeUndefined();
  });
});

describe('a Contract', () => {
  const exists = (where: string, name = 'Clock') => `### ${name}\n\nExists in: ${where}\n`;

  it('that the design calls existing needs no provider', async () => {
    await designWith(exists('web, src/clock.ts'));

    expect(await problemsOf({ '01-a': ticket({ Uses: 'clock' }) })).toBe('');
  });

  it.each([
    ['in an unknown repo', 'nowhere, src/clock.ts', 'Clock is said to exist in nowhere, which the Feature does not have'],
    ['in a file that is not there', 'web, src/gone.ts', 'Clock is said to exist in web, which has no file src/gone.ts'],
    ['in a file outside the repo', 'web, ../docs/spec.md', 'Clock is said to exist in web, which has no file ../docs/spec.md'],
    ['in a file that does not name it', 'web, README.md', 'which does not hold that name'],
    ['without a file', 'web', 'say the repo and the file of the Contract Clock'],
  ])('that is said to exist %s is refused', async (_, where, message) => {
    await designWith(exists(where));

    expect(await problemsOf({ '01-a': ticket() })).toContain(message);
  });

  it('whose name is used twice is refused', async () => {
    await designWith('### A\n\n### a');

    expect(await problemsOf({ '01-a': ticket() })).toContain('docs/design.md names the Contract a twice');
  });
});

/** Documents of a Feature, and the calls that approve them, for the tests of approvals and Tickets. */
import { join } from 'node:path';
import { ok, repo, tempDir } from './support.ts';

export const spec = '# Spec\n\n## User Stories\n\n1. As a user, I want a greeting.\n2. As a user, I want a wave.\n';

/** A design whose Contracts section holds these lines. */
export const design = (contracts = 'None') => `# Design\n\n## Contracts\n\n${contracts}\n\n## Breaking changes\n\nNone\n`;

export const ticket = (lines: Record<string, string> = {}) =>
  `# A Ticket\n\n${Object.entries({ Repo: 'web', 'Blocked by': 'None', ...lines })
    .map(([label, value]) => `**${label}:** ${value}`)
    .join('\n')}\n`;

export async function feature(...names: string[]): Promise<string> {
  const repos = (names.length > 0 ? names : ['web']).map((name) => repo(name));
  const work = tempDir();
  await ok(work, 'init', 'greeting', ...repos.map((each) => each.checkout));
  return join(work, 'greeting');
}

export async function fingerprintOf(folder: string, document: string): Promise<string> {
  return /Fingerprint: (\w+)/.exec(await ok(folder, 'show', document))![1];
}

/** Shows the document and approves what was shown, as the user does. */
export async function approve(folder: string, document: string): Promise<string> {
  return ok(folder, 'approve', document, await fingerprintOf(folder, document));
}

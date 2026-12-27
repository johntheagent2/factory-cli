/**
 * What the session of an agent in a tab is started with: nothing of the user's own setup, the plugin, the instructions of
 * the repo it works in, and a first message of pointers. Carried over from the factory's launch of a session, as far as
 * Claude Code's command line and settings can say it.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { concerns } from './blockers.ts';
import { plugin, reportsOf, worktreeOf } from './places.ts';
import type { AgentRole, State, Ticket } from './state.ts';
import { holds, integrationBranchOf, mergeThatTook, ticketBranchOf } from './workspace.ts';

export { plugin, reportsOf, worktreeOf };

/**
 * The settings by which the guard checks every tool call of a session, also those of its subagents. The role and the
 * Ticket are in the command line, so that nothing missing makes an agent the Orchestrator. Without a shell, so that no
 * path needs quotes, and blocking when the hook fails or times out.
 */
export function guardSettings(folder: string, role: string, ticket?: string) {
  const args = [join(plugin, 'src/factory.ts'), 'guard', role, ...(ticket ? [ticket] : []), '--in', folder];
  const hook = { type: 'command', command: process.execPath, args, timeout: 30, onFailure: 'block' };
  // A repo's own settings must not turn the guard off.
  return { disableAllHooks: false, hooks: { PreToolUse: [{ hooks: [hook] }] } };
}

/**
 * The hook that tells the Orchestrator that a session's turn has ended. Written as the guard's, but nothing blocks when it
 * fails: a session must always be able to stop.
 */
function stopHook(folder: string, role: AgentRole, ticket: string) {
  const args = [join(plugin, 'src/factory.ts'), 'turn-ended', role, ticket, '--in', folder];
  return { hooks: [{ type: 'command', command: process.execPath, args, timeout: 15 }] };
}

/** With forward slashes, and none at the end. */
const forward = (path: string) => path.replaceAll('\\', '/').replace(/\/$/, '');

const instructionFiles = ['CLAUDE.md', 'CLAUDE.local.md', '.claude/**'];

/**
 * The user's instruction files, those of every folder above the worktree, which Claude Code would read as the project's,
 * and those of what the session reads and does not work in.
 */
function instructionExcludes(worktree: string, readOnly: string[]): string[] {
  const excludes = [`${forward(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'))}/**`];
  for (let folder = worktree; dirname(folder) !== folder; ) {
    folder = dirname(folder);
    excludes.push(...instructionFiles.map((file) => `${forward(folder)}/${file}`));
  }
  for (const folder of readOnly) {
    excludes.push(...instructionFiles.flatMap((file) => [`${forward(folder)}/${file}`, `${forward(folder)}/**/${file}`]));
  }
  return excludes;
}

/** A permission rule about all in a folder, as Claude Code writes an absolute path. */
const rule = (tool: 'Read' | 'Edit', folder: string) =>
  `${tool}(//${forward(folder).replace(/^([a-z]):/i, (_, drive: string) => drive.toLowerCase())}/**)`;

/** The settings of a session, whose "env" says to a hook which session it is. */
function settingsOf(folder: string, state: State, ticket: Owner, role: AgentRole, alsoRead: string[]) {
  const readOnly = [join(folder, 'docs'), ...state.repos.map((repo) => join(folder, repo.name))];
  const gitNetwork = state.repos.find((repo) => repo.name === ticket.repo)!.gitNetwork;
  const { disableAllHooks, hooks } = guardSettings(folder, role, ticket.name);
  return {
    disableAllHooks,
    hooks: { ...hooks, Stop: [stopHook(folder, role, ticket.name)] },
    autoMemoryEnabled: false,
    attribution: false,
    disableClaudeAiConnectors: true,
    syncClaudeAiSkills: false,
    syncClaudeAiPlugins: false,
    disableBundledSkills: true,
    autoContinueAtUsageLimit: false,
    claudeMdExcludes: instructionExcludes(worktreeOf(folder, ticket.name), readOnly),
    permissions: {
      blockWritesOutsideWorkingDirectories: true,
      allow: [...readOnly, ...alsoRead].map((path) => rule('Read', path)),
      deny: ['Bash(git push:*)', 'PowerShell(git push:*)', ...readOnly.map((path) => rule('Edit', path))],
    },
    env: {
      CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1',
      FACTORY_FOLDER: folder,
      FACTORY_ROLE: role,
      FACTORY_TICKET: ticket.name,
      // No protocol is allowed, so git reaches no remote, also where the guard is passed.
      ...(!gitNetwork && { GIT_ALLOW_PROTOCOL: 'none' }),
    },
  };
}

/**
 * What a session is started for: a Ticket, or the final review of a repo, which goes by a name no Ticket can have. The
 * name is that of its worktree and report folder.
 */
type Owner = Pick<Ticket, 'name' | 'repo'>;

/** An agent of the plugin as the program of a session: its frontmatter and its instructions. */
function agentOf(role: AgentRole) {
  const text = readFileSync(join(plugin, 'agents', `${role}.md`), 'utf8').replaceAll('\r\n', '\n');
  const [, frontmatter, instructions] = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text)!;
  const fields = Object.fromEntries(frontmatter!.split('\n').map((line) => line.split(/:\s*(.*)/s).slice(0, 2)));
  return { model: fields.model!, effort: fields.effort!, tools: fields.tools!.replaceAll(' ', ''), instructions: instructions! };
}

/** Where to read what was merged for the Tickets this one depends on in other repos. */
function elsewhere(folder: string, state: State, ticket: Ticket): string[] {
  const integration = integrationBranchOf(state.feature);
  return state.tickets
    .filter((each) => ticket.dependencies.includes(each.name) && each.repo !== ticket.repo)
    .map(
      ({ name, repo }) =>
        `It depends on the Ticket ${name} of another repo, merged into the branch ${integration} of the clone ${join(folder, repo)}. That clone has its main branch checked out, so read what was merged with "git show ${integration}:<file>" and "git grep <text> ${integration}" there, not from its files.`,
    );
}

/** The repo's commands, as a first message gives them. */
export function commandLines(state: State, ticket: Owner): string[] {
  const repo = state.repos.find((each) => each.name === ticket.repo)!;
  return [
    'The commands of the repo, run from the root of the worktree and written for cmd.exe:',
    ...Object.entries(repo.commands!)
      .filter(([, command]) => command)
      .map(([kind, command]) => `  ${kind}: ${command}`),
  ];
}

export const script = `node "${join(plugin, 'src/factory.ts')}"`;

/** The file with the text of a Ticket: in the documents, or for a fix Ticket in its report folder. */
export const ticketFileOf = (folder: string, ticket: Ticket) => ticket.fix ?? join(folder, 'docs', 'issues', `${ticket.name}.md`);

function implementerMessage(folder: string, state: State, ticket: Ticket): string[] {
  const docs = join(folder, 'docs');
  const reports = reportsOf(folder, ticket.name);
  return [
    `You are the Implementer of the Ticket ${ticket.name}. Build it in this worktree, on its branch ${ticketBranchOf(state.feature, ticket.name)}.`,
    `Spec: ${join(docs, 'spec.md')}`,
    `Design: ${join(docs, 'design.md')}`,
    `Ticket: ${ticketFileOf(folder, ticket)}`,
    ...knowledgeLines(docs),
    ...elsewhere(folder, state, ticket),
    ...commandLines(state, ticket),
    `Report folder: ${reports}`,
    `When you are done, write your report as a file in that folder and run, in the worktree: ${script} report-done "<the file>"`,
  ];
}

/** What a Ticket that has taken the main branch in is said to hold beyond its own work. */
export function takenInNote(worktree: string, takenIn: string): string {
  const merge = mergeThatTook(worktree, takenIn);
  const own = merge ? `its merge commit (git show --cc ${merge}) and the commits after it` : `the commits after ${takenIn}`;
  return `That is the Feature's work with the main branch taken in and the conflicts resolved, without what others did on that branch. What the Ticket itself did is in ${own}.`;
}

/** The diff of a Ticket, as an agent is to read it. */
function diffLines(folder: string, state: State, { name, takesIn }: Ticket): string[] {
  const worktree = worktreeOf(folder, name);
  const taken = takesIn && holds(worktree, takesIn) ? takesIn : null;
  const diff = `The diff of the Ticket: git diff ${taken ?? integrationBranchOf(state.feature)}...HEAD`;
  return taken ? [diff, takenInNote(worktree, taken)] : [diff];
}

/** Where the glossary and the decisions of the Feature are, those that there are. */
export function knowledgeLines(docs: string): string[] {
  const glossary = join(docs, 'GLOSSARY.md');
  const decisions = join(docs, 'adr');
  return [
    ...(existsSync(glossary) ? [`Glossary: ${glossary}`] : []),
    ...(existsSync(decisions) && readdirSync(decisions).length > 0 ? [`Decisions: ${decisions}`] : []),
  ];
}

function deslopMessage(folder: string, state: State, ticket: Ticket): string[] {
  return [
    `You are the deslop of the Ticket ${ticket.name}. Remove the AI slop from its diff, in this worktree, on its branch ${ticketBranchOf(state.feature, ticket.name)}.`,
    ...diffLines(folder, state, ticket),
    ...commandLines(state, ticket),
    `When you are done and everything is committed, also if you changed nothing, run in the worktree: ${script} deslop-done`,
  ];
}

/** What the Reviewer reads and how it hands over: pointers only. */
export function reviewerPointers(folder: string, state: State, ticket: Ticket): string[] {
  const docs = join(folder, 'docs');
  const settled = state.blockers.filter((blocker) => blocker.settled && concerns(blocker, ticket.name));
  return [
    ...diffLines(folder, state, ticket),
    `Spec: ${join(docs, 'spec.md')}`,
    `Design: ${join(docs, 'design.md')}`,
    `Ticket: ${ticketFileOf(folder, ticket)}`,
    ...knowledgeLines(docs),
    ...elsewhere(folder, state, ticket),
    `The Implementer's report: ${ticket.report!.path}`,
    ...(settled.length > 0
      ? [
          `Settled Blockers that concern the Ticket, each shown by: ${script} blocker <number>`,
          `  ${settled.map((blocker) => blocker.number).join(', ')}`,
        ]
      : []),
    ...commandLines(state, ticket),
    `Report folder: ${reportsOf(folder, ticket.name)}`,
    `When you have read it, write your review as a file in that folder and run, in the worktree: ${script} report-review "<the file>"`,
  ];
}

function reviewerMessage(folder: string, state: State, ticket: Ticket): string[] {
  return [
    `You are the Reviewer of the Ticket ${ticket.name}. Review its work, in this worktree, on its branch ${ticketBranchOf(state.feature, ticket.name)}.`,
    ...reviewerPointers(folder, state, ticket),
  ];
}

const firstMessages = { implementer: implementerMessage, deslop: deslopMessage, reviewer: reviewerMessage };

/** The name of the tab, and of the session, of a role for a Ticket. */
export const tabName = (ticket: string, role: AgentRole) => (role === 'implementer' ? ticket : `${ticket} ${role}`);

/** The labels by which Herdr and a later command know the session. */
export const labelsOf = (state: State, ticket: Owner, role: AgentRole, sessionId: string, space: string) => ({
  'herdr.space': space,
  'factory.feature': state.feature,
  'factory.ticket': ticket.name,
  'factory.role': role,
  'factory.session': sessionId,
});

export const firstMessageFor = (folder: string, state: State, ticket: Ticket, role: AgentRole) =>
  firstMessages[role](folder, state, ticket);

/**
 * Writes the files of a session of this role and returns the program to run. A session that is `resumed` is given the
 * message alone, with all the flags it was started with, which a resume does not keep.
 */
export function agentArgv(
  folder: string,
  state: State,
  owner: Owner,
  role: AgentRole,
  sessionId: string,
  sessionName: string,
  message: string,
  alsoRead: string[] = [],
  resumed = false,
): string[] {
  const { model, effort, tools, instructions } = agentOf(role);
  const sessions = join(folder, 'sessions');
  const settings = join(sessions, `${owner.name}-${role}.json`);
  const prompt = join(sessions, `${owner.name}-${role}.md`);
  const reports = reportsOf(folder, owner.name);
  mkdirSync(sessions, { recursive: true });
  mkdirSync(reports, { recursive: true });
  writeFileSync(settings, `${JSON.stringify(settingsOf(folder, state, owner, role, alsoRead), null, 2)}\n`);
  writeFileSync(prompt, instructions);
  // "--add-dir" and "--tools" take all that follows up to the next flag, so neither is the last one.
  return [
    'claude',
    ...['--model', model, '--effort', effort, '--permission-mode', 'auto'],
    ...['--setting-sources', 'project', '--strict-mcp-config', '--settings', settings, '--plugin-dir', plugin],
    ...['--add-dir', reports, '--tools', tools, '--append-system-prompt-file', prompt],
    ...[resumed ? '--resume' : '--session-id', sessionId, '--name', sessionName],
    message,
  ];
}

/** The same for the agent of this role of a Ticket, with its first message unless another is given. */
export const sessionArgv = (
  folder: string,
  state: State,
  ticket: Ticket,
  role: AgentRole,
  sessionId: string,
  { resumed = false, message }: { resumed?: boolean; message?: string } = {},
) => {
  const sent = message ?? firstMessageFor(folder, state, ticket, role).join('\n');
  return agentArgv(folder, state, ticket, role, sessionId, tabName(ticket.name, role), sent, [], resumed);
};

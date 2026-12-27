/** Where the plugin is and where a Feature folder keeps each Ticket's things. The guard loads this, so it stays small. */
import { join } from 'node:path';

export const plugin = join(import.meta.dirname, '..');

export const worktreeOf = (folder: string, ticket: string) => join(folder, 'worktrees', ticket);

/** The name under which the final review of a repo has its worktree and report folder. No Ticket can have it. */
export const finalNameOf = (repo: string) => `final_${repo}`;

/** The repo whose final review goes by this name, if one does. */
export const finalRepoOf = (state: { repos: { name: string }[] }, name: string) =>
  state.repos.find((repo) => finalNameOf(repo.name) === name)?.name;

export const reportsOf = (folder: string, ticket: string) => join(folder, 'reports', ticket);

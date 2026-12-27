/** Where the plugin is and where a Feature folder keeps each Ticket's things. The guard loads this, so it stays small. */
import { join } from 'node:path';

export const plugin = join(import.meta.dirname, '..');

export const worktreeOf = (folder: string, ticket: string) => join(folder, 'worktrees', ticket);

export const reportsOf = (folder: string, ticket: string) => join(folder, 'reports', ticket);

/** The documents that are approved, in the order in which they may be, and whether an approval holds. */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Approval, Approvals, DocumentKind } from './state.ts';
import * as workspace from './workspace.ts';

interface Definition {
  title: string;
  /** Where its files are said to be. */
  place: string;
  /** The files and folders of the Feature folder that hold them. */
  roots: string[];
  /** Whether a path under the roots is one of its files. */
  belongs: (path: string) => boolean;
  /** Whether the document is there with these files. */
  present: (paths: string[]) => boolean;
  /** The documents it rests on, which are approved before it. */
  restsOn: DocumentKind[];
}

export const documents: Record<DocumentKind, Definition> = {
  spec: {
    title: 'Spec',
    place: 'docs/spec.md',
    roots: ['docs/spec.md'],
    belongs: (path) => path === 'docs/spec.md',
    present: (paths) => paths.length > 0,
    restsOn: [],
  },
  design: {
    title: 'design',
    place: 'docs/design.md',
    roots: ['docs/design.md', 'docs/design'],
    belongs: (path) => path === 'docs/design.md' || path.startsWith('docs/design/'),
    present: (paths) => paths.includes('docs/design.md'),
    restsOn: ['spec'],
  },
  breakdown: {
    title: 'breakdown',
    place: 'docs/issues/*.md',
    roots: ['docs/issues'],
    belongs: (path) => /^docs\/issues\/[^/]+\.md$/.test(path),
    present: (paths) => paths.length > 0,
    restsOn: ['spec', 'design'],
  },
};

export const documentKinds = Object.keys(documents) as DocumentKind[];

export interface File {
  path: string;
  content: Buffer;
}

const byPath = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function filesUnder(folder: string, path: string): string[] {
  const at = join(folder, path);
  if (!existsSync(at)) return [];
  if (!statSync(at).isDirectory()) return [path];
  return readdirSync(at).flatMap((name) => filesUnder(folder, `${path}/${name}`));
}

/** The files of the document as they are in the Feature folder, committed or not. */
export function filesOf(folder: string, kind: DocumentKind): File[] {
  const { roots, belongs } = documents[kind];
  return roots
    .flatMap((root) => filesUnder(folder, root))
    .filter(belongs)
    .sort(byPath)
    .map((path) => ({ path, content: readFileSync(join(folder, path)) }));
}

const approvedFiles = (folder: string, kind: DocumentKind, commit: string): File[] => {
  const { roots, belongs } = documents[kind];
  return workspace
    .filesAt(folder, commit, roots)
    .filter(belongs)
    .sort(byPath)
    .map((path) => ({ path, content: workspace.fileAt(folder, commit, path) }));
};

export const isText = (content: Buffer) => !content.includes(0);

/** The content without the line endings that git changes. A file with a NUL byte is left as it is, as git does. */
const comparable = (content: Buffer) =>
  isText(content) ? Buffer.from(content.toString('latin1').replaceAll('\r\n', '\n'), 'latin1') : content;

const hashOf = (content: string | Buffer) => createHash('sha256').update(content).digest('hex');

/** Names the content of the files, so that what was shown can be told from what came later. */
export const fingerprintOf = (files: File[]) =>
  hashOf(files.map(({ path, content }) => `${path}\0${hashOf(comparable(content))}\n`).join('')).slice(0, 12);

export interface Change {
  path: string;
  how: 'added' | 'changed' | 'removed';
}

/** How the document differs from what was approved. */
export function changesSince(folder: string, kind: DocumentKind, approval: Approval): Change[] {
  const hashes = (files: File[]) => new Map(files.map(({ path, content }) => [path, hashOf(comparable(content))]));
  const before = hashes(approvedFiles(folder, kind, approval.commit));
  const now = hashes(filesOf(folder, kind));
  return [...new Set([...before.keys(), ...now.keys()])].sort(byPath).flatMap((path): Change[] => {
    if (!before.has(path)) return [{ path, how: 'added' }];
    if (!now.has(path)) return [{ path, how: 'removed' }];
    return before.get(path) === now.get(path) ? [] : [{ path, how: 'changed' }];
  });
}

export type Standing = { status: 'missing' | 'not approved' | 'approved' } | { status: 'lapsed'; why: string };

/**
 * Where a document stands. An approval holds while the document is what was approved, and each approval it rests on
 * holds and is of what it was of when this one was given.
 */
export function standingOf(folder: string, approvals: Approvals, kind: DocumentKind): Standing {
  const files = filesOf(folder, kind);
  if (!documents[kind].present(files.map((file) => file.path))) return { status: 'missing' };
  const approval = approvals[kind];
  if (!approval) return { status: 'not approved' };

  const reasons: string[] = [];
  if (fingerprintOf(files) !== approval.fingerprint) {
    const changes = changesSince(folder, kind, approval).map(({ path, how }) => `${how} ${path}`);
    reasons.push(`it was approved with other content (${changes.join(', ')})`);
  }
  for (const under of documents[kind].restsOn) {
    const { title } = documents[under];
    const standing = standingOf(folder, approvals, under);
    if (standing.status !== 'approved') reasons.push(`the ${title} is ${standing.status}`);
    else if (approvals[under]!.fingerprint !== approval.restsOn[under]) {
      reasons.push(`the ${title} was approved again with other content`);
    }
  }
  return reasons.length === 0 ? { status: 'approved' } : { status: 'lapsed', why: reasons.join('; ') };
}

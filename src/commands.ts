import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { Refusal } from './refusal.ts';
import { runChecks } from './checks.ts';
import { createState, findFeatureFolder, isAlive, readState, log, stateName, updateState, type Commands, type DocumentKind, type Repo, type State } from './state.ts';
import * as workspace from './workspace.ts';
import { designProblems, readBreakdown } from './tickets.ts';
import * as herdr from './herdr.ts';
import { changesSince, documentKinds, documents, filesOf, fingerprintOf, isText, standingOf, type File, type Standing } from './lifecycle.ts';

type Flags = Record<string, string | boolean | undefined>;

const layout = join(import.meta.dirname, 'layout');
const plugin = join(import.meta.dirname, '..');

/** The instructions that tell the pinned skills where the Spec and Tickets go. */
const instructions = {
  'CLAUDE.md': 'CLAUDE.md',
  'docs/agents/issue-tracker.md': 'issue-tracker.md',
  'docs/agents/domain.md': 'domain.md',
};

/** The settings of the Orchestrator, under which Claude Code asks the user for each of these commands. */
function writeSettings(folder: string, decisions: string[]): void {
  // Anywhere in the line, as a rule that starts with the program is passed by `bash -c "..."`, and with nothing before
  // the name, so that a quoted one is asked about too.
  const ask = decisions.flatMap((name) => ['Bash', 'PowerShell'].map((shell) => `${shell}(*factory.ts*${name}*)`));
  mkdirSync(join(folder, '.claude'));
  writeFileSync(join(folder, '.claude/settings.json'), `${JSON.stringify({ permissions: { ask } }, null, 2)}\n`);
}

function writeDocuments(folder: string, repos: Repo[]): void {
  const ignored = [...repos.map(({ name }) => `/${name}/`), '/worktrees/', `/${stateName}*`];
  writeFileSync(join(folder, '.gitignore'), ignored.map((line) => `${line}\n`).join(''));
  mkdirSync(join(folder, 'docs/agents'), { recursive: true });
  mkdirSync(join(folder, 'docs/issues'));
  for (const [path, template] of Object.entries(instructions)) {
    writeFileSync(join(folder, path), readFileSync(join(layout, template)));
  }
}

/** Devices of Windows, which no file or folder can be named after. */
const devices = /^(con|prn|aux|nul|com\d|lpt\d)$/i;

/** A name is a folder's and a part of branch names. */
function checkFeatureName(name: string): void {
  if (/^[a-z0-9][a-z0-9_-]{0,49}$/i.test(name) && !devices.test(name)) return;
  throw new Refusal(
    `"${name}" cannot be the name of a Feature. Use up to 50 letters, digits, "-" and "_", starting with a letter or digit.`,
  );
}

/** What the Feature folder holds beside the clones. */
const taken = ['.git', '.gitignore', '.claude', 'CLAUDE.md', 'docs', 'worktrees', stateName];

/** Why the clone cannot have this folder name, if it cannot. */
function cloneNameProblem(name: string, others: workspace.Source[]): string | null {
  const same = (other: string) => other.toLowerCase() === name.toLowerCase();
  const unusable =
    !/^[\p{L}\p{N}._ -]+$/u.test(name) || /^\.\.?$|[. ]$/.test(name) || devices.test(name) || taken.some(same);
  if (unusable) return `its clone would be "${name}", which the Feature folder cannot hold. Rename the folder of the repo.`;
  if (others.some((other) => same(other.name))) {
    return `its clone would be "${name}", as that of another repo. Rename the folder of one of them.`;
  }
  return null;
}

const isInside = (folder: string, outer: string) => {
  const path = relative(realpathSync.native(outer), realpathSync.native(folder));
  return path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path);
};

export async function init([name, ...given]: string[], flags: Flags, decisions: string[]): Promise<number> {
  if (!name || given.length === 0) throw new Refusal('Give a name for the Feature and at least one repo.');
  checkFeatureName(name);
  const parent = resolve(typeof flags.in === 'string' ? flags.in : '.');
  const folder = join(parent, name);
  if (!existsSync(parent)) throw new Refusal(`${parent} is no folder. Make it first, or name another with --in.`);
  if (existsSync(folder)) throw new Refusal(`${folder} exists already. Choose another name, or another folder with --in.`);

  const failures: string[] = [];
  const sources: workspace.Source[] = [];
  for (const repo of given) {
    try {
      const source = workspace.sourceOf(repo, process.cwd());
      const problem = cloneNameProblem(source.name, sources);
      if (problem) throw new Refusal(problem);
      sources.push(source);
    } catch (error) {
      failures.push(`${repo}: ${(error as Error).message}`);
    }
  }

  const around = sources.find((source) => source.checkout && isInside(parent, source.checkout));
  if (around) {
    throw new Refusal(
      `The Feature folder would be inside your checkout ${around.checkout}, which is to stay as it is. Run init elsewhere, or name a folder with --in.`,
    );
  }

  mkdirSync(folder);
  try {
    const repos: Repo[] = [];
    for (const source of sources) {
      try {
        const main = workspace.clone(folder, source);
        const unconfirmed = { role: null, commands: null, gitNetwork: null, proof: null };
        repos.push({ name: source.name, remote: source.url, main, ...unconfirmed });
      } catch (error) {
        failures.push(`${source.url}: ${(error as Error).message}`);
      }
    }
    if (failures.length > 0) {
      throw new Refusal(`Nothing was made, because of these repos:\n${failures.join('\n')}\nPut them right and run init again.`);
    }
    workspace.initRepo(folder);
    writeDocuments(folder, repos);
    writeSettings(folder, decisions);
    workspace.commitAll(folder, `Set up the Feature ${name}`);
    const state: State = { feature: name, repos, approvals: {}, proving: null, log: [] };
    log(state, `init: ${repos.map((repo) => repo.name).join(', ')}`);
    await createState(folder, state);
  } catch (error) {
    rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    throw error;
  }

  console.log(`Feature folder: ${folder}`);
  for (const source of sources) console.log(`  ${source.name}: ${join(folder, source.name)}`);
  console.log('Next: read each clone, confirm its commands with the user, record them with "confirm-repo", then run "prove".');
  return 0;
}

const flagOf = (flags: Flags, name: string) => (typeof flags[name] === 'string' ? flags[name].trim() : '');

/** Which of two flags that rule each other out was given. */
function oneOf(flags: Flags, yes: string, no: string): boolean {
  if (Boolean(flags[yes]) === Boolean(flags[no])) throw new Refusal(`Give either --${yes} or --${no}.`);
  return Boolean(flags[yes]);
}

/** Why the Build cannot start, as far as setting up the Feature goes. */
function obstacles({ repos }: State): string[] {
  return repos.flatMap(({ name, main, role, commands, proof }) => {
    if (!role) return [`${name}: not confirmed yet. Record it with "confirm-repo ${name}".`];
    if (role === 'change' && !commands?.test) {
      return [`${name}: may change and has no test command. Record one with "confirm-repo ${name}".`];
    }
    if (!proof) return [`${name}: its commands have not been run on ${main}. Run "prove".`];
    if (!proof.ok) {
      return [`${name}: "${proof.failure?.command}" failed on ${main}. Correct it with "confirm-repo ${name}", then run "prove".`];
    }
    return [];
  });
}

const verdict = (found: string[]) =>
  found.length === 0
    ? 'Nothing stands in the way of the Build from the setup.'
    : `The Build cannot start yet:\n${found.map((each) => `  ${each}`).join('\n')}`;

export async function recordRepo([name, ...rest]: string[], flags: Flags): Promise<number> {
  if (!name || rest.length > 0) throw new Refusal('Give the name of one repo.');
  const role = oneOf(flags, 'change', 'read-only') ? 'change' : 'read-only';
  const gitNetwork = oneOf(flags, 'git-network', 'no-git-network');
  const commands: Commands = {
    install: flagOf(flags, 'install'),
    typecheck: flagOf(flags, 'typecheck'),
    test: flagOf(flags, 'test'),
  };
  const folder = findFeatureFolder(process.cwd());
  const found = await updateState(folder, (state) => {
    const repo = state.repos.find((each) => each.name === name);
    if (!repo) {
      const names = state.repos.map((each) => each.name).join(', ');
      throw new Refusal(`The Feature has no repo "${name}". The repos are: ${names}.`);
    }
    const branch = workspace.integrationBranchOf(state.feature);
    const clonePath = join(folder, name);
    if (role === 'change') workspace.ensureBranch(clonePath, branch, repo.main);
    else workspace.removeBranch(clonePath, branch, repo.main);
    if (JSON.stringify(repo.commands) !== JSON.stringify(commands)) repo.proof = null;
    Object.assign(repo, { role, gitNetwork, commands });
    log(state, `confirm-repo ${name}: ${JSON.stringify({ role, gitNetwork, ...commands })}`);
    return obstacles(state);
  });

  console.log(`${name}: ${role === 'change' ? 'may change' : 'read-only'}`);
  for (const [kind, command] of Object.entries(commands)) console.log(`  ${kind}: ${command || '(none)'}`);
  console.log(`  git network access: ${gitNetwork ? 'yes' : 'no'}`);
  console.log(verdict(found));
  return 0;
}

const commandsOf = ({ install, typecheck, test }: Commands) => [install, typecheck, test].filter(Boolean);

/** Marks that this process runs the commands, and returns the repos that have any recorded. */
function startProving(folder: string) {
  return updateState(folder, (state) => {
    if (state.proving && isAlive(state.proving.pid)) {
      throw new Refusal(`"prove" is running already, as process ${state.proving.pid}. Wait for it to end.`);
    }
    const recorded = state.repos.flatMap(({ name, main, commands }) => (commands ? [{ name, main, commands }] : []));
    if (recorded.length === 0) throw new Refusal('No commands are recorded yet. Record them with "confirm-repo <name>" first.');
    for (const { name, main } of recorded) {
      const clonePath = join(folder, name);
      if (workspace.checkedOutBranch(clonePath) !== main) {
        throw new Refusal(`${clonePath} is not on ${main}. Put it back with: git -C "${clonePath}" switch ${main}`);
      }
    }
    state.proving = { pid: process.pid, startedAt: new Date().toISOString() };
    log(state, 'prove: started');
    return { recorded, branch: workspace.integrationBranchOf(state.feature) };
  });
}

export async function prove(given: string[]): Promise<number> {
  if (given.length > 0) throw new Refusal('"prove" takes no arguments. It runs the commands of every repo.');
  const folder = findFeatureFolder(process.cwd());
  const { recorded, branch } = await startProving(folder);
  try {
    for (const { name, main, commands } of recorded) {
      const clonePath = join(folder, name);
      try {
        workspace.fetchMain(clonePath, main);
        // Under the lock, so that "confirm-repo" does not make or remove the branch meanwhile.
        await updateState(folder, () => workspace.fastForward(clonePath, main, branch));
      } catch (error) {
        if (!(error instanceof Refusal)) throw error;
        console.error(`Refused: ${name}: ${error.message}`);
        // An earlier result says nothing about the main branch as it is now.
        await updateState(folder, (state) => {
          state.repos.find((each) => each.name === name)!.proof = null;
          log(state, `prove ${name}: refused`);
        });
        continue;
      }
      const commit = workspace.headCommit(clonePath);
      console.log(`${name}: running the commands on ${main}`);
      const failure = await runChecks(commandsOf(commands), clonePath);
      const current = await updateState(folder, (state) => {
        const repo = state.repos.find((each) => each.name === name)!;
        // Commands recorded meanwhile have not been run.
        if (JSON.stringify(repo.commands) !== JSON.stringify(commands)) return false;
        repo.proof = failure ? { commit, ok: false, failure } : { commit, ok: true };
        log(state, `prove ${name}: ${failure ? `"${failure.command}" failed` : 'passed'}`);
        return true;
      });
      if (!current) console.log(`${name}: new commands were recorded meanwhile, so this result is dropped.`);
      else if (!failure) console.log(`${name}: passed`);
      else console.log(`${name}: "${failure.command}" exited ${failure.exitCode}\n${failure.output}`);
    }
  } finally {
    await updateState(folder, (state) => {
      if (state.proving?.pid === process.pid) state.proving = null;
    });
  }
  const found = await updateState(folder, obstacles);
  console.log(verdict(found));
  return found.length === 0 ? 0 : 1;
}

export async function open(given: string[]): Promise<number> {
  if (given.length > 0) throw new Refusal('"open" takes no arguments.');
  const folder = findFeatureFolder(process.cwd());
  const { feature } = await readState(folder);
  try {
    const terminal = process.env.HC_TERMINAL_ID;
    if (!terminal) throw new Error('This is no Herdr terminal, as HC_TERMINAL_ID is not set.');
    const space = herdr.spaceOf(terminal);
    herdr.openTab({ space, name: feature, folder, argv: ['claude', '--plugin-dir', plugin], focus: true });
  } catch (error) {
    throw new Refusal(
      `No tab could be opened. ${(error as Error).message}\nStart it by hand: cd "${folder}", then run: claude --plugin-dir "${plugin}"`,
    );
  }
  console.log(`Opened the tab "${feature}" in ${folder}. Go on there.`);
  return 0;
}

function documentOf(name: string | undefined, rest: string[], usage: string): DocumentKind {
  const kind = documentKinds.find((each) => each === name);
  if (!kind || rest.length > 0) throw new Refusal(`Name the document: spec, design or breakdown.\nUsage: ${usage}`);
  return kind;
}

/** Why the document as these files are cannot be approved. */
function problemsOf(folder: string, state: State, kind: DocumentKind, files: File[]): string[] {
  const { present, place, restsOn } = documents[kind];
  const problems: string[] = [];
  if (!present(files.map((file) => file.path))) problems.push(`There is no ${place}. Write it first.`);
  for (const under of restsOn) {
    const standing = standingOf(folder, state.approvals, under);
    if (standing.status === 'approved') continue;
    const why = standing.status === 'lapsed' ? `lapsed: ${standing.why}` : standing.status;
    problems.push(`The ${documents[under].title} is ${why}. Approve it first: show ${under}, then approve ${under} <fingerprint>.`);
  }
  const text = (path: string) => files.find((file) => file.path === path)?.content.toString('utf8');
  if (kind === 'design' && text('docs/design.md') !== undefined) problems.push(...designProblems(text('docs/design.md')!));
  if (kind === 'breakdown') {
    const onDisk = (of: DocumentKind, path: string) =>
      filesOf(folder, of).find((file) => file.path === path)?.content.toString('utf8') ?? '';
    const tickets = files.map(({ path, content }) => ({
      name: path.slice('docs/issues/'.length, -'.md'.length),
      markdown: content.toString('utf8'),
    }));
    const spec = onDisk('spec', 'docs/spec.md');
    const design = onDisk('design', 'docs/design.md');
    problems.push(...readBreakdown({ tickets, spec, design, repos: state.repos, folder }).problems);
  }
  return problems;
}

const listed = (lines: string[]) => lines.map((line) => `  ${line}`).join('\n');

export async function show([name, ...rest]: string[]): Promise<number> {
  const kind = documentOf(name, rest, 'show <spec|design|breakdown>');
  const folder = findFeatureFolder(process.cwd());
  const state = await readState(folder);
  const files = filesOf(folder, kind);
  for (const { path, content } of files) {
    console.log(`===== ${path}`);
    console.log(isText(content) ? content.toString('utf8') : `(not text, ${content.length} bytes)`);
  }

  const approval = state.approvals[kind];
  if (approval) {
    const changes = changesSince(folder, kind, approval);
    console.log(`===== Changes since it was approved: ${changes.length === 0 ? 'none' : ''}`);
    for (const { path, how } of changes) {
      console.log(`${how}: ${path}`);
      if (how === 'changed') console.log(workspace.changesFrom(folder, approval.commit, path));
    }
  }

  const problems = problemsOf(folder, state, kind, files);
  if (problems.length > 0) console.log(`===== Approving it would be refused:\n${listed(problems)}`);
  if (files.length > 0) console.log(`===== Fingerprint: ${fingerprintOf(files)}`);
  return 0;
}

export async function approve([name, given, ...rest]: string[]): Promise<number> {
  const usage = 'approve <spec|design|breakdown> <fingerprint>';
  const kind = documentOf(name, rest, usage);
  if (!given) throw new Refusal(`Give the fingerprint that "show ${kind}" printed.\nUsage: ${usage}`);
  const folder = findFeatureFolder(process.cwd());
  const { title, roots, belongs, restsOn, present } = documents[kind];

  const commit = await updateState(folder, (state) => {
    const files = filesOf(folder, kind);
    const fingerprint = fingerprintOf(files);
    const problems = problemsOf(folder, state, kind, files);
    const changed = () =>
      `What is there now is not what was shown as ${given}. Run "show ${kind}" again, and approve what it prints.`;
    if (present(files.map((file) => file.path)) && fingerprint !== given) problems.unshift(changed());
    if (problems.length > 0) throw new Refusal(`The ${title} is not approved:\n${listed(problems)}`);

    const message = `Feature ${state.feature}: approve the ${title}`;
    const commit = workspace.commitOnly(folder, roots, belongs, files.map((file) => file.path), message);
    const held = files.map(({ path }) => ({ path, content: workspace.fileAt(folder, commit, path) }));
    if (fingerprintOf(held) !== fingerprint) throw new Refusal(changed());

    state.approvals[kind] = {
      commit,
      fingerprint,
      restsOn: Object.fromEntries(restsOn.map((under) => [under, state.approvals[under]!.fingerprint])),
      at: new Date().toISOString(),
    };
    log(state, `approve ${kind}: ${fingerprint} at ${commit}`);
    return commit;
  });

  console.log(`The ${title} is approved, as of commit ${commit.slice(0, 10)}.`);
  return 0;
}

const standingLine = (standing: Standing) =>
  standing.status === 'lapsed' ? `lapsed, as ${standing.why}` : standing.status;

export async function status(given: string[]): Promise<number> {
  if (given.length > 0) throw new Refusal('"status" takes no arguments.');
  const folder = findFeatureFolder(process.cwd());
  const state = await readState(folder);
  console.log(`Feature ${state.feature}`);
  console.log('Repos:');
  for (const { name, role } of state.repos) {
    console.log(`  ${name}: ${role === 'change' ? 'may change' : (role ?? 'not confirmed')}`);
  }
  console.log(verdict(obstacles(state)));
  console.log('Documents:');
  for (const kind of documentKinds) {
    console.log(`${documents[kind].title}: ${standingLine(standingOf(folder, state.approvals, kind))}`);
  }
  return 0;
}

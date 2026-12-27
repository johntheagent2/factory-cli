import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { Refusal } from './refusal.ts';
import { runChecks } from './checks.ts';
import { createState, findFeatureFolder, isAlive, readState, log, stateName, updateState, type Commands, type DocumentKind, type Repo, type State, type Ticket } from './state.ts';
import * as workspace from './workspace.ts';
import { designProblems, readBreakdown, sectionOf } from './tickets.ts';
import { guardSettings, implementerArgv, plugin, reportsOf, worktreeOf } from './sessions.ts';
import * as herdr from './herdr.ts';
import {
  approvedFiles,
  changesSince,
  documentKinds,
  documents,
  due,
  filesOf,
  fingerprintOf,
  isText,
  settle,
  standingOf,
  stepAfter,
  stepWhenMoved,
  type Due,
  type File,
  type Standing,
} from './lifecycle.ts';

type Flags = Record<string, string | boolean | undefined>;

const layout = join(import.meta.dirname, 'layout');

/** The instructions that tell the pinned skills where the Spec and Tickets go. */
const instructions = {
  'CLAUDE.md': 'CLAUDE.md',
  'docs/agents/issue-tracker.md': 'issue-tracker.md',
  'docs/agents/domain.md': 'domain.md',
};

/** The settings of the Orchestrator: the guard, and for each of these commands Claude Code asks the user. */
function writeSettings(folder: string, decisions: string[]): void {
  // Anywhere in the line, as a rule that starts with the program is passed by `bash -c "..."`, and with nothing before
  // the name, so that a quoted one is asked about too.
  const ask = decisions.flatMap((name) => ['Bash', 'PowerShell'].map((shell) => `${shell}(*factory.ts*${name}*)`));
  mkdirSync(join(folder, '.claude'));
  writeFileSync(join(folder, '.claude/settings.json'), `${JSON.stringify({ permissions: { ask }, ...guardSettings(folder, 'orchestrator') }, null, 2)}\n`);
}

function writeDocuments(folder: string, repos: Repo[]): void {
  const ignored = [...repos.map(({ name }) => `/${name}/`), '/worktrees/', '/reports/', '/sessions/', '/.archify/', `/${stateName}*`];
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
const taken = ['.git', '.gitignore', '.claude', 'CLAUDE.md', 'docs', 'worktrees', 'reports', 'sessions', stateName];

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
    const state: State = { feature: name, repos, approvals: {}, proving: null, build: null, orchestrator: null, tickets: [], log: [] };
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

function refuseOnceBuilding({ build }: State): void {
  if (build) {
    throw new Refusal('The Build has started, so the roles and commands of the repos are settled. Go on with "next".');
  }
}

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
    refuseOnceBuilding(state);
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
    refuseOnceBuilding(state);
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
  if (state.build) console.log(ticketReport(folder, state));
  return 0;
}

/** Why nothing may start or merge: the documents that are not approved as they are. */
function baselineProblems(folder: string, state: State): string[] {
  return documentKinds.flatMap((kind) => {
    const standing = standingOf(folder, state.approvals, kind);
    if (standing.status === 'approved') return [];
    return [
      `The ${documents[kind].title} is ${standingLine(standing)}. Approve it (show ${kind}, then approve ${kind} <fingerprint>), or put it back as it was approved.`,
    ];
  });
}

/** The Tickets of the approved breakdown, none of them started. */
function ticketsOf(folder: string, state: State): Ticket[] {
  const approved = (kind: DocumentKind) =>
    approvedFiles(folder, kind, state.approvals[kind]!.commit).map(({ path, content }) => ({
      path,
      text: content.toString('utf8'),
    }));
  const textOf = (kind: DocumentKind, path: string) => approved(kind).find((file) => file.path === path)!.text;
  const files = approved('breakdown').map(({ path, text }) => ({
    name: path.slice('docs/issues/'.length, -'.md'.length),
    markdown: text,
  }));
  const { tickets, problems } = readBreakdown({
    tickets: files,
    spec: textOf('spec', 'docs/spec.md'),
    design: textOf('design', 'docs/design.md'),
    repos: state.repos,
    folder,
  });
  if (problems.length > 0) throw new Refusal(`The Build cannot start:\n${listed(problems)}`);
  return tickets.map((ticket) => ({
    ...ticket,
    repo: ticket.repo!,
    state: 'waiting',
    step: null,
    job: null,
    sessions: {},
    report: null,
    failure: null,
    checked: null,
    merge: null,
  }));
}

export async function build(given: string[]): Promise<number> {
  if (given.length > 0) throw new Refusal('"build" takes no arguments.');
  const folder = findFeatureFolder(process.cwd());
  const message = await updateState(folder, (state) => {
    if (state.build) return `The Build started already, at ${state.build.startedAt}. Nothing changed. Go on with "next".`;
    if (state.proving && isAlive(state.proving.pid)) throw new Refusal('"prove" is running. Wait for it to end.');
    const problems = [...obstacles(state), ...baselineProblems(folder, state)];
    if (problems.length > 0) throw new Refusal(`The Build cannot start yet:\n${listed(problems)}`);
    state.tickets = ticketsOf(folder, state);
    settle(state.tickets);
    state.build = { startedAt: new Date().toISOString() };
    state.orchestrator = process.env.HC_TERMINAL_ID ?? null;
    log(state, `build: ${state.tickets.map((ticket) => ticket.name).join(', ')}`);
    return `The Build has started, with ${state.tickets.length} Ticket(s). Go on with "next".`;
  });
  console.log(message);
  return 0;
}

const ticketNamed = (state: State, name: string) => state.tickets.find((ticket) => ticket.name === name)!;

/** Whether this process still has the Ticket marked for this job. */
const marked = (ticket: Ticket, kind: Due['kind']) => ticket.job?.kind === kind && ticket.job.pid === process.pid;

/** Marks what is due as this command's, before it is done. */
function claim(state: State, { kind, ticket }: Due): void {
  ticket.job = { kind, pid: process.pid };
  if (ticket.state === 'ready') {
    ticket.state = 'running';
    ticket.step = 'build';
    ticket.sessions.implementer = { id: randomUUID(), terminal: null, tab: null, closed: false };
    log(state, `${ticket.name}: opening a tab for its Implementer`);
  }
  if (kind === 'merge') ticket.merge = { onto: ticket.checked!.base, commit: ticket.checked!.commit };
}

/** One thing that is due, of one Ticket. A name added to `skipped` is not tried again by this command. */
type Action = (folder: string, name: string, skipped: Set<string>) => Promise<void>;

/** Herdr shows the tab of a terminal a moment after it has started it. */
async function tabShowing(terminal: string) {
  for (let tries = 0; tries < 20; tries++) {
    const tab = herdr.tabOf({ id: null, terminal });
    if (tab) return tab;
    await delay(250);
  }
}

const openSession: Action = async (folder, name, skipped) => {
  const state = await readState(folder);
  const ticket = ticketNamed(state, name);
  const session = ticket.sessions.implementer!;
  let terminal = session.terminal;
  try {
    // A command that was ended may have started the session without recording it.
    terminal ??= herdr.terminalLabelled('factory.session', session.id) ?? null;
  } catch (error) {
    // The mark stays, so that the next "next" looks again before it starts anything.
    skipped.add(name);
    console.log(`${name}: Herdr could not be asked for its session. ${(error as Error).message}`);
    return;
  }
  try {
    if (!terminal) {
      const parent = state.orchestrator;
      if (!parent) throw new Error('No Herdr terminal has run "build" or "next", so there is no window to open a tab in.');
      const space = herdr.spaceOf(parent);
      const worktree = worktreeOf(folder, name);
      workspace.addWorktree(
        join(folder, ticket.repo),
        worktree,
        workspace.ticketBranchOf(state.feature, name),
        workspace.integrationBranchOf(state.feature),
      );
      const argv = implementerArgv(folder, state, ticket, session.id);
      const labels = {
        'herdr.space': space,
        'factory.feature': state.feature,
        'factory.ticket': name,
        'factory.session': session.id,
      };
      terminal = herdr.startSession({ folder: worktree, parent, labels, argv });
    }
  } catch (error) {
    skipped.add(name);
    await updateState(folder, (now) => {
      const current = ticketNamed(now, name);
      if (!marked(current, 'open')) return;
      Object.assign(current, { state: 'ready', step: null, job: null, sessions: {} });
      log(now, `${name}: no tab could be opened`);
    });
    console.log(`${name}: no tab could be opened. ${(error as Error).message}\n  "next" tries again when it is run again.`);
    return;
  }

  await updateState(folder, (now) => {
    ticketNamed(now, name).sessions.implementer!.terminal = terminal;
    log(now, `${name}: its Implementer runs in terminal ${terminal}`);
  });
  let tab: string | null = null;
  try {
    tab = (await tabShowing(terminal))?.id ?? null;
    if (tab) herdr.renameTab(tab, name);
  } catch (error) {
    console.log(`${name}: its tab could not be named. ${(error as Error).message}`);
  }
  await updateState(folder, (now) => {
    const current = ticketNamed(now, name);
    current.sessions.implementer!.tab = tab;
    if (marked(current, 'open')) current.job = null;
  });
  console.log(`${name}: opened a tab for its Implementer`);
};

/** Merges the integration branch into the Ticket's and runs the repo's commands there, without the lock. */
async function checkWorktree(folder: string, state: State, ticket: Ticket) {
  const worktree = worktreeOf(folder, ticket.name);
  const branch = workspace.ticketBranchOf(state.feature, ticket.name);
  const integration = workspace.integrationBranchOf(state.feature);
  const failed = (reason: string, output: string) => ({ failure: { reason, output }, base: '', head: null });

  if (workspace.checkedOutBranch(worktree) !== branch) return failed(`its worktree is not on ${branch}`, worktree);
  workspace.abortMerge(worktree);
  const dirty = workspace.uncommitted(worktree);
  if (dirty) return failed('its worktree has changes that are not committed', dirty);
  const base = workspace.commitOf(join(folder, ticket.repo), `refs/heads/${integration}`);
  const conflicts = workspace.mergeInto(worktree, base, `Merge ${integration} into ${branch}`);
  if (conflicts.length > 0) return failed(`merging ${integration} into it conflicts`, conflicts.join('\n'));

  const head = workspace.headCommit(worktree);
  console.log(`${ticket.name}: running the checks`);
  const commands = commandsOf(state.repos.find((repo) => repo.name === ticket.repo)!.commands!);
  const failure = await runChecks(commands, worktree);
  if (!failure) return { failure: null, base, head };
  return { failure: { reason: `"${failure.command}" exited ${failure.exitCode}`, output: failure.output }, base, head };
}

const check: Action = async (folder, name) => {
  const state = await readState(folder);
  const { failure, base, head } = await checkWorktree(folder, state, ticketNamed(state, name));
  const outcome = await updateState(folder, (now) => {
    const ticket = ticketNamed(now, name);
    if (!marked(ticket, 'checks')) return null;
    ticket.job = null;
    // A result for a Ticket that has moved since, or for commits that are not there any more, moves nothing on.
    if (ticket.state !== 'running' || ticket.step !== 'checks') return null;
    if (head && workspace.headCommit(worktreeOf(folder, name)) !== head) return null;
    if (failure) {
      ticket.failure = failure;
      log(now, `${name}: ${failure.reason}`);
      return `${name}: ${failure.reason}`;
    }
    ticket.checked = { base, commit: head! };
    ticket.step = stepAfter('checks');
    log(now, `${name}: the checks passed on ${head}`);
    return `${name}: the checks passed`;
  });
  console.log(outcome ?? `${name}: it moved while the checks ran, so their result is dropped`);
};

const merge: Action = async (folder, name) => {
  const state = await readState(folder);
  const ticket = ticketNamed(state, name);
  const clonePath = join(folder, ticket.repo);
  const integration = workspace.integrationBranchOf(state.feature);
  const { onto, commit } = ticket.merge!;
  // A command that was ended may have merged without recording it.
  const done =
    workspace.contains(clonePath, integration, commit) ||
    workspace.mergeCommit(clonePath, integration, onto, commit, `Merge ${name}: ${ticket.title}`);
  await updateState(folder, (now) => {
    const current = ticketNamed(now, name);
    current.job = null;
    current.merge = null;
    if (done) {
      Object.assign(current, { state: 'merged', step: null });
      settle(now.tickets);
      log(now, `${name}: merged ${commit} into ${integration}`);
    } else {
      Object.assign(current, { step: stepWhenMoved, checked: null });
      log(now, `${name}: ${integration} moved since its checks`);
    }
  });
  console.log(done ? `${name}: merged` : `${name}: ${integration} moved since its checks, which run again`);
};

/** Closes the tab of a merged Ticket, if it holds no terminal that the script did not start. */
const closeSession: Action = async (folder, name, skipped) => {
  const state = await readState(folder);
  const session = ticketNamed(state, name).sessions.implementer!;
  const started = new Set(state.tickets.flatMap((ticket) => Object.values(ticket.sessions).map((each) => each.terminal)));
  let closed = false;
  try {
    const tab = herdr.tabOf({ id: session.tab, terminal: session.terminal! });
    const ours = !tab || tab.terminals.every((each) => started.has(each.terminal));
    if (tab && ours) herdr.closeTab(tab.id);
    closed = ours;
    console.log(`${name}: its tab is ${ours ? 'closed' : 'left open, as it holds a terminal that the script did not start'}`);
  } catch (error) {
    console.log(`${name}: its tab could not be closed. ${(error as Error).message}`);
  }
  if (!closed) skipped.add(name);
  await updateState(folder, (now) => {
    const current = ticketNamed(now, name);
    current.job = null;
    if (!closed) return;
    current.sessions.implementer!.closed = true;
    log(now, `${name}: its tab is closed`);
  });
};

const actions: Record<Due['kind'], Action> = { open: openSession, checks: check, merge, close: closeSession };

export async function next(given: string[]): Promise<number> {
  if (given.length > 0) throw new Refusal('"next" takes no arguments.');
  const folder = findFeatureFolder(process.cwd());
  await updateState(folder, (state) => {
    if (!state.build) throw new Refusal('The Build has not started. Start it with "build".');
    state.orchestrator = process.env.HC_TERMINAL_ID ?? state.orchestrator;
  });

  const skipped = new Set<string>();
  for (;;) {
    const found = await updateState(folder, (state) => {
      settle(state.tickets);
      const found = due(state.tickets, baselineProblems(folder, state).length > 0, skipped, isAlive);
      if (!found) return;
      claim(state, found);
      return { kind: found.kind, name: found.ticket.name };
    });
    if (!found) break;
    await actions[found.kind](folder, found.name, skipped);
  }
  console.log(ticketReport(folder, await readState(folder)));
  return 0;
}

const indented = (text: string, by: string) => text.split(/\r?\n/).map((line) => `${by}${line}`).join('\n');

/** Who or what a Ticket waits for. */
function waitsFor(state: State, ticket: Ticket, frozen: boolean): string | null {
  const approvals = 'the documents to be approved as they are';
  if (ticket.state === 'merged') return null;
  if (ticket.state === 'waiting') {
    const merged = new Set(state.tickets.filter((each) => each.state === 'merged').map((each) => each.name));
    return `${ticket.dependencies.filter((name) => !merged.has(name)).join(', ')} to be merged`;
  }
  if (ticket.state === 'ready') return frozen ? approvals : 'a free place';
  const busy = ticket.job && isAlive(ticket.job.pid) ? ticket.job.kind : null;
  if (ticket.failure) return `the Orchestrator, as ${ticket.failure.reason}`;
  if (ticket.step === 'build') return "the Implementer's report";
  if (ticket.step === 'checks') return busy ? 'the checks, which are running' : '"next", to run the checks';
  return frozen ? approvals : 'the merge';
}

/** What may need somebody about a session that has not reported. */
function sessionProblem(terminal: string): string | null {
  let standing;
  try {
    standing = herdr.standingOf(terminal);
  } catch (error) {
    return `Herdr could not be asked how it is. ${(error as Error).message}`;
  }
  if (!standing) return null;
  const { how, message } = standing;
  if (how === 'blocked') {
    return message === 'trust this folder'
      ? 'waits for you in its tab: Claude Code asks whether to trust the folder'
      : `is at a prompt (${message || 'unknown'}), and waits for you in its tab`;
  }
  if (how === 'error') return `failed: ${message}`;
  if (how === 'done') return 'finished its turn without a report. Read in its tab what it needs';
  return 'has ended without a report';
}

/** Where every Ticket stands, as "status" and "next" print it. */
function ticketReport(folder: string, state: State): string {
  const problems = baselineProblems(folder, state);
  const lines = problems.length > 0 ? [`Nothing starts or merges:\n${listed(problems)}`] : [];
  lines.push('Tickets:');
  for (const ticket of state.tickets) {
    lines.push(`  ${ticket.name}: ${ticket.state}${ticket.step ? `, step ${ticket.step}` : ''}`);
    const session = ticket.sessions.implementer;
    if (session?.terminal && !session.closed) {
      lines.push(`    tab: "${ticket.name}" (terminal ${session.terminal})`);
    }
    const waiting = waitsFor(state, ticket, problems.length > 0);
    if (waiting) lines.push(`    waits for: ${waiting}`);
    if (ticket.failure) lines.push(indented(ticket.failure.output, '      '));
    if (ticket.state === 'running' && ticket.step === 'build' && session?.terminal) {
      const problem = sessionProblem(session.terminal);
      if (problem) lines.push(`    session: ${problem}`);
    }
    if (ticket.report) lines.push(`    choices made alone:\n${indented(ticket.report.choices, '      ')}`);
  }
  return lines.join('\n');
}

/** The Ticket whose worktree this folder is in. */
function ticketIn(folder: string, from: string): string {
  const path = relative(join(realpathSync.native(folder), 'worktrees'), realpathSync.native(from));
  const [name] = path.split(sep);
  if (!name || name === '..' || isAbsolute(path)) {
    throw new Refusal('Run "report-done" in the worktree of your Ticket.');
  }
  return name;
}

export async function reportDone([file, ...rest]: string[]): Promise<number> {
  if (!file || rest.length > 0) throw new Refusal('Give the file that holds your report.\nUsage: report-done <file>');
  const folder = findFeatureFolder(process.cwd());
  const name = ticketIn(folder, process.cwd());
  const worktree = worktreeOf(folder, name);
  const reports = reportsOf(folder, name);
  const path = resolve(file);

  const orchestrator = await updateState(folder, (state) => {
    const ticket = state.tickets.find((each) => each.name === name);
    if (!ticket) throw new Refusal(`The Build has no Ticket "${name}".`);
    if (ticket.state !== 'running' || ticket.step !== 'build') {
      const step = ticket.step ? `, at step ${ticket.step}` : '';
      throw new Refusal(`No report is expected: ${name} is ${ticket.state}${step}. End your turn.`);
    }
    const within = existsSync(path) && statSync(path).isFile() ? relative(realpathSync.native(reports), realpathSync.native(path)) : null;
    if (within === null || within.startsWith('..') || isAbsolute(within)) {
      throw new Refusal(`${path} is no file of your report folder. Write the report in ${reports} and give its path.`);
    }
    const choices = sectionOf(readFileSync(path, 'utf8'), 'Choices made alone')?.join('\n').trim();
    if (!choices) {
      throw new Refusal('The report needs a section "## Choices made alone". Write "None" in it if there is nothing to list.');
    }
    const branch = workspace.ticketBranchOf(state.feature, name);
    if (workspace.checkedOutBranch(worktree) !== branch) {
      throw new Refusal(`The worktree is not on ${branch}. Put your commits on that branch and check it out.`);
    }
    const dirty = workspace.uncommitted(worktree);
    if (dirty) throw new Refusal(`There is work that is not committed. Commit it, or remove it, and report again:\n${dirty}`);
    if (workspace.commitsBeyond(worktree, workspace.integrationBranchOf(state.feature)) === 0) {
      throw new Refusal(`${branch} has no commit of your own. Commit your work and report again.`);
    }
    ticket.report = { path, choices, at: new Date().toISOString() };
    ticket.step = stepAfter('build');
    ticket.job = null;
    log(state, `${name}: reported done, ${path}`);
    return state.orchestrator;
  });

  console.log(`${name}: your report is taken. The checks come next, which you need not wait for. End your turn.`);
  if (orchestrator) {
    try {
      herdr.send(orchestrator, `${name}: its Implementer reported done. Run "next".`);
    } catch (error) {
      console.log(`The Orchestrator could not be told, and will see the report anyway. ${(error as Error).message}`);
    }
  }
  return 0;
}

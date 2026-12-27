import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { Refusal } from './refusal.ts';
import { runChecks } from './checks.ts';
import { createState, findFeatureFolder, isAlive, log, stateName, updateState, type Commands, type Repo, type State } from './state.ts';
import * as workspace from './workspace.ts';

type Flags = Record<string, string | boolean | undefined>;

const layout = join(import.meta.dirname, 'layout');

/** The instructions that tell the pinned skills where the Spec and Tickets go. */
const instructions = {
  'CLAUDE.md': 'CLAUDE.md',
  'docs/agents/issue-tracker.md': 'issue-tracker.md',
  'docs/agents/domain.md': 'domain.md',
};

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

export async function init([name, ...given]: string[], flags: Flags): Promise<number> {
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
    workspace.commitAll(folder, `Set up the Feature ${name}`);
    const state: State = { feature: name, repos, proving: null, log: [] };
    log(state, `init: ${repos.map((repo) => repo.name).join(', ')}`);
    await createState(folder, state);
  } catch (error) {
    rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    throw error;
  }

  console.log(`Feature folder: ${folder}`);
  for (const source of sources) console.log(`  ${source.name}: ${join(folder, source.name)}`);
  console.log('Next: read each clone, confirm its commands with the user, record them with "repo", then run "prove".');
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
    if (!role) return [`${name}: not confirmed yet. Record it with "repo ${name}".`];
    if (role === 'change' && !commands?.test) {
      return [`${name}: may change and has no test command. Record one with "repo ${name}".`];
    }
    if (!proof) return [`${name}: its commands have not been run on ${main}. Run "prove".`];
    if (!proof.ok) {
      return [`${name}: "${proof.failure?.command}" failed on ${main}. Correct it with "repo ${name}", then run "prove".`];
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
    log(state, `repo ${name}: ${JSON.stringify({ role, gitNetwork, ...commands })}`);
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
    if (recorded.length === 0) throw new Refusal('No commands are recorded yet. Record them with "repo <name>" first.');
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
        // Under the lock, so that "repo" does not make or remove the branch meanwhile.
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

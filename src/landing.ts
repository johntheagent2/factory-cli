/**
 * The landing, once every changed repo is approved: "catch-up" brings the main branch into the integration branch,
 * "land-repo" pushes what the user approved to a new branch of the remote, and "save-pr" keeps the text for its PR with the
 * documents. Nothing here opens or merges a PR, and the main branch is never pushed to.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { unsettled } from './blockers.ts';
import { commitNotes } from './lifecycle.ts';
import { endCommands, endCommandsWhenInterrupted, runChecks } from './checks.ts';
import { addFixTicket, approvalHolds, changedRepos, unmerged } from './final.ts';
import { baselineProblems, commandsOf, listed } from './next.ts';
import { finalNameOf, worktreeOf } from './places.ts';
import { Refusal } from './refusal.ts';
import { findFeatureFolder, isAlive, log, oneWorktreeAtATime, readState, updateState, type Landing, type Repo, type State } from './state.ts';
import * as workspace from './workspace.ts';

const short = (commit: string) => commit.slice(0, 10);

/** Without what a remote's URL may hold that is secret: the user with its password, and a query. */
const redact = (text: string) =>
  text.replace(/([a-z][a-z0-9+.-]*:\/\/)[^/\s'"]*@/gi, '$1').replace(/(:\/\/[^\s'"?]*)\?[^\s'"]*/g, '$1?...');

const landingOf = (state: State, repo: string) => state.landings.find((each) => each.repo === repo);

/** What is kept of the landing of a repo, made when there is nothing yet. */
function landingFor(state: State, repo: string): Landing {
  return landingOf(state, repo) ?? state.landings[state.landings.push({ repo, caughtUp: null, pushing: null, pushed: null, text: null }) - 1]!;
}

const headOf = (folder: string, state: State, repo: string) =>
  workspace.commitOf(join(folder, repo), `refs/heads/${workspace.integrationBranchOf(state.feature)}`);

/** Whether the integration branch as it is now is on the remote. A fix Ticket merged since then is not. */
const isPushed = (folder: string, state: State, repo: string) => landingOf(state, repo)?.pushed?.commit === headOf(folder, state, repo);

/** The repos that have something to land, or have landed: a merged PR leaves no diff behind. */
function landingRepos(folder: string, state: State): Repo[] {
  const changed = changedRepos(folder, state);
  return state.repos.filter(({ name, role }) => role === 'change' && (changed.includes(name) || landingOf(state, name)?.pushed));
}

/** Refuses unless the Build stands where the landing is: the one place that says what comes before it. */
function checkReady(folder: string, state: State): void {
  if (!state.build) throw new Refusal('The Build has not started. Start it with "build".');
  if (state.paused) throw new Refusal(`The Build is paused, since ${state.paused.at}. Go on with "resume" when the user says so.`);
  const left = state.tickets.filter((ticket) => ticket.state !== 'merged');
  if (left.length > 0) {
    throw new Refusal(`Not every Ticket is merged: ${left.map((ticket) => ticket.name).join(', ')}. Go on with "next".`);
  }
  const open = state.blockers.filter(unsettled);
  if (open.length > 0) {
    throw new Refusal(`Blocker ${open.map((blocker) => blocker.number).join(' and ')} is open. Bring it to the user first.`);
  }
  const problems = baselineProblems(folder, state);
  if (problems.length > 0) throw new Refusal(`Nothing lands:\n${listed(problems)}`);
  const repos = landingRepos(folder, state);
  if (repos.length === 0) throw new Refusal('No repo has changed, so there is nothing to land.');
  const waiting = repos.filter(({ name }) => !isPushed(folder, state, name) && !approvalHolds(folder, state, name));
  if (waiting.length > 0) {
    throw new Refusal(
      `Nothing lands until every changed repo is approved. Not approved as it is: ${waiting.map((repo) => repo.name).join(', ')}. Bring it to the user: show final <repo>.`,
    );
  }
}

function fetchMain(folder: string, { name, main }: Repo, then: string): string {
  try {
    workspace.fetchMain(join(folder, name), main, then);
  } catch (error) {
    throw new Refusal(`${name}: ${redact((error as Error).message)}`);
  }
  return workspace.commitOf(join(folder, name), `refs/remotes/origin/${main}`);
}

/* catch-up */

/** Merges the main branch into the integration branch of one repo, and moves the branch when the checks pass. */
async function catchUpRepo(folder: string, repo: Repo): Promise<void> {
  const { name, main } = repo;
  const clonePath = join(folder, name);
  const upstream = fetchMain(folder, repo, 'run "catch-up" again');
  const state = await readState(folder);
  const integration = workspace.integrationBranchOf(state.feature);
  const head = headOf(folder, state, name);

  if (workspace.contains(clonePath, integration, upstream)) {
    await updateState(folder, (now) => {
      landingFor(now, name).caughtUp = upstream;
      if (approvalHolds(folder, now, name)) now.finals.find((each) => each.repo === name)!.approval!.commit = head;
    });
    console.log(`${name}: ${main} has not moved beyond what ${integration} holds`);
    return;
  }

  // The worktree of the final review, so that no branch is checked out.
  const worktree = worktreeOf(folder, finalNameOf(name));
  await oneWorktreeAtATime(folder, name, () => {
    if (existsSync(join(worktree, '.git'))) workspace.abortMerge(worktree);
    workspace.addDetachedWorktree(clonePath, worktree, head);
    workspace.clean(worktree);
  });
  const conflicts = workspace.mergeInto(worktree, upstream, `Merge ${main} into ${integration}`);
  const merged = workspace.headCommit(worktree);
  let failure: Awaited<ReturnType<typeof runChecks>>;
  if (conflicts.length === 0) {
    console.log(`${name}: ${main} moved to ${short(upstream)}, and is merged in. Running the checks.`);
    failure = await runChecks(commandsOf(repo.commands!), worktree, async (command) => {
      const cut = await updateState(folder, (now) => {
        if (now.catchingUp?.pid !== process.pid) return false;
        now.catchingUp.command = command;
        return Boolean(now.catchingUp.cut);
      });
      // Paused before the command was recorded, so the pause could not end it.
      if (cut) endCommands(command);
    });
  }

  const said = await updateState(folder, (now) => {
    if (now.paused || now.catchingUp?.cut) return `${name}: the Build was paused meanwhile, so nothing is changed. Run "catch-up" again after "resume".`;
    const landing = landingFor(now, name);
    if (conflicts.length > 0 || failure) {
      landing.caughtUp = null;
      // One that was added meanwhile, as by "send-back", is to be merged first.
      if (unmerged(now, name).length > 0) return `${name}: a fix Ticket is under way already. Run "catch-up" again once it is merged.`;
      const why = conflicts.length > 0
        ? `## Files in conflict\n\n${conflicts.join('\n')}`
        : `The merge has no conflicts, and then "${failure!.command}" exited ${failure!.exitCode}. The end of its output:\n\n\`\`\`\n${failure!.output}\n\`\`\``;
      const text = `The ${main} branch moved, and it cannot be taken in as it is. Merge its commit ${upstream} into your branch (git merge ${upstream}), ${conflicts.length > 0 ? 'resolve the conflicts' : 'make the checks pass'} and commit.\n\n${why}\n`;
      const fix = addFixTicket(folder, now, name, `Take ${main} into ${name}`, text);
      fix.takesIn = upstream;
      const what = conflicts.length > 0 ? `conflicts with ${integration} in ${conflicts.join(', ')}` : `fails "${failure!.command}" once merged in`;
      return `${name}: ${main} ${what}. ${fix.name} is to put it right, and ${integration} stays as it was. Run "next", and "catch-up" again once it is merged.`;
    }
    if (!workspace.moveBranch(clonePath, integration, head, merged)) {
      return `${name}: ${integration} moved while the checks ran, so it is left as it is. Run "catch-up" again.`;
    }
    landing.caughtUp = upstream;
    log(now, `catch-up ${name}: ${main} at ${upstream} merged, ${integration} at ${merged}`);
    const { approval } = now.finals.find((each) => each.repo === name)!;
    if (approvalHolds(folder, now, name)) {
      approval!.commit = merged;
      return `${name}: the checks pass, and the diff is what the user approved. ${integration} is at ${short(merged)}.`;
    }
    approval!.mergedIn = upstream;
    return `${name}: the checks pass, and the diff changed with ${main} merged in, so it waits for the user again: show final ${name}`;
  });
  console.log(said);
}

export async function catchUp(given: string[]): Promise<number> {
  if (given.length > 0) throw new Refusal('"catch-up" takes no arguments. It looks at every changed repo.');
  const folder = findFeatureFolder(process.cwd());
  const { repos, left } = await updateState(folder, (state) => {
    checkReady(folder, state);
    const running = state.catchingUp;
    if (running && isAlive(running.pid)) throw new Refusal(`"catch-up" is running already, as process ${running.pid}. Wait for it to end.`);
    // The command that a dead one left is kept until it is ended.
    state.catchingUp = { pid: process.pid, ...(running?.command && { command: running.command }) };
    log(state, 'catch-up: started');
    return { repos: landingRepos(folder, state).filter(({ name }) => !isPushed(folder, state, name)), left: running?.command };
  });
  const stopListening = endCommandsWhenInterrupted();
  try {
    // What a "catch-up" that was killed left running.
    if (left) endCommands(left);
    for (const repo of repos) await catchUpRepo(folder, repo);
  } finally {
    stopListening();
    await updateState(folder, (state) => {
      if (state.catchingUp?.pid === process.pid) state.catchingUp = null;
    });
  }
  return 0;
}

/* land-repo */

/** Refuses a name that no new branch of the remote may have. */
function checkBranchName(folder: string, repo: Repo, branch: string): void {
  if (!workspace.isBranchName(join(folder, repo.name), branch)) throw new Refusal(`"${branch}" is not a name a branch can have. Ask the user for another.`);
  if (branch.toLowerCase() === repo.main.toLowerCase()) {
    throw new Refusal(`"${branch}" is the main branch, which is never pushed to. Ask the user for the name of a new branch.`);
  }
}

export async function land([name, branch, ...rest]: string[]): Promise<number> {
  if (!name || !branch || rest.length > 0) {
    throw new Refusal('Give the repo and the name of the new branch, which the user confirms.\nUsage: land-repo <repo> <branch>');
  }
  const folder = findFeatureFolder(process.cwd());
  const state = await readState(folder);
  checkReady(folder, state);
  const repos = landingRepos(folder, state);
  const repo = repos.find((each) => each.name === name);
  if (!repo) throw new Refusal(`"${name}" has nothing to land. Repos that changed: ${repos.map((each) => each.name).join(', ')}.`);
  const clonePath = join(folder, name);
  const head = headOf(folder, state, name);
  const landing = landingOf(state, name);
  if (landing?.pushed?.commit === head) {
    if (landing.pushed.branch !== branch) {
      throw new Refusal(`${name} is pushed already, to the branch ${landing.pushed.branch}. There is nothing more to push.`);
    }
    console.log(`${name}: pushed already, to the branch ${branch}.`);
    return 0;
  }
  checkBranchName(folder, repo, branch);

  const remoteHeads = () => {
    try {
      return workspace.remoteHeads(clonePath);
    } catch (error) {
      throw new Refusal(`${name}: the remote could not be asked for its branches. Run "land-repo ${name} ${branch}" again.\n${redact((error as Error).message)}`);
    }
  };
  const record = async () => {
    await updateState(folder, (now) => {
      Object.assign(landingFor(now, name), { pushing: null, pushed: { branch, commit: head, at: new Date().toISOString() }, text: null });
      log(now, `land-repo ${name}: ${head} pushed to ${branch}`);
    });
    console.log(`${name}: pushed ${short(head)} to the branch ${branch}. Run "status" for what comes next.`);
    return 0;
  };

  const there = remoteHeads();
  // A push that was cut off, or whose answer was lost, has arrived.
  if (landing?.pushing?.branch === branch && there.get(branch) === head) return record();

  const upstream = fetchMain(folder, repo, `run "land-repo ${name} ${branch}" again`);
  const behind = repos.filter(({ name }) => !isPushed(folder, state, name) && !landingOf(state, name)?.caughtUp);
  if (landing?.caughtUp !== upstream || behind.length > 0) {
    throw new Refusal(
      landing?.caughtUp && landing.caughtUp !== upstream
        ? `The ${repo.main} branch of ${name} moved since "catch-up". Run "catch-up", then "land-repo".`
        : 'Run "catch-up" first, which takes the main branch in.',
    );
  }
  const taken = [...there.keys()].find((each) => each.toLowerCase() === branch.toLowerCase());
  if (taken) throw new Refusal(`The remote of ${name} already has a branch "${taken}", which is left as it is. Ask the user for another name.`);

  await updateState(folder, (now) => {
    checkReady(folder, now);
    if (headOf(folder, now, name) !== head) throw new Refusal(`The integration branch of ${name} moved meanwhile. Run "status".`);
    landingFor(now, name).pushing = { branch, commit: head };
    log(now, `land-repo ${name}: pushing ${head} to ${branch}`);
  });
  let failure = '';
  try {
    workspace.push(clonePath, head, branch);
  } catch (error) {
    failure = redact((error as Error).message);
  }
  // A push that failed or was cut off can have arrived all the same.
  const after = remoteHeads().get(branch);
  if (after === head) return record();
  throw new Refusal(
    `${name} is not pushed: the remote ${after ? `holds ${after} on` : 'has no branch'} ${branch}. Put right what git says, and run "land-repo" again.\n${failure}`,
  );
}

/* save-pr */

const textPath = (repo: string) => `docs/pr/${repo}.md`;

export async function savePr([name, ...rest]: string[]): Promise<number> {
  if (!name || rest.length > 0) throw new Refusal('Name one repo.\nUsage: save-pr <repo>');
  const folder = findFeatureFolder(process.cwd());
  const path = textPath(name);
  await updateState(folder, (state) => {
    checkReady(folder, state);
    const repos = landingRepos(folder, state);
    if (!repos.some((repo) => repo.name === name)) {
      throw new Refusal(`"${name}" has no PR to write. Repos that changed: ${repos.map((repo) => repo.name).join(', ')}.`);
    }
    const unpushed = repos.filter((repo) => !isPushed(folder, state, repo.name)).map((repo) => repo.name);
    if (unpushed.length > 0) throw new Refusal(`Push every changed repo first, with "land-repo": ${unpushed.join(', ')}.`);
    const file = join(folder, path);
    if (!existsSync(file) || !readFileSync(file, 'utf8').trim()) {
      throw new Refusal(`There is no text in ${file}. Write it with /factory:pr, then /factory:humanizer.`);
    }
    commitNotes(folder, state.feature);
    landingFor(state, name).text = workspace.commitOnly(folder, ['docs/pr'], (each) => each === path, [path], `Feature ${state.feature}: the PR text of ${name}`);
    log(state, `save-pr ${name}`);
  });
  console.log(`${name}: its PR text is saved, ${join(folder, path)}. Run "status" for what comes next.`);
  return 0;
}

/* Where the landing stands */

/** What "status" and "next" say of the landing, once the final diffs are through. */
export function landingLines(folder: string, state: State): string[] {
  if (!state.build || state.blockers.some(unsettled) || !state.tickets.every((ticket) => ticket.state === 'merged')) return [];
  const repos = landingRepos(folder, state).map(({ name }) => ({ name, landing: landingOf(state, name), pushed: isPushed(folder, state, name) }));
  if (repos.length === 0 || repos.some(({ name, pushed }) => !pushed && !approvalHolds(folder, state, name))) return [];
  const left = repos.filter(({ pushed }) => !pushed);
  const caughtUp = left.every(({ landing }) => landing?.caughtUp);
  const lines = left.length > 0 ? ['Every changed repo is approved. The landing is next.'] : ['Landing:'];
  if (!caughtUp) lines.push('  Next: catch-up');
  for (const { name, landing, pushed } of repos) {
    if (pushed) lines.push(`  ${name}: pushed to the branch ${landing!.pushed!.branch}, commit ${short(landing!.pushed!.commit)}`);
    else if (caughtUp) lines.push(`  ${name}: next: land-repo ${name} <branch>, with a branch name that the user confirms`);
  }
  if (left.length > 0) return lines;
  for (const { name, landing } of repos) {
    const file = join(folder, textPath(name));
    lines.push(landing!.text ? `  ${name}: PR text: ${file}` : `  ${name}: next: write its PR text to ${file}, then save-pr ${name}`);
  }
  if (repos.every(({ landing }) => landing!.text)) {
    lines.push(`The user opens and merges the PRs. The Feature folder ${folder} can be deleted once they are merged.`);
  }
  return lines;
}

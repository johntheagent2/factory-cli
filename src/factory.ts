import { parseArgs, type ParseArgsOptionsConfig } from 'node:util';

// Each module is loaded only by the command that needs it: the guard runs on every tool call of an agent.
const script = () => import('./commands.ts');
const amendments = () => import('./amendments.ts');
const final = () => import('./final.ts');
const landing = () => import('./landing.ts');
import type { Role } from './guard.ts';
import { Refusal } from './refusal.ts';

interface Command {
  usage: string;
  options: ParseArgsOptionsConfig;
  /**
   * A decision of the user, for which the settings of a Feature folder have Claude Code ask them. The rule takes any line
   * with the name in it after "factory.ts". So the name of a decision is in no other command's name, and unlikely in a
   * path.
   */
  decision?: true;
  /**
   * The roles whose sessions may run it, or none for what only a hook runs. The guard reads it. Left out, it is the
   * Orchestrator's alone.
   */
  by?: Role[];
  /** Returns the exit code. */
  run: (args: string[], flags: Record<string, string | boolean | undefined>) => number | Promise<number>;
}

const anyone: Role[] = ['orchestrator', 'implementer', 'deslop', 'reviewer'];

const commands: Record<string, Command> = {
  init: {
    usage: 'init <name> <repo>... [--in <folder>]',
    options: { in: { type: 'string' } },
    run: async (args, flags) => (await script()).init(args, flags, decisions),
  },
  'confirm-repo': {
    usage:
      'confirm-repo <name> (--change | --read-only) (--git-network | --no-git-network) [--install=<command>] [--typecheck=<command>] [--test=<command>]',
    options: {
      change: { type: 'boolean' },
      'read-only': { type: 'boolean' },
      'git-network': { type: 'boolean' },
      'no-git-network': { type: 'boolean' },
      install: { type: 'string' },
      typecheck: { type: 'string' },
      test: { type: 'string' },
    },
    decision: true,
    run: async (args, flags) => (await script()).recordRepo(args, flags),
  },
  prove: { usage: 'prove', options: {}, run: async (args) => (await script()).prove(args) },
  open: { usage: 'open', options: {}, run: async (args) => (await script()).open(args) },
  status: { usage: 'status', options: {}, by: anyone, run: async (args) => (await script()).status(args) },
  build: { usage: 'build', options: {}, run: async (args) => (await script()).build(args) },
  next: { usage: 'next', options: {}, run: async (args) => (await import('./next.ts')).next(args) },
  pause: { usage: 'pause', options: {}, run: async (args) => (await import('./pause.ts')).pause(args) },
  resume: { usage: 'resume', options: {}, run: async (args) => (await import('./pause.ts')).resume(args) },
  news: { usage: 'news', options: {}, run: async (args) => (await import('./news.ts')).news(args) },
  'report-done': { usage: 'report-done <file>', options: {}, by: ['implementer'], run: async (args) => (await script()).reportDone(args) },
  'deslop-done': { usage: 'deslop-done', options: {}, by: ['deslop'], run: async (args) => (await script()).deslopDone(args) },
  'report-review': { usage: 'report-review <file>', options: {}, by: ['reviewer'], run: async (args) => (await script()).reportReview(args) },
  'accept-review': { usage: 'accept-review <ticket> "<reason>"', options: {}, run: async (args) => (await script()).acceptReview(args) },
  'escalate-review': { usage: 'escalate-review <ticket>', options: {}, run: async (args) => (await script()).escalateReview(args) },
  show: { usage: 'show <spec|design|breakdown> | show final <repo>', options: {}, by: anyone, run: async (args) => (await script()).show(args) },
  approve: {
    usage:
      'approve <spec|design|breakdown> <fingerprint> | approve amendment <blocker> <fingerprint> "<answer>" | approve final <repo> <fingerprint>',
    options: {},
    decision: true,
    run: async (args) => {
      if (args[0] === 'amendment') return (await amendments()).approveAmendment(args.slice(1));
      if (args[0] === 'final') return (await final()).approveFinal(args.slice(1));
      return (await script()).approve(args);
    },
  },
  'send-back': { usage: "send-back <repo> '<comments>'", options: {}, run: async (args) => (await final()).sendBack(args) },
  'catch-up': { usage: 'catch-up', options: {}, run: async (args) => (await landing()).catchUp(args) },
  'land-repo': { usage: 'land-repo <repo> <branch>', options: {}, decision: true, run: async (args) => (await landing()).land(args) },
  'save-pr': { usage: 'save-pr <repo>', options: {}, run: async (args) => (await landing()).savePr(args) },
  'draft-amendment': { usage: 'draft-amendment <blocker>', options: {}, run: async (args) => (await amendments()).draftAmendment(args) },
  'propose-amendment': { usage: 'propose-amendment <blocker>', options: {}, run: async (args) => (await amendments()).proposeAmendment(args) },
  'reject-amendment': { usage: 'reject-amendment <blocker>', options: {}, run: async (args) => (await amendments()).rejectAmendment(args) },
  'start-over': { usage: 'start-over <ticket>', options: {}, decision: true, run: async (args) => (await amendments()).startOver(args) },
  'turn-ended': {
    usage: 'turn-ended <implementer|deslop|reviewer> <ticket> --in <folder>',
    options: { in: { type: 'string' } },
    by: [],
    run: async (args, flags) => (await import('./turns.ts')).turnEnded(args, flags),
  },
  impact: {
    usage: "impact <ticket> <check id> <blocker> <affected|not-affected|unclear> '<reason>'",
    options: {},
    run: async (args) => (await import('./impact.ts')).impact(args),
  },
  'raise-blocker': { usage: 'raise-blocker <file>', options: {}, by: ['implementer', 'deslop', 'reviewer'], run: async (args) => (await script()).raiseBlockerCommand(args) },
  blocker: { usage: 'blocker <number>', options: {}, by: anyone, run: async (args) => (await script()).showBlocker(args) },
  answer: { usage: 'answer <number> "<the answer>"', options: {}, decision: true, run: async (args) => (await script()).answer(args) },
  guard: {
    usage: 'guard <orchestrator|implementer|deslop|reviewer> [<ticket>] --in <folder>',
    options: { in: { type: 'string' } },
    run: async (args, flags) => (await import('./guard.ts')).guard(args, flags, commands),
  },
};

const decisions = Object.keys(commands).filter((name) => commands[name].decision);

const usage = () =>
  `Usage: node factory.ts <command> ...\n${Object.values(commands)
    .map((command) => `  ${command.usage}`)
    .join('\n')}`;

async function main([name, ...rest]: string[]): Promise<number> {
  const command = Object.hasOwn(commands, name ?? '') ? commands[name] : undefined;
  if (!command) throw new Refusal(`${name ? `There is no command "${name}".` : 'No command was given.'}\n${usage()}`);
  let parsed;
  try {
    parsed = parseArgs({ args: rest, options: command.options, allowPositionals: true });
  } catch (error) {
    throw new Refusal(`${(error as Error).message}\nUsage: ${command.usage}`);
  }
  return command.run(parsed.positionals, parsed.values as Record<string, string | boolean | undefined>);
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  // Anything but a refusal is a fault, which is shown whole.
  console.error(error instanceof Refusal ? `Refused: ${error.message}` : error);
  process.exitCode = 1;
}

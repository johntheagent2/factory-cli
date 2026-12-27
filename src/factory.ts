import { parseArgs, type ParseArgsOptionsConfig } from 'node:util';
import { approve, build, init, open, prove, recordRepo, reportDone, show, status } from './commands.ts';
import { next } from './next.ts';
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
  /** Returns the exit code. */
  run: (args: string[], flags: Record<string, string | boolean | undefined>) => number | Promise<number>;
}

const commands: Record<string, Command> = {
  init: {
    usage: 'init <name> <repo>... [--in <folder>]',
    options: { in: { type: 'string' } },
    run: (args, flags) => init(args, flags, decisions),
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
    run: recordRepo,
  },
  prove: { usage: 'prove', options: {}, run: prove },
  open: { usage: 'open', options: {}, run: open },
  status: { usage: 'status', options: {}, run: status },
  build: { usage: 'build', options: {}, run: build },
  next: { usage: 'next', options: {}, run: next },
  'report-done': { usage: 'report-done <file>', options: {}, run: reportDone },
  show: { usage: 'show <spec|design|breakdown>', options: {}, run: show },
  approve: { usage: 'approve <spec|design|breakdown> <fingerprint>', options: {}, decision: true, run: approve },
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

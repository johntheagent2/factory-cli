import { execFileSync, spawn } from 'node:child_process';
import type { Proof, Running } from './state.ts';

const tailLength = 4000;

/** The commands that this process runs now. */
const running = new Set<Running>();

/**
 * Runs the commands in order in this folder, and returns the first that fails, or undefined when all pass. `started` is
 * told of each command's process, by which `endCommands` can end it from another process.
 */
export async function runChecks(
  commands: string[],
  cwd: string,
  started?: (command: Running) => Promise<unknown>,
): Promise<Proof['failure']> {
  for (const command of commands) {
    const { exitCode, output } = await run(command, cwd, started);
    if (exitCode !== 0) return { command, exitCode, output };
  }
}

async function run(command: string, cwd: string, started?: (command: Running) => Promise<unknown>) {
  let recorded: Promise<unknown> | undefined;
  const ended = new Promise<{ exitCode: number | null; output: string }>((done, reject) => {
    const from = Date.now();
    const child = spawn(command, { cwd, shell: true, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const mark = child.pid === undefined ? undefined : { pid: child.pid, from, to: Date.now() };
    if (mark) {
      running.add(mark);
      recorded = started?.(mark);
    }
    let output = '';
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding('utf8').on('data', (chunk: string) => {
        output = (output + chunk).slice(-tailLength);
      });
    }
    // A process the command left behind can hold the pipes open, which would delay 'close' for ever.
    child.on('exit', () => {
      setTimeout(() => {
        child.stdout.destroy();
        child.stderr.destroy();
      }, 1000).unref();
    });
    child.on('error', reject);
    child.on('close', (exitCode) => {
      if (mark) running.delete(mark);
      done({ exitCode, output: output.trim() });
    });
  });
  const [result] = await Promise.all([ended, recorded]);
  return result;
}

interface Process {
  pid: number;
  parent: number;
  created: number;
}

/** Every process of the machine. Node cannot say this, and Windows says who started a process only so. */
function processes(): Process[] {
  const list =
    "Get-CimInstance Win32_Process | Where-Object CreationDate | ForEach-Object { '{0} {1} {2}' -f $_.ProcessId, $_.ParentProcessId, ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() }";
  return execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', list], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 60_000,
    maxBuffer: 10 * 1024 * 1024,
  })
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const [pid, parent, created] = line.split(' ').map(Number);
      return { pid: pid!, parent: parent!, created: created! };
    });
}

/** How far the clock that a process was started by may be from the one that the script reads. */
const slack = 1000;

/**
 * Ends a command of a repo with everything it started, also when the command itself is gone and only what it started is
 * left. A process that has the number of the command and was started at another time is left alone, as is all that it
 * started. Out of reach is what was started by a process that had ended before this looked.
 */
export function endCommands(...commands: Running[]): void {
  for (const { pid, from, to } of commands) {
    // The numbers of the processes that are the command's, each with when it was started.
    const own = new Map<number, number>();
    // Looked at again, for what was started while the others were ended.
    for (let round = 0; round < 3; round++) {
      const all = processes();
      const holder = all.find((each) => each.pid === pid);
      const isCommand = holder && holder.created >= from - slack && holder.created <= to + slack;
      const found = new Set<Process>(isCommand ? [holder] : []);
      // A later process with this number starts children of its own, after it was started itself.
      const later = holder && !isCommand ? holder.created : Infinity;
      for (const each of all) {
        if (each.parent === pid && each.created >= from - slack && each.created < later) found.add(each);
        const parent = own.get(each.parent);
        if (parent !== undefined && each.created >= parent) found.add(each);
      }
      // A set that grows while it is walked, so that what these started is found at any depth.
      for (const parent of found) {
        for (const each of all) if (each.parent === parent.pid && each.created >= parent.created) found.add(each);
      }
      if (found.size === 0) break;
      for (const each of found) {
        own.set(each.pid, each.created);
        try {
          process.kill(each.pid, 'SIGKILL');
        } catch {
          // It has ended meanwhile.
        }
      }
    }
  }
}

/** Ends what this process runs. */
export const endRunningCommands = () => endCommands(...running);

/**
 * Until the returned function is called, ends what this process runs when it is interrupted: by Ctrl+C or Ctrl+Break,
 * by its window closing, or by SIGTERM where the system can send one. Windows lets no program catch being ended by
 * another, as by Task Manager, "taskkill /F" or a "kill" from Node: the next "next" ends what is left then.
 */
export function endCommandsWhenInterrupted(): () => void {
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK'] as const;
  const end = () => {
    try {
      endRunningCommands();
    } finally {
      process.exit(130);
    }
  };
  for (const signal of signals) process.on(signal, end);
  return () => {
    for (const signal of signals) process.off(signal, end);
  };
}

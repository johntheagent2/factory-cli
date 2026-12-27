import { spawn } from 'node:child_process';
import type { Proof } from './state.ts';

const tailLength = 4000;

/** Runs the commands in order in this folder, and returns the first that fails, or undefined when all pass. */
export async function runChecks(commands: string[], cwd: string): Promise<Proof['failure']> {
  for (const command of commands) {
    const { exitCode, output } = await run(command, cwd);
    if (exitCode !== 0) return { command, exitCode, output };
  }
}

function run(command: string, cwd: string) {
  return new Promise<{ exitCode: number | null; output: string }>((done, reject) => {
    const child = spawn(command, { cwd, shell: true, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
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
    child.on('close', (exitCode) => done({ exitCode, output: output.trim() }));
  });
}

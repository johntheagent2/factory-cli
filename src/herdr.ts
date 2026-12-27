/** The only code that calls `hc` and `herdr-app`. */
import { execFileSync } from 'node:child_process';

type Program = 'hc' | 'herdr-app';

/** What the program printed. With `FACTORY_HERDR`, that file is run in place of both programs. */
function run(program: Program, ...args: string[]): string {
  const standIn = process.env.FACTORY_HERDR;
  const [file, all] = standIn ? [process.execPath, [standIn, program, ...args]] : [program, args];
  try {
    return execFileSync(file, all, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, timeout: 30_000 });
  } catch (error) {
    const { stdout, stderr, message } = error as Error & { stdout?: string; stderr?: string };
    throw new Error(`${program} ${args.slice(0, 2).join(' ')} failed: ${(stderr || stdout || message).trim()}`);
  }
}

interface Window {
  spaces: { id: string; tabs: { terminals: { terminal: string }[] }[] }[];
}

/** The space of the window that shows this terminal. */
export function spaceOf(terminal: string): string {
  const { spaces } = JSON.parse(run('herdr-app', 'ls')) as Window;
  const space = spaces.find(({ tabs }) => tabs.some(({ terminals }) => terminals.some((each) => each.terminal === terminal)));
  if (!space) throw new Error(`No space of the Herdr window shows the terminal ${terminal}.`);
  return space.id;
}

export interface NewTab {
  space: string;
  name: string;
  folder: string;
  /** The program the tab runs. */
  argv: string[];
  /** Whether the window goes over to the tab. */
  focus: boolean;
}

export function openTab(tab: NewTab): void {
  run('herdr-app', 'do', 'tab.new', JSON.stringify(tab));
}

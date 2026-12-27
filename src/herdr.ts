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

export interface Tab {
  id: string;
  terminals: { terminal: string }[];
}

interface Window {
  spaces: { id: string; tabs: Tab[] }[];
}

const spaces = () => (JSON.parse(run('herdr-app', 'ls')) as Window).spaces;

const holds = (tab: Tab, terminal: string) => tab.terminals.some((each) => each.terminal === terminal);

/** The tab with this id, or else the one that shows this terminal. */
export function tabOf({ id, terminal }: { id: string | null; terminal: string }): Tab | undefined {
  const tabs = spaces().flatMap((space) => space.tabs);
  return id ? tabs.find((tab) => tab.id === id) : tabs.find((tab) => holds(tab, terminal));
}

export const renameTab = (id: string, name: string) => void run('herdr-app', 'do', 'tab.rename', JSON.stringify({ id, name }));

export const closeTab = (id: string) => void run('herdr-app', 'do', 'tab.close', JSON.stringify({ id, confirmed: true }));

/** The space of the window that shows this terminal. */
export function spaceOf(terminal: string): string {
  const space = spaces().find(({ tabs }) => tabs.some((tab) => holds(tab, terminal)));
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

export interface NewSession {
  folder: string;
  /** The terminal that is told when the session is stuck, fails or ends. */
  parent: string;
  labels: Record<string, string>;
  /** The program the terminal runs. */
  argv: string[];
}

/**
 * Starts a program in a terminal that outlives this one, which gets a tab of its own in the space of its "herdr.space"
 * label without taking the focus. Returns the terminal.
 */
export function startSession({ folder, parent, labels, argv }: NewSession): string {
  const flags = Object.entries(labels).flatMap(([key, value]) => ['--label', `${key}=${value}`]);
  const printed = run('hc', 'run', '--bg', '--json', '--cwd', folder, '--parent', parent, '--outlive-parent', ...flags, ...argv);
  const { address } = JSON.parse(printed) as { address?: string };
  if (!address) throw new Error(`hc run named no terminal: ${printed.trim()}`);
  return address;
}

interface Seen {
  address: string;
  state: string;
  status?: { state: string; msg?: string } | null;
  /** The number of turns so far. */
  turn?: number;
  /** When the status last changed, in milliseconds since 1970. */
  status_ms?: number;
  labels?: Record<string, string>;
}

/** The terminal that has this label and is none of `except`, or undefined. */
export function terminalLabelled(key: string, value: string, except: string[] = []): string | undefined {
  const { terminals } = JSON.parse(run('hc', 'ls', '--all', '--json')) as { terminals: Seen[] };
  return terminals.find((each) => each.labels?.[key] === value && !except.includes(each.address))?.address;
}

/** What Herdr says of a session. */
export interface Standing {
  /**
   * At a prompt, after a failed turn, after a finished turn, interrupted or just started, in a turn, with no status, or
   * with its program ended.
   */
  how: 'blocked' | 'error' | 'done' | 'idle' | 'working' | 'none' | 'ended';
  message: string;
  turn: number;
  /** When the status last changed. */
  since?: number;
}

export function standingOf(terminal: string): Standing | undefined {
  const ended: Standing = { how: 'ended', message: '', turn: 0 };
  let seen: Seen;
  try {
    seen = JSON.parse(run('hc', 'get', terminal, '--json')) as Seen;
  } catch (error) {
    if ((error as Error).message.includes('not_found')) return ended;
    throw error;
  }
  if (seen.state === 'finished') return { ...ended, turn: seen.turn ?? 0 };
  const { state, msg = '' } = seen.status ?? { state: 'none' };
  if (state === 'blocked' || state === 'error' || state === 'done' || state === 'idle' || state === 'working' || state === 'none') {
    return { how: state, message: msg, turn: seen.turn ?? 0, since: seen.status_ms };
  }
}

export const send = (terminal: string, text: string) => void run('hc', 'send', terminal, text);

/** Ends the turn of the agent there, and keeps its session. */
export const interrupt = (terminal: string) => void run('hc', 'interrupt', terminal);

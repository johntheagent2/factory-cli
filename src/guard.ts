/**
 * Whether a tool call may run, by the role of the session that makes it. A guardrail and not a boundary: a script, a
 * command built from variables or a junction gets past it. The rules for pushes and outside edits are carried over from
 * the factory's guard.
 *
 * It runs for every tool call, so it loads little and starts no program. It fails closed: a call it cannot read is
 * refused, with exit code 2, and the settings block the call when the hook itself fails or times out.
 */
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, win32 } from 'node:path';
import { plugin, reportsOf, worktreeOf } from './places.ts';
import { parse, type Command, type Word } from './shell.ts';
import { concerns, unsettled } from './blockers.ts';
import { stateName, type State } from './state.ts';

/** The commands of the script, and those of them that are decisions of the user, from its table. */
export interface Commands {
  names: string[];
  decisions: string[];
}

const roles = ['orchestrator', 'implementer', 'deslop', 'reviewer'] as const;
type Role = (typeof roles)[number];

interface Session {
  role: Role;
  /** The Feature folder. */
  folder: string;
  /** Empty for the Orchestrator, as are the two below. */
  ticket: string;
  worktree: string;
  reports: string;
  commands: Commands;
}

/** What was refused and why, and what to do instead. */
type Denial = string;

const deny = (what: string, instead: string): Denial => `${what}\n${instead}`;

/** Exit code 2 blocks the call, with what is on stderr as the reason. Anything else goes on to Claude Code's rules. */
export async function guard(
  [role, ticket, ...rest]: string[],
  { in: folder }: Record<string, string | boolean | undefined>,
  commands: Commands,
): Promise<number> {
  let denial: Denial | null;
  try {
    const known = roles.find((each) => each === role);
    if (!known) throw new Error(`"${role}" is no role, so everything is refused.`);
    if (typeof folder !== 'string' || rest.length > 0 || (known === 'orchestrator') === Boolean(ticket)) {
      throw new Error('The hook is not set up as "guard <role> [<ticket>] --in <Feature folder>".');
    }
    let text = '';
    for await (const chunk of process.stdin.setEncoding('utf8')) text += chunk;
    const call = JSON.parse(text) as { tool_name?: unknown; tool_input?: unknown; cwd?: unknown };
    const session: Session = {
      role: known,
      folder,
      ticket: ticket ?? '',
      worktree: ticket ? worktreeOf(folder, ticket) : '',
      reports: ticket ? reportsOf(folder, ticket) : '',
      commands,
    };
    denial = judge(session, call);
  } catch (error) {
    denial = deny(
      `The call could not be checked, so it is refused: ${(error as Error).message}`,
      'Stop, and tell the user that the hook of the factory does not work.',
    );
  }
  if (denial === null) return 0;
  console.error(`Refused: ${denial}`);
  return 2;
}

function judge(session: Session, call: { tool_name?: unknown; tool_input?: unknown; cwd?: unknown }): Denial | null {
  const { tool_name: tool } = call;
  if (typeof tool !== 'string') throw new Error('it names no tool.');
  const input = (call.tool_input ?? {}) as Record<string, unknown>;
  const cwd = typeof call.cwd === 'string' && call.cwd ? call.cwd : session.worktree || session.folder;
  const text = (value: unknown, what: string) => {
    if (typeof value !== 'string') throw new Error(`the call of ${tool} has no ${what}.`);
    return value;
  };

  if (session.ticket && !lookers.has(tool)) {
    const halted = haltedDenial(session, tool);
    if (halted) return halted;
  }

  if (tool === 'Bash' || tool === 'PowerShell') {
    return shell(session, text(input.command, 'command'), cwd, tool === 'PowerShell');
  }
  // Monitor runs a command, or listens to a socket.
  if (tool === 'Monitor') return input.ws ? null : shell(session, text(input.command, 'command'), cwd, false);
  if (tool === 'Edit' || tool === 'Write') return edit(session, text(input.file_path, 'file_path'), cwd);
  if (tool === 'NotebookEdit') return edit(session, text(input.notebook_path, 'notebook_path'), cwd);
  if (session.role === 'orchestrator') return null;
  if (tool === 'EnterWorktree' || tool === 'ExitWorktree' || (tool === 'Agent' && input.isolation === 'worktree')) {
    return deny(
      'Do not make, enter or remove a worktree. Worktrees and branches belong to the script.',
      'Work where you are. A subagent works there too.',
    );
  }
  if (tool === 'RemoteTrigger') {
    return deny('Do not start work outside this session. The guard does not reach it.', 'Do it here.');
  }
  return null;
}

/* A Ticket that waits for a Blocker */

/** The tools that only read, which a Paused or Stopped Ticket keeps. */
const lookers = new Set(['Read', 'Glob', 'Grep']);

/** How long a state file that cannot be read is tried again, as others replace it while it is read. */
const patienceMs = 2000;

function stateOf(folder: string): Pick<State, 'tickets' | 'blockers'> {
  for (const until = Date.now() + patienceMs; ; ) {
    try {
      return JSON.parse(readFileSync(join(folder, stateName), 'utf8')) as State;
    } catch (error) {
      if (Date.now() > until) throw new Error(`the state file cannot be read: ${(error as Error).message}`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }
}

function haltedDenial({ folder, ticket }: Session, tool: string): Denial | null {
  const { tickets, blockers } = stateOf(folder);
  const state = tickets.find((each) => each.name === ticket)?.state;
  if (state !== 'paused' && state !== 'stopped') return null;
  const numbers = blockers.filter((each) => unsettled(each) && concerns(each, ticket)).map((each) => each.number);
  return deny(
    `Do not use ${tool}. Your Ticket is ${state === 'paused' ? 'Paused' : 'Stopped'} until Blocker ${numbers.join(' and ')} is answered, and only Read, Glob and Grep run meanwhile.`,
    'End your turn. You are told when your Ticket goes on. Your files stay as they are.',
  );
}

/* Places */

/** Git Bash writes C:\ as /c/ or //c/. */
const fromGitBash = (path: string) => path.replace(/^\/{1,2}([a-z])(?=\/)/i, '$1:');

/** Folders of Git Bash and Windows, by which a path from the root of a drive is told from a pattern such as /x/d. */
const rootFolders = /^[\\/](tmp|usr|etc|home|var|opt|bin|dev|proc|mingw64|users|windows|programdata|program files)([\\/]|$)/i;

/** As Git Bash spells them. */
const folderVariable = /^\$(TEMP|TMP|TMPDIR|USERPROFILE|LOCALAPPDATA|APPDATA|PROGRAMDATA|FACTORY_FOLDER)(?=$|[\\/])/;

const nowhere = /^(\/dev\/null|\$null|nul)$/i;

/** The place a word names when it is read as a path. Null when a variable makes that unknown, "" when it is none. */
function placeOf(word: string, cwd: string): string | null {
  if (nowhere.test(word)) return '';
  let path = word.replace(/^(~|\$HOME|\$env:USERPROFILE|\$env:HOME)(?=$|[\\/])/i, () => homedir());
  path = path.replace(/^(?:\$env:(\w+)|%(\w+)%)(?=$|[\\/])/i, (found, one, two) => process.env[one ?? two] ?? found);
  path = path.replace(folderVariable, (found, name: string) => process.env[name] ?? found);
  if (folderVariable.test(path) || /^(\$env:|%\w+%([\\/]|$))/i.test(path)) return null;
  path = fromGitBash(path);
  const absolute = /^[a-z]:/i.test(path) || /^([\\/])\1\w/.test(path) || rootFolders.test(path);
  if (!absolute && /^[\\/]/.test(path)) return '';
  return win32.resolve(cwd, path);
}

function isWithin(folder: string, place: string): boolean {
  const relative = win32.relative(folder, place);
  return relative !== '..' && !relative.startsWith('..\\') && !win32.isAbsolute(relative);
}

const within = (folders: string[], place: string) => folders.some((folder) => isWithin(folder, place));

/** The state file, its lock and what is written to replace it. Also by a pattern or an unknown folder. */
function isState(session: Session, word: string, cwd: string): boolean {
  if (!/^factory-state([.*?]|$)/i.test(word.split(/[\\/]/).at(-1)!)) return false;
  const place = placeOf(word, cwd);
  // A variable that is still there can hold the Feature folder.
  return place === null || (place !== '' && (/^\$/.test(word) && place.includes('$') || win32.relative(session.folder, win32.dirname(place)) === ''));
}

const stateDenial = (path: string) =>
  deny(
    `Do not change the state file (${path}). Only the script writes it.`,
    'Read it if you need to, and let a command of the script, such as "status", change or show what it holds.',
  );

/** Whether the word names the Feature folder's .claude/, which holds the Orchestrator's guard and the "ask" rules. */
function isSettings({ folder }: Session, word: string, cwd: string): boolean {
  const place = placeOf(word, cwd);
  return Boolean(place) && isWithin(join(folder, '.claude'), place!);
}

const settingsDenial = (what: string) =>
  deny(
    `${what} .claude/ of the Feature folder holds the guard of this session and the user's "ask" rules.`,
    'Read it if you need to. The user changes these settings by hand: say what you would change, and why.',
  );

/** The clones, the worktrees and the sessions, which the Orchestrator leaves alone. */
function keptFromOrchestrator({ folder }: Session): string[] {
  const { repos } = JSON.parse(readFileSync(join(folder, stateName), 'utf8')) as { repos: { name: string }[] };
  return [...repos.map((repo) => repo.name), 'worktrees', 'sessions'].map((name) => join(folder, name));
}

/* Edits */

function edit(session: Session, path: string, cwd: string): Denial | null {
  if (isState(session, path, cwd)) return stateDenial(path);
  const place = placeOf(path, cwd);
  if (session.role === 'orchestrator') {
    if (isSettings(session, path, cwd)) return settingsDenial(`Do not edit ${path}.`);
    return place === null || within(keptFromOrchestrator(session), place)
      ? deny(
          `Do not edit ${path}. The clones, the worktrees and sessions/ belong to the Tickets and the script.`,
          'Edit only the documents of the Feature folder. Code is changed by the Implementer of a Ticket.',
        )
      : null;
  }
  const { reports, worktree, role } = session;
  if (role === 'reviewer') {
    return place && within([reports], place)
      ? null
      : deny(`Do not edit ${path}. A Reviewer changes no code.`, `Write only in your report folder, ${reports}.`);
  }
  return place && within([worktree, reports], place)
    ? null
    : deny(
        `Do not edit ${path}. It is outside your worktree and your report folder.`,
        `Change files in ${worktree} only, and write your report in ${reports}.`,
      );
}

/* Shell commands */

const nameOf = (word: string) =>
  word
    .split(/[\\/]/)
    .at(-1)!
    .toLowerCase()
    .replace(/\.exe$/, '');

const shells = new Set(['sh', 'bash', 'zsh', 'dash', 'powershell', 'pwsh', 'cmd', 'eval', 'iex', 'invoke-expression', 'start-process', 'wsl', 'ssh']);

const interpreters = new Set(['node', 'python', 'python3', 'py', 'perl', 'ruby', 'deno', 'bun', 'php']);

const prefixes = new Set(['env', 'command', 'sudo', 'nohup', 'exec', 'time', 'xargs', 'then', 'do', 'else', '!']);

const movers = new Set(['cd', 'chdir', 'pushd', 'set-location', 'sl', 'push-location']);

const writers = new Set(
  (
    'cp mv rm mkdir rmdir touch tee dd truncate ln install rsync unzip tar patch chmod curl wget ' +
    'copy move del erase ren rename md rd xcopy robocopy mklink ' +
    'set-content add-content out-file new-item copy-item move-item remove-item rename-item clear-content tee-object ' +
    'export-csv export-clixml set-item sc ni ri cpi mi rni ac expand-archive compress-archive invoke-webrequest ' +
    'invoke-restmethod iwr irm start-bitstransfer'
  ).split(' '),
);

const readers = new Set(
  (
    'cat head tail grep egrep fgrep rg ls dir wc diff cmp less more file stat tree findstr test [ sed find sort jq ' +
    'md5sum sha1sum sha256sum type tee ' +
    'get-content gc select-string sls get-childitem gci get-item gi test-path measure-object resolve-path get-filehash'
  ).split(' '),
);

/** Commands that only print what they are given. */
const printers = new Set(['echo', 'printf', 'write-output', 'write-host']);

const writingCode = /writeFile|appendFile|createWriteStream|mkdirSync|rmSync|unlink|copyFile|rename(Sync)?\(|open\(|WriteAll|AppendAll|\.write\(|\[(System\.)?IO\./i;

/** A call of .NET that changes files, as PowerShell writes it. */
const dotNetWrite = /\[(System\.)?IO\.\w+\]::(Write|Append|Create|Delete|Move|Copy|Replace|Open)/i;

interface Simple {
  words: Word[];
  /** Where the program that the command runs stands. */
  program: number;
  name: string;
  /** Where the programs stand that the command runs: its own, and what a shell or "find" is handed to run. */
  programs: number[];
  /** Code that it hands to an interpreter. */
  code: string[];
  /** Words that are text, such as a commit message, and name nothing. */
  content: Set<Word>;
}

function programAt(words: Word[]): number {
  let at = 0;
  while (at < words.length && (prefixes.has(words[at]!.text) || /^(\w+=|\$[\w:]+=?$|=)/.test(words[at]!.text))) at++;
  return at;
}

/** A word that is a path from its start, also with spaces in it. */
const aPath = /^([a-z]:[\\/]|[\\/]|~|\.\.?[\\/]|\$HOME|\$env:|%\w+%)/i;

/** The words that are a message of git, or what is only printed. */
function contentOf(words: Word[], name: string): Set<Word> {
  const content = new Set<Word>();
  const git = words.some((word) => nameOf(word.text) === 'git');
  for (let at = 0; at < words.length; at++) {
    const { text, quoted } = words[at]!;
    const message = git && /^(-[a-zA-Z]*m|--message|--grep)$/.test(text);
    if (message || /^-value$/i.test(text)) {
      if (words[at + 1]) content.add(words[at + 1]!);
    } else if (git && /^(-m.|--(message|grep)=)/.test(text)) content.add(words[at]!);
    else if (words[at]!.here) content.add(words[at]!);
    else if (printers.has(name) && quoted && /\s/.test(text) && !aPath.test(text) && !words[at - 1]?.redirect) content.add(words[at]!);
  }
  return content;
}

/** `piped` are the texts that reach the command: its heredocs and those earlier in its pipeline. */
function simple({ words }: Command, piped: string[]): Simple {
  const program = programAt(words);
  const name = nameOf(words[program]?.text ?? '');
  const programs = [program];
  for (let at = program; at < words.length; at++) {
    const { text } = words[at]!;
    if (/^-(exec|execdir|ok|okdir)$/.test(text)) programs.push(at + 1);
    if (at === program && shells.has(name)) {
      const handed = words.findIndex((word, index) => index > at && !/^(-.+|\/[a-z])$/i.test(word.text));
      if (handed > 0) programs.push(handed);
    }
  }
  const code = interpreters.has(name)
    ? [
        ...words.filter((word, at) => at > program && (/\s/.test(word.text) || /^(-[ecp]|--eval|--print)$/.test(words[at - 1]!.text))).map((word) => word.text),
        ...piped,
      ]
    : [];
  return { words, program, name, programs, code, content: contentOf(words, name) };
}

/** The first word that names a shell. What a command that reads, prints or is git is given names none. */
function shellIn(words: Word[]): number {
  const { name, programs } = simple({ words, pipeline: 0, heredocs: [] }, []);
  const talks = name === 'git' || readers.has(name) || printers.has(name);
  return words.findIndex((word, at) => shells.has(nameOf(word.text)) && (!talks || programs.includes(at)));
}

/** The simple commands of a line, with the command lines that are handed to another shell. */
function commandsOf(line: string, powershell: boolean): Simple[] {
  const parsed = parse(line, powershell);
  return parsed.flatMap((command, index) => {
    const { words, heredocs, pipeline } = command;
    const piped = parsed.filter((other) => other.pipeline === pipeline);
    const textsOf = (commands: Command[]) => commands.flatMap((other) => other.heredocs.map((each) => each.body));
    const one = simple(command, textsOf(piped.slice(0, piped.indexOf(command) + 1)));

    const wrapper = shellIn(words);
    // What is piped into a shell is run by it too.
    const taker = parsed
      .slice(index)
      .filter((other) => other.pipeline === pipeline)
      .map((other) => other.words[shellIn(other.words)])
      .find(Boolean);
    const handed = (wrapper >= 0 ? words.slice(wrapper + 1) : taker ? words : []).filter((word) => /\s/.test(word.text));
    // What a shell is handed is looked at as commands of its own.
    if (wrapper >= 0) for (const word of handed) one.content.add(word);
    const lines = [...handed.map((word) => word.text), ...(taker ? heredocs.map((each) => each.body) : [])];
    const shell = nameOf(taker?.text ?? '');
    const inner = /^(powershell|pwsh)$/.test(shell) || (powershell && !/^(sh|bash|zsh|dash)$/.test(shell));
    return [one, ...lines.flatMap((each) => commandsOf(each, inner))];
  });
}

/** Whether the command only reads the files that it names as `named`. */
function reads({ words, program, name }: Simple, named: string): boolean {
  const given = words.slice(program + 1).map((word) => word.text);
  if (!readers.has(name)) return false;
  if (name === 'sed') return !given.some((word) => /^(-\w*i|--in-place)/.test(word));
  if (name === 'find') return !given.some((word) => /^-(delete|exec|execdir|ok|okdir|fprint\w*)$/.test(word));
  if (name === 'sort') return !given.some((word) => /^(-\w*o|--output)/.test(word));
  // Writes what it is given to the files it names.
  if (name === 'tee') return !given.some((word) => word.includes(named));
  return true;
}

/** Whether the command removes or rewrites files that it is handed through a pipe, and so does not name. */
function changesWhatItIsHanded(command: Simple): boolean {
  const { words, program, name } = command;
  if (words.slice(0, program).some((word) => word.text === 'xargs')) return !reads(command, '');
  const changers = ['rm', 'mv', 'del', 'erase', 'ri', 'mi', 'remove-item', 'move-item', 'rename-item', 'set-content', 'clear-content'];
  return changers.includes(name) && words.slice(program + 1).every((word) => /^-|\$_/.test(word.text));
}

/** The words that a redirection writes to. */
const redirected = ({ words }: Simple) =>
  words.flatMap((word, at) => (word.redirect && !nowhere.test(words[at + 1]?.text ?? '') ? [words[at + 1]?.text ?? ''] : []));

/** What a program that writes files is, if the command runs one: the words it is given. */
function writerArgs({ words, programs }: Simple): string[] | null {
  for (const at of programs) {
    const name = nameOf(words[at]?.text ?? '');
    const given = words.slice(at + 1).filter((word, index) => !word.redirect && !words[at + index]?.redirect);
    const texts = given.map((word) => word.text);
    const has = (flag: RegExp) => texts.some((word) => flag.test(word));
    const writes =
      writers.has(name) ||
      (name === 'find' && has(/^-(delete|fprint\w*)$/)) ||
      ((name === 'sed' || name === 'perl') && has(/^(-[a-z]*i|--in-place)/)) ||
      (name === 'sort' && has(/^(-\w*o|--output)/));
    if (writes) return texts.filter((word) => !/^(-.*|\/[a-z?]|\+|;|\\)$/i.test(word));
  }
  return null;
}

const writesByCode = ({ code, words }: Simple) =>
  code.some((each) => writingCode.test(each)) || words.some((word) => !word.quoted && dotNetWrite.test(word.text));

const writes = (command: Simple) => redirected(command).length > 0 || writerArgs(command) !== null || writesByCode(command);

/** What may be a path in a word: the word itself, or the pieces of code or of an option. */
function pathsIn(text: string): string[] {
  const whole = /^([a-z]:|[\\/]|~|\.\.|\$HOME|\$env:|%\w+%)/i.test(text);
  // "@{u}.." is a range of git, and not the folder above.
  return whole ? [text] : text.replace(/@\{[^}]*\}/g, '@').split(/[\s'"`(),;=<>|&[\]{}+]+/).filter(Boolean);
}

/** The script itself, which every role runs, wherever it is. */
const isScript = (path: string) => path !== '' && win32.relative(join(plugin, 'src', 'factory.ts'), path) === '';

/** All that a command may name, apart from its text. With the program too only where that is no program's path. */
const namedBy = ({ words, program, code, content }: Simple, withProgram = false): string[] => [
  ...words.filter((word, at) => (withProgram || at !== program) && !word.redirect && !content.has(word)).flatMap((word) => pathsIn(word.text)),
  ...code.flatMap(pathsIn),
];

/** The command of the script that this runs, or null. */
function scriptCommand({ words, name }: Simple, { names }: Commands): string | null {
  if (name === 'git' || readers.has(name)) return null;
  const at = words.findIndex((word) => nameOf(word.text) === 'factory.ts');
  const command = at < 0 ? undefined : words[at + 1]?.text;
  if (command === undefined) return null;
  if (/^[$%]/.test(command)) return command;
  return names.includes(command) ? command : null;
}

function scriptDenial({ role, commands }: Session, command: string): Denial | null {
  if (command === 'turn-ended') {
    return deny('Do not run "turn-ended". It is what the hook of a session runs when its turn ends.', 'Run "status" to see the Build.');
  }
  if (role === 'orchestrator') {
    if (command === 'report-review') {
      return deny('Do not run "report-review". It is the Reviewer\'s.', 'Wait for it, then run "next".');
    }
    if (command === 'report-done' || command === 'raise-blocker') {
      return deny(`Do not run "${command}". It is the Implementer's.`, 'Wait for it, then run "next".');
    }
    return command === 'deslop-done'
      ? deny('Do not run "deslop-done". It is the command of a Ticket\'s deslop.', 'Wait for it, then run "next".')
      : null;
  }
  const report = { implementer: '"report-done"', deslop: '"deslop-done"', reviewer: '"report-review"' }[role];
  const own = `Report with ${report}, and "status" shows the Build.`;
  if (command === 'report-done' && role === 'deslop') return deny('Do not run "report-done". It is the Implementer\'s report.', own);
  if (command === 'deslop-done' && role !== 'deslop') {
    return deny('Do not run "deslop-done". It is the command of a Ticket\'s deslop, which the script starts.', own);
  }
  if (command === 'impact') {
    return deny('Do not run "impact". The Orchestrator records what the Impact check answers.', own);
  }
  if (command === 'accept-review' || command === 'escalate-review') {
    return deny(`Do not run "${command}". The Orchestrator judges the findings that are left.`, own);
  }
  if (command === 'report-review' && role !== 'reviewer') {
    return deny('Do not run "report-review". It is the Reviewer\'s.', own);
  }
  if (commands.decisions.includes(command)) {
    return deny(
      `Do not run "${command}". It is a decision of the user, which only their own session may ask them about.`,
      own,
    );
  }
  if (['init', 'open', 'build', 'next', 'pause', 'resume', 'news', 'draft-amendment', 'propose-amendment', 'reject-amendment', 'send-back', 'catch-up', 'save-pr'].includes(command)) {
    return deny(`Do not run "${command}". It belongs to the Orchestrator, and whoever runs "next" takes its place.`, own);
  }
  if (/^[$%]/.test(command)) {
    return deny(`Do not run the script with the command in a variable (${command}).`, 'Write the command out.');
  }
  if (role === 'reviewer' && !['status', 'show', 'blocker', 'report-review', 'raise-blocker'].includes(command)) {
    return deny(`Do not run "${command}". A Reviewer changes nothing.`, own);
  }
  return null;
}

/* Git */

interface Git {
  subcommand: string;
  rest: string[];
  /** Where it works, as given. */
  places: string[];
  settings: string[];
}

function gitOf(args: Word[]): Git {
  const places: string[] = [];
  const settings: string[] = [];
  let at = 0;
  for (; at < args.length && args[at]!.text.startsWith('-'); at++) {
    const [option = '', attached] = args[at]!.text.split(/=(.*)/s);
    if (option === '-c') settings.push(args[++at]?.text ?? '');
    else if (option.startsWith('-C') || option === '--git-dir' || option === '--work-tree') {
      const path = option.slice(2) && !option.startsWith('--') ? option.slice(2) : (attached ?? args[++at]?.text);
      if (path) places.push(path);
    } else if (option === '--namespace') at++;
  }
  const [subcommand = '', ...rest] = args.slice(at).map((word) => word.text);
  return { subcommand, rest, places, settings };
}

/** A push in any form, whatever the role. */
function isPush({ subcommand, rest, settings }: Git): boolean {
  if (settings.some((setting) => /^alias\..*push/is.test(setting))) return true;
  if (subcommand === 'push' || subcommand === 'send-pack') return true;
  if (subcommand === 'subtree' && rest.includes('push')) return true;
  const alias = rest.findIndex((word) => /^alias\./i.test(word));
  return subcommand === 'config' && alias >= 0 && rest.slice(alias).some((word) => word.includes('push'));
}

/** Git commands that change neither files nor branches, whatever they are given. */
const gitReaders = new Set(
  (
    'status log diff show ls-files ls-tree ls-remote cat-file rev-parse rev-list merge-base blame grep describe ' +
    'shortlog for-each-ref show-ref name-rev count-objects whatchanged diff-tree diff-index diff-files range-diff ' +
    'cherry check-ignore check-attr var version help'
  ).split(' '),
);

/** Whether the command may change files or branches. What is not known to only read does. */
function gitChanges({ subcommand, rest, settings }: Git): boolean {
  if (settings.some((setting) => /^alias\./i.test(setting))) return true;
  if (subcommand === '') return false;
  if (rest.some((word) => /^--output(=|$)/.test(word))) return true;
  if (gitReaders.has(subcommand)) return false;
  const plain = rest.filter((word) => !word.startsWith('-'));
  const listing = rest.some((word) => /^(-l|--list|--contains|--merged|--no-merged|--points-at|--show-current)$/.test(word));
  switch (subcommand) {
    case 'branch':
      return rest.some((word) => /^(-[a-zA-Z]*[dDmMcCfu]|--(delete|move|copy|force|set-upstream|unset-upstream|edit-description))/.test(word)) || (plain.length > 0 && !listing);
    case 'tag':
      return rest.some((word) => /^(-[adfsmFu]|--(delete|force|annotate|sign))/.test(word)) || (plain.length > 0 && !listing);
    case 'remote':
      return plain.length > 0 && !['show', 'get-url'].includes(plain[0]!);
    case 'config':
      return !rest.some((word) => /^(--get.*|--list|-l|get|list)$/.test(word)) && plain.length !== 1;
    case 'worktree':
      return plain[0] !== 'list';
    case 'stash':
      return !['list', 'show'].includes(plain[0] ?? '');
    case 'reflog':
      return ['expire', 'delete'].includes(plain[0] ?? '');
    case 'symbolic-ref':
      return plain.length > 1 || rest.includes('-d');
    default:
      return true;
  }
}

/** Git commands that write to the folder they are given. */
const gitWriters = new Set(['clone', 'init', 'worktree']);

/* The roles */

const pushDenial = deny(
  'Do not push. Only the script pushes, and only what the user approved.',
  'Commit your work. Merging and pushing are not yours.',
);

function shell(session: Session, line: string, cwd: string, powershell: boolean): Denial | null {
  if (/GIT_ALLOW_PROTOCOL/i.test(line)) {
    return deny(
      'Do not name GIT_ALLOW_PROTOCOL. The factory sets it, to keep git off the network.',
      'Run the command without it. To write about it in a file, use the Write tool.',
    );
  }
  const commands = commandsOf(line, powershell);
  for (const command of commands) {
    if (command.name === 'gh') {
      return deny('Do not run gh. Pushing and GitHub belong to the user and the script.', 'Commit your work, and leave the PR to the user.');
    }
    const { words } = command;
    for (let at = 0; at < words.length; at++) {
      if (nameOf(words[at]!.text) === 'git' && isPush(gitOf(words.slice(at + 1)))) return pushDenial;
    }
    const script = scriptCommand(command, session.commands);
    const denial = script === null ? null : scriptDenial(session, script);
    if (denial) return denial;
  }
  return stateInShell(session, commands, cwd) ?? byRole[session.role](session, commands, cwd);
}

/** Where each command runs, after the "cd"s before it. */
function* placed(commands: Simple[], cwd: string, home: string): Generator<{ command: Simple; at: string; target: string | null }> {
  let at = cwd;
  for (const command of commands) {
    const target = movers.has(command.name)
      ? (command.words.slice(command.program + 1).find((word) => !/^(-.+|\/d)$/i.test(word.text))?.text ?? '~')
      : null;
    yield { command, at, target };
    if (target !== null) at = target === '-' ? home : win32.resolve(at, placeOf(target, at) || '.');
  }
}

/** Only a command that reads may name the state file. */
function stateInShell(session: Session, commands: Simple[], cwd: string): Denial | null {
  for (const { command, at } of placed(commands, cwd, session.worktree || session.folder)) {
    const { words, content, code, name, program } = command;
    const written = redirected(command).find((path) => isState(session, path, at));
    if (written) return stateDenial(written);
    const inCode = code.find((each) => /factory-state/i.test(each) && writingCode.test(each));
    if (inCode) return stateDenial(stateName);
    const reading = name === 'git' ? !gitChanges(gitOf(words.slice(program + 1))) : null;
    for (const word of words) {
      if (word.redirect || content.has(word) || !isState(session, word.text, at)) continue;
      if (!(reading ?? (movers.has(name) || reads(command, word.text)))) return stateDenial(word.text);
    }
  }
  return null;
}

/** An Implementer, and deslop: the worktree and the report folder are theirs, and the Feature folder may only be read. */
function builder(session: Session, commands: Simple[], cwd: string): Denial | null {
  const { folder, worktree, reports } = session;
  const roots = [worktree, reports];
  const own = `Stay in ${worktree}, and write your report in ${reports}.`;
  const writing = commands.some(writes);
  let namesKept = false;
  let handedOn: string | null = null;
  for (const { command, at, target } of placed(commands, cwd, worktree)) {
    const outside = (path: string) => {
      const place = placeOf(path, at);
      return place === null || (place !== '' && !within(roots, place));
    };
    const isKept = (path: string) => {
      const place = placeOf(path, at);
      return Boolean(place) && outside(path) && isWithin(folder, place!);
    };
    const { words, program, name, content } = command;
    const script = scriptCommand(command, session.commands) !== null;
    for (let index = 0; index < words.length; index++) {
      const repo = words[index]!.text.match(/^(?:GIT_DIR|GIT_WORK_TREE)=(.+)/)?.[1];
      if (repo && outside(repo)) return deny(`Do not run git on ${repo}. It is not your worktree.`, own);
      if (nameOf(words[index]!.text) !== 'git') continue;
      const git = gitOf(words.slice(index + 1));
      const elsewhere = git.places.find(outside) ?? (gitWriters.has(git.subcommand) ? git.rest.find(outside) : undefined);
      if (elsewhere) return deny(`Do not run git on ${elsewhere}. It is outside your worktree.`, own);
    }
    // The script may also lie in the Feature folder.
    for (let index = 0; index < words.length; index++) {
      const word = words[index]!;
      if (content.has(word) || (script && nameOf(word.text) === 'factory.ts')) continue;
      const path = pathsIn(word.text).find(isKept);
      if (path === undefined) continue;
      namesKept = true;
      if (words[index - 1]?.redirect || (!reads(command, path) && !movers.has(name))) {
        return deny(
          `Only a command that reads, such as cat or grep, may name ${path}. You may not change what is there.`,
          `Read it with such a command or with Read. ${own}`,
        );
      }
    }
    if (changesWhatItIsHanded(command)) handedOn = name;
    if (writing) {
      const path = [...namedBy(command, command.words.some((word) => dotNetWrite.test(word.text))), ...redirected(command)]
        .find((found) => outside(found) && !isKept(found) && !(script && isScript(placeOf(found, at) ?? '')));
      if (path !== undefined) {
        return deny(
          `This command writes, and names ${path}, which is outside your worktree.`,
          `Write file contents with the Write tool. ${own}`,
        );
      }
    }
    if (target !== null && target !== '-' && outside(target)) return deny(`Do not move to ${target}. It is outside your worktree.`, own);
  }
  return namesKept && handedOn !== null
    ? deny(`${handedOn} is handed files through a pipe here, from a folder that you may not change.`, own)
    : null;
}

/** A Reviewer: nothing changes but what is in the report folder. */
function reviewer({ reports, worktree }: Session, commands: Simple[], cwd: string): Denial | null {
  const instead = `Read, run the repo's checks, and write only in your report folder, ${reports}, best with the Write tool.`;
  const refuse = (what: string) => deny(`${what} A Reviewer changes no files and no branches.`, instead);
  for (const { command, at } of placed(commands, cwd, worktree)) {
    const inReports = (path: string) => {
      const place = placeOf(path, at);
      return Boolean(place) && isWithin(reports, place!);
    };
    const harmlessPath = (path: string) => nowhere.test(path) || inReports(path);
    const { words, programs, name } = command;
    const written = redirected(command).find((path) => !inReports(path));
    if (written !== undefined) return refuse(`Do not write to ${written}.`);
    const args = writerArgs(command);
    if (args && (args.length === 0 || !args.every(harmlessPath))) return refuse(`Do not run "${words.map((word) => word.text).join(' ')}".`);
    if (writesByCode(command)) return refuse('Do not run code that writes files.');
    const fixing = words.find((word) => /^--(write|fix)(=|$)/.test(word.text));
    if (fixing) return refuse(`Do not run ${name} with ${fixing.text}.`);
    for (const index of programs) {
      if (nameOf(words[index]?.text ?? '') !== 'git') continue;
      const git = gitOf(words.slice(index + 1));
      const output = git.rest.find((word) => word.startsWith('--output='))?.slice('--output='.length);
      const harmless = output !== undefined && inReports(output) && gitReaders.has(git.subcommand);
      if (gitChanges(git) && !harmless) return refuse(`Do not run "git ${git.subcommand}".`);
    }
  }
  return null;
}

/** The Orchestrator, in the user's own session: the documents are its, the clones, worktrees, sessions and .claude/ are not. */
function orchestrator(session: Session, commands: Simple[], cwd: string): Denial | null {
  const { folder } = session;
  const instead = 'Edit only the documents of the Feature folder. Code is changed by the Implementer of a Ticket.';
  const refuse = (what: string, path: string, at: string) =>
    isSettings(session, path, at)
      ? settingsDenial(what)
      : deny(`${what} The clones, the worktrees and sessions/ belong to the Tickets and the script.`, instead);
  let kept: string[] | null = null;
  const isKept = (path: string, at: string) => {
    const place = placeOf(path, at);
    return place === null || (place !== '' && (isSettings(session, path, at) || within((kept ??= keptFromOrchestrator(session)), place)));
  };
  // .NET takes its paths in parentheses, which are read as commands of their own.
  const dotNet = commands.some(({ words }) => words.some((word) => !word.quoted && dotNetWrite.test(word.text)));
  let namesKept: [path: string, at: string] | undefined;
  let handedOn: string | null = null;
  for (const { command, at } of placed(commands, cwd, folder)) {
    const { words, programs, name } = command;
    for (const index of programs) {
      if (nameOf(words[index]?.text ?? '') !== 'git') continue;
      const git = gitOf(words.slice(index + 1));
      if (!gitChanges(git)) continue;
      const repo = words.flatMap((word) => word.text.match(/^(?:GIT_DIR|GIT_WORK_TREE)=(.+)/)?.[1] ?? []);
      const works = [...git.places, ...repo].reduce((from, path) => win32.resolve(from, placeOf(path, from) || '.'), at);
      const target = [works, ...(gitWriters.has(git.subcommand) ? git.rest.filter((word) => !word.startsWith('-')) : [])];
      const found = [...target, ...git.rest.filter((word) => isSettings(session, word, works))].find((path) => isKept(path, works));
      if (found !== undefined) return refuse(`Do not run "git ${git.subcommand}" on ${found}.`, found, works);
    }
    const written = redirected(command).find((path) => isKept(path, at));
    if (written !== undefined) return refuse(`Do not write to ${written}.`, written, at);
    // A program that writes and names no file writes where it runs.
    const args = writerArgs(command);
    const rewrites = writesByCode(command) || words.some((word) => /^--(write|fix)(=|$)/.test(word.text));
    const changed = [...(args?.length === 0 ? ['.'] : (args ?? [])), ...(rewrites || dotNet ? namedBy(command, dotNet) : [])];
    const found = changed.find((path) => isKept(path, at));
    if (found !== undefined) return refuse(`Do not change ${found}.`, found, at);
    if (changesWhatItIsHanded(command)) handedOn = name;
    const path = movers.has(name) ? undefined : namedBy(command).find((each) => isKept(each, at));
    if (path !== undefined) namesKept ??= [path, at];
  }
  return namesKept && handedOn !== null ? refuse(`${handedOn} is handed files through a pipe here.`, ...namesKept) : null;
}

const byRole = { orchestrator, implementer: builder, deslop: builder, reviewer };

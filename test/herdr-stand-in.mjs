/**
 * Stands in for `hc` and `herdr-app`: the script runs `node <a copy of this file> <program> <args...>`. It adds each
 * call to "calls.jsonl" beside itself, and keeps the terminals and tabs that were opened in "window.json" beside itself,
 * which "herdr-app ls", "hc get" and "hc ls" then answer from. A test says only what is special: "answers.json" holds
 * `{ code, output }` by the start of a command line, such as "herdr-app ls" or "hc get t2", and wins over the window.
 * The longest start that fits wins. With `{ stall }` the call does what it does and then takes that many milliseconds.
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const call = process.argv.slice(2);
appendFileSync(join(import.meta.dirname, 'calls.jsonl'), `${JSON.stringify(call)}\n`);

const answersFile = join(import.meta.dirname, 'answers.json');
const answers = existsSync(answersFile) ? JSON.parse(readFileSync(answersFile, 'utf8')) : {};
const line = call.join(' ');
const start = Object.keys(answers)
  .filter((each) => line === each || line.startsWith(`${each} `))
  .sort((a, b) => b.length - a.length)[0];

const windowFile = join(import.meta.dirname, 'window.json');

/** What the programs would answer of the window, which this call may change. */
function answer() {
  if (!existsSync(windowFile)) return {};
  const window = JSON.parse(readFileSync(windowFile, 'utf8'));
  const [program, verb, ...rest] = call;
  const tabs = () => window.spaces.flatMap((space) => space.tabs);
  const save = () => writeFileSync(windowFile, JSON.stringify(window));
  const printed = (value) => ({ output: JSON.stringify(value) });

  if (program === 'herdr-app' && verb === 'ls') {
    const shown = (terminal) => ({ terminal, status: window.terminals[terminal]?.status?.state ?? null });
    return printed({
      spaces: window.spaces.map((space) => ({
        ...space,
        tabs: space.tabs.map((tab) => ({ ...tab, terminals: tab.terminals.map(shown) })),
      })),
    });
  }
  if (program === 'herdr-app' && verb === 'do') {
    const [command, json] = rest;
    const args = JSON.parse(json);
    if (command === 'tab.new') {
      const terminal = `t${++window.last}`;
      window.terminals[terminal] = { address: terminal, state: 'live', labels: {}, argv: args.argv, cwd: args.folder };
      window.spaces.find((space) => space.id === args.space)?.tabs.push({ id: `tb-${window.last}`, name: args.name, terminals: [terminal] });
      save();
      return printed({ terminal });
    }
    const tab = tabs().find((each) => each.id === args.id);
    if (!tab) return { code: 1, output: '{"error":"no such tab"}' };
    if (command === 'tab.rename') tab.name = args.name;
    if (command === 'tab.close') {
      for (const space of window.spaces) space.tabs = space.tabs.filter((each) => each !== tab);
      for (const terminal of tab.terminals) if (window.terminals[terminal]) window.terminals[terminal].state = 'finished';
    }
    save();
    return printed({});
  }
  if (program === 'hc' && verb === 'run') {
    const labels = {};
    let cwd;
    let at = 0;
    for (; at < rest.length && rest[at].startsWith('--'); at++) {
      if (['--bg', '--json', '--outlive-parent'].includes(rest[at])) continue;
      const [flag, value] = [rest[at], rest[++at]];
      if (flag === '--cwd') cwd = value;
      if (flag === '--label') labels[value.slice(0, value.indexOf('='))] = value.slice(value.indexOf('=') + 1);
    }
    const terminal = `t${++window.last}`;
    const started = { address: terminal, state: 'live', labels, argv: rest.slice(at), cwd, status: { state: 'working' } };
    window.terminals[terminal] = started;
    window.spaces.find((space) => space.id === labels['herdr.space'])?.tabs.push({ id: `tb-${window.last}`, name: String(window.last), terminals: [terminal] });
    save();
    return printed(started);
  }
  if (program === 'hc' && verb === 'get') {
    const terminal = window.terminals[rest[0]];
    return terminal ? printed(terminal) : { code: 3, output: '{"error":{"kind":"not_found"}}' };
  }
  if (program === 'hc' && verb === 'ls') return printed({ terminals: Object.values(window.terminals) });
  return {};
}

const told = start ? answers[start] : undefined;
const { code = 0, output = '' } = told && !told.stall ? told : answer();
if (told?.stall) await new Promise((done) => setTimeout(done, told.stall));
process.stdout.write(output);
process.exitCode = code;

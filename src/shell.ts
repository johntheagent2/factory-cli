/**
 * Reads a command line of Bash or PowerShell as far as the guard needs it: the simple commands, their words without the
 * quotes, redirections to files, command substitutions and heredocs. Carried over from the factory's guard, with quotes,
 * substitutions, heredocs and comments read more exactly, so that text is not taken for a command.
 */

export interface Word {
  text: string;
  /** Some of it was in quotes. */
  quoted?: true;
  /** It is a here-string of PowerShell, which is text. */
  here?: true;
  /** An unquoted redirection to a file. The word after it is the file. */
  redirect?: true;
}

export interface Heredoc {
  body: string;
}

export interface Command {
  words: Word[];
  /** Commands joined by "|" share it. */
  pipeline: number;
  heredocs: Heredoc[];
}

/** The simple commands of a line, those of its substitutions among them. */
export function parse(source: string, powershell: boolean): Command[] {
  const line = source.replace(/\r\n/g, '\n').replace(/[\\`]\n/g, ' ').replace(/\$\{(\w+)\}/g, '$$$1');
  const commands: Command[] = [];
  let pipelines = 0;

  /** Reads from `start` to the end of the line, or to the unmatched `close`, and returns where it stopped. */
  function scan(start: number, close: ')' | '`' | ''): number {
    let pipeline = ++pipelines;
    let current: Command = { words: [], pipeline, heredocs: [] };
    let word: Word | null = null;
    let depth = 0;
    const pending: { command: Command; end: string; expands: boolean }[] = [];
    const add = (text: string) => {
      word ??= { text: '' };
      word.text += text;
    };
    const endWord = () => {
      if (word) current.words.push(word);
      word = null;
    };
    const endCommand = (piped = false) => {
      endWord();
      if (current.words.length > 0 || current.heredocs.length > 0) commands.push(current);
      if (!piped) pipeline = ++pipelines;
      current = { words: [], pipeline, heredocs: [] };
    };

    let i = start;
    for (; i < line.length; i++) {
      const char = line[i]!;
      const next = line[i + 1] ?? '';
      if (char === close && depth === 0) break;
      if (char === '\n') {
        endCommand(current.words.length === 0);
        i = heredocs(i + 1, pending) - 1;
      } else if (/\s/.test(char)) {
        endWord();
      } else if (char === '#' && !word) {
        while (i + 1 < line.length && line[i + 1] !== '\n') i++;
      } else if (powershell && char === '<' && next === '#') {
        const end = line.indexOf('#>', i + 2);
        i = end < 0 ? line.length : end + 1;
      } else if (powershell && char === '@' && (next === "'" || next === '"') && line[i + 2] === '\n') {
        const end = line.indexOf(`\n${next}@`, i + 2);
        const stop = end < 0 ? line.length : end;
        if (next === '"') substitutions(i + 3, stop);
        add(line.slice(i + 3, stop));
        word!.quoted = word!.here = true;
        current.heredocs.push({ body: word!.text });
        i = stop + 2;
      } else if (char === "'") {
        const end = line.indexOf("'", i + 1);
        add(line.slice(i + 1, end < 0 ? line.length : end));
        word!.quoted = true;
        i = end < 0 ? line.length : end;
      } else if (char === '"') {
        add('');
        word!.quoted = true;
        i = doubleQuoted(i + 1, add);
      } else if (char === '$' && next === '(') {
        add('$()');
        i = scan(i + 2, ')');
      } else if (char === '`') {
        if (powershell) add(line[++i] ?? '');
        else {
          add('$()');
          i = scan(i + 1, '`');
        }
      } else if (char === '\\' && !powershell && (next === '"' || next === "'")) {
        add(line[++i]!);
      } else if (char === '>') {
        // "2>" and "&>" name a stream, not a word.
        if (word && /^[0-9*]$/.test((word as Word).text)) word = null;
        endWord();
        if (next === '>' || next === '|') i++;
        if (line[i + 1] === '&' && /[0-9-]/.test(line[i + 2] ?? '')) i += 2;
        else current.words.push({ text: '>', redirect: true });
      } else if (char === '<') {
        endWord();
        // "<<<" and "<" give the command what follows. "<<" starts a heredoc, which PowerShell would not run at all.
        const heredoc = next === '<' && line[i + 2] !== '<' && /^<<(-?)[ \t]*(\\?)(["']?)([A-Za-z_][\w.-]*)\3/.exec(line.slice(i));
        if (heredoc) {
          pending.push({ command: current, end: heredoc[4]!, expands: !heredoc[2] && !heredoc[3] });
          i += heredoc[0].length - 1;
        } else while (line[i + 1] === '<') i++;
      } else if (char === '{' && (next === '}' || (word as Word | null)?.text.endsWith('@'))) {
        // The "{}" of "find", and the "@{u}" of git.
        const end = line.indexOf('}', i);
        add(line.slice(i, end < 0 ? line.length : end + 1));
        i = end < 0 ? line.length : end;
      } else if (char === '|') {
        const or = next === '|';
        if (or) i++;
        endCommand(!or);
      } else if (char === ';' || char === '&' || char === '{' || char === '}') {
        endCommand();
      } else if (char === '(') {
        depth++;
        endCommand();
      } else if (char === ')') {
        depth--;
        endCommand();
      } else {
        add(char);
      }
    }
    endCommand();
    return i;
  }

  /** Reads what follows an opening double quote, and returns where the closing one is. */
  function doubleQuoted(start: number, add: (text: string) => void): number {
    let i = start;
    for (; i < line.length && line[i] !== '"'; i++) {
      const char = line[i]!;
      const next = line[i + 1] ?? '';
      if (char === '\\' && next === '"') add(line[++i]!);
      else if (char === '\\' && next === '\\') add(line.slice(i, ++i + 1));
      else if (char === '`' && powershell) add(line[++i] ?? '');
      else if (char === '`') {
        add('$()');
        i = scan(i + 1, '`');
      } else if (char === '$' && next === '(') {
        // Double quotes do not stop a command substitution.
        add('$()');
        i = scan(i + 2, ')');
      } else add(char);
    }
    return i;
  }

  /** The commands that are substituted into text between these two places. */
  function substitutions(start: number, end: number): void {
    for (let i = start; i < end; i++) {
      if (line[i] === '$' && line[i + 1] === '(') i = scan(i + 2, ')');
      else if (line[i] === '`' && !powershell) i = scan(i + 1, '`');
    }
  }

  /** Takes the bodies of the heredocs that were opened on the line that has ended, and returns where to go on. */
  function heredocs(start: number, pending: { command: Command; end: string; expands: boolean }[]): number {
    let at = start;
    for (const { command, end, expands } of pending.splice(0)) {
      for (let from = at; from < line.length; ) {
        const newline = line.indexOf('\n', from);
        const to = newline < 0 ? line.length : newline;
        if (line.slice(from, to).trim() === end) {
          command.heredocs.push({ body: line.slice(at, from) });
          if (expands) substitutions(at, from);
          at = to + 1;
          break;
        }
        // Without its last line it is no heredoc, and the lines are read as commands.
        from = to + 1;
      }
    }
    return at;
  }

  scan(0, '');
  return commands;
}

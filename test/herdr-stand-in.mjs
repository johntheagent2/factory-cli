/**
 * Stands in for `hc` and `herdr-app`: the script runs `node <a copy of this file> <program> <args...>`. It adds each
 * call to "calls.jsonl" beside itself, and answers from "answers.json" beside itself, which holds `{ code, output }` by
 * the start of a command line, such as "herdr-app ls". The longest start that fits wins, and a call none fits succeeds
 * and prints nothing.
 */
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const call = process.argv.slice(2);
appendFileSync(join(import.meta.dirname, 'calls.jsonl'), `${JSON.stringify(call)}\n`);

const answersFile = join(import.meta.dirname, 'answers.json');
const answers = existsSync(answersFile) ? JSON.parse(readFileSync(answersFile, 'utf8')) : {};
const line = call.join(' ');
const start = Object.keys(answers)
  .filter((each) => line === each || line.startsWith(`${each} `))
  .sort((a, b) => b.length - a.length)[0];
const { code = 0, output = '' } = start ? answers[start] : {};
process.stdout.write(output);
process.exitCode = code;

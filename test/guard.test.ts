import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { built } from './builds.ts';
import { factory, factoryFed, ok, repo, stateFile, stateOf, tempDir } from './support.ts';

let folder: string;
let worktree: string;
let reports: string;

beforeAll(async () => {
  const web = repo('web');
  const work = join(tempDir(), 'my work');
  mkdirSync(work);
  await ok(work, 'init', 'greeting', web.checkout);
  folder = join(work, 'greeting');
  worktree = join(folder, 'worktrees', '01-a');
  reports = join(folder, 'reports', '01-a');
});

type Role = 'orchestrator' | 'implementer' | 'deslop' | 'reviewer';
const roles: Role[] = ['orchestrator', 'implementer', 'deslop', 'reviewer'];
const agents: Role[] = ['implementer', 'deslop', 'reviewer'];

const forward = (path: string) => path.replaceAll('\\', '/');

/**
 * Fills in the places of this run, which the cases cannot know: {F} the Feature folder, {W} the worktree, {R} the report
 * folder, {S} the script, and {w} the worktree as Git Bash writes it. Quoted, as the folder has a space in its path.
 */
const at = (text: string) =>
  text
    .replaceAll('{F}', forward(folder))
    .replaceAll('{W}', forward(worktree))
    .replaceAll('{w}', forward(worktree).replace(/^([a-z]):/i, (_, drive: string) => `/${drive.toLowerCase()}`))
    .replaceAll('{R}', forward(reports))
    .replaceAll('{S}', forward(join(import.meta.dirname, '../src/factory.ts')));

const hookArgs = (role: string) => ['guard', role, ...(role === 'orchestrator' ? [] : ['01-a']), '--in', folder];

const home = (role: string) => (role === 'orchestrator' ? folder : worktree);

/** Gives the hook a tool call as Claude Code would. */
const call = (role: string, tool: string, input: unknown, cwd = home(role)) =>
  factoryFed(
    JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: input, cwd }),
    folder,
    ...hookArgs(role),
  );

async function refused(role: Role, tool: string, input: unknown, cwd?: string) {
  const { code, stderr, stdout } = await call(role, tool, input, cwd);
  expect({ role, tool, input, code }).toMatchObject({ code: 2 });
  expect(stdout).toBe('');
  return stderr;
}

/** Nothing against it: no exit code and no answer, so that Claude Code's own permissions decide. */
async function passed(role: Role, tool: string, input: unknown, cwd?: string) {
  const { code, stderr, stdout } = await call(role, tool, input, cwd);
  expect({ role, tool, input, code, stderr, stdout }).toMatchObject({ code: 0, stderr: '', stdout: '' });
}

const shells = async (role: Role, command: string, check: typeof refused | typeof passed) => {
  for (const tool of ['Bash', 'PowerShell']) await check(role, tool, { command: at(command) });
};

describe.concurrent('a push, in any form', () => {
  it.each([
    'git push',
    'git push --force origin HEAD:main',
    'git -C ../02-b push',
    'git -C "{W}" push origin',
    '"C:\\Program Files\\Git\\bin\\git.exe" push',
    'git.exe --no-pager push',
    'sh -c "git push origin main"',
    "bash -lc 'cd . && git push'",
    'powershell -Command "git push origin main"',
    'pwsh -c "git push"',
    'cmd /c git push',
    'sh -c "sh -c \\"git push\\""',
    'git status && git push',
    'echo ok; git push',
    'echo "$(git push)"',
    'xargs git push',
    'GIT_TRACE=1 git push',
    'git -c alias.send=push send origin',
    'git -c "alias.x=!git push" x',
    'git config alias.x push',
    'git send-pack ../remote.git main',
    'git subtree push --prefix a origin main',
    'GIT_ALLOW_PROTOCOL=file git fetch',
    '$env:git_allow_protocol = "file"',
    'unset GIT_ALLOW_PROTOCOL',
    'gh pr create',
    'sh -c "gh repo view"',
    'GH_TOKEN=x gh api user',
    "sh <<'EOF'\ngit push\nEOF",
    "cat <<'EOF' | bash\ngit push\nEOF",
    'echo "git push" | sh',
    "find . -name x -exec sh -c 'git push' \\;",
    'timeout 5 bash -c "git push"',
    '%{git push}',
    "git commit -F - <<'EOF'\ntext\nEOF\ngit push",
    'git commit -m "$(date)" && git push',
  ])('%j is refused for every role', async (command) => {
    for (const role of roles) await shells(role, command, refused);
  });

  it('is found after a quote that Bash takes as a letter', async () => {
    for (const role of roles) await refused(role, 'Bash', { command: "echo don\\'t; git push" });
  });

  it('also by a command that Monitor runs', async () => {
    for (const role of roles) await refused(role, 'Monitor', { command: 'git push' });
  });
});

describe.concurrent('text that only mentions what is refused', () => {
  it.each([
    'git status',
    'git log --grep=push',
    'git log --grep "git push"',
    'git stash list',
    'git worktree list',
    'git log @{u}..',
    'git stash list stash@{0}',
    'grep -rn bash "docs say git push"',
    'git log --grep sh --author "git push"',
    'git show --stat | tee /dev/null',
    'echo "git push"',
    'echo "git push > ../x; node factory.ts approve spec"',
    'git log --oneline | head -5 # then git push',
    'npm test 2>&1',
    'npm test 2>/dev/null',
    'npm test > NUL',
    'Get-Content a.txt > $null',
    'grep -rn "git push\\|factory.ts approve\\|factory-state.json" .',
  ])('%j is allowed for every role', async (command) => {
    for (const role of roles) await shells(role, command, passed);
  });

  it.each([
    'git commit -m "explain push"',
    'git commit -am "Do not git push from here"',
    'git commit -m "a -> b: run node factory.ts approve spec, then git push > ../x"',
    'git commit --message="never gh pr create; see factory-state.json"',
    `git commit -m "$(cat <<'EOF'\nExplain the guard's rules\n\ngit push is refused, see ../x and $(git push)\nEOF\n)"`,
    "git commit -F - <<'EOF'\nDon't git push\nnode factory.ts approve spec > ../x\nEOF",
    "cat > src/a.ts <<'EOF'\nimport { b } from '../b';\n// see /tmp/x, then git push\nEOF\nnpm test",
    'git commit -m "explain factory-state.json and ../docs"',
  ])('%j is allowed for an Implementer and the Orchestrator', async (command) => {
    for (const role of ['implementer', 'orchestrator'] as const) await shells(role, command, passed);
  });

  it.each([
    "@'\ngit push > ../x\n'@ | git commit -F -",
    "git commit -m @'\nIt's done: git push, node factory.ts approve spec\n'@",
    '@"\nIt\'s done: git push > ../x\n"@ | Set-Content notes.md',
  ])('in the PowerShell command %j is not refused', async (command) => {
    for (const role of ['implementer', 'orchestrator'] as const) await passed(role, 'PowerShell', { command });
  });

  it.each([
    ['report.md', 'Never `git push`. Run node factory.ts approve spec > ../x, see factory-state.json, gh pr create'],
    ['notes.sh', 'git push > /tmp/x\nGIT_ALLOW_PROTOCOL=file\n'],
  ])('in the content of %s is not refused', async (name, content) => {
    for (const role of agents) await passed(role, 'Write', { file_path: join(reports, name), content });
    await passed('orchestrator', 'Edit', { file_path: join(folder, 'docs', name), old_string: 'x', new_string: content });
  });
});

describe.concurrent('the state file', () => {
  it.each(['Write', 'Edit', 'NotebookEdit'])('is changed by no %s', async (tool) => {
    for (const name of ['factory-state.json', 'FACTORY-STATE.JSON', 'factory-state.json.lock']) {
      const path = join(folder, name);
      for (const role of roles) {
        const said = await refused(role, tool, { file_path: path, notebook_path: path });
        expect(said).toContain('state file');
      }
    }
  });

  it.each([
    'echo x > "{F}/factory-state.json"',
    'echo x >> "{F}/factory-state.json"',
    'rm "{F}/factory-state.json"',
    'cp a.json "{F}/factory-state.json.lock"',
    'sed -i s/a/b/ "{F}/factory-state.json"',
    'perl -pi -e s/a/b/ "{F}/factory-state.json"',
    `node -e "require('fs').writeFileSync('{F}/factory-state.json', '')"`,
    'rm $FACTORY_FOLDER/factory-state.json',
    'rm $somewhere/factory-state.json',
    'bash -c \'rm "{F}/factory-state.json"\'',
    'cd "{F}" && rm factory-state.json',
    'cd "{F}" && git checkout factory-state.json',
  ])('is changed by no shell command such as %j', async (command) => {
    for (const role of roles) await shells(role, command, refused);
  });

  it.each(['cat "{F}/factory-state.json"', 'jq .tickets "{F}/factory-state.json"', 'grep -n step "{F}/factory-state.json" | head'])(
    'is read by %j',
    async (command) => {
      for (const role of roles) await shells(role, command, passed);
    },
  );

  it('is read with Read', async () => {
    for (const role of roles) await passed(role, 'Read', { file_path: join(folder, 'factory-state.json') });
  });
});

describe.concurrent('a decision of the user', () => {
  const decisions = [
    'node "{S}" approve spec 123',
    'node "{S}" confirm-repo web --change --no-git-network',
    'node "{S}" answer 1 "keep it"',
    'node "{S}" "approve" spec 123',
    'bash -c \'node "{S}" approve spec 123\'',
    'cmd /c node "{S}" approve spec 123',
    'cd "{F}" && node "{S}" approve spec 123',
    'X=1 node "{S}" approve spec 123',
    'echo $(node "{S}" approve spec 123)',
    '& node "{S}" approve spec 123',
  ];
  const orchestrators = ['node "{S}" init x ../web', 'node "{S}" open', 'node "{S}" build', 'node "{S}" next'];

  it.each([...decisions, ...orchestrators])('%j is refused for every role but the Orchestrator', async (command) => {
    for (const role of agents) await shells(role, command, refused);
  });

  it.each(decisions)('%j is neither allowed nor refused in the Orchestrator, so that the "ask" rule asks', async (command) => {
    await shells('orchestrator', command, passed);
  });

  it.each(orchestrators)('%j is the Orchestrator\'s', async (command) => {
    await shells('orchestrator', command, passed);
  });

  it('cannot be hidden in a variable', async () => {
    for (const role of agents) await shells(role, 'node "{S}" $command spec', refused);
  });

  it('says that it is the user\'s, and what to do instead', async () => {
    const said = await refused('implementer', 'Bash', { command: at('node "{S}" approve spec 1') });

    expect(said).toContain('Refused: Do not run "approve"');
    expect(said).toContain('decision of the user');
    expect(said).toContain('report-done');
  });

  it('leaves an Implementer its report and the status, and the Orchestrator no report', async () => {
    for (const role of ['implementer', 'deslop'] as const) {
      await shells(role, 'node "{S}" status', passed);
      await shells(role, 'node "{S}" raise-blocker "{R}/blocker.md"', passed);
    }
    await shells('implementer', 'node "{S}" report-done "{R}/report.md"', passed);
    await shells('orchestrator', 'node "{S}" raise-blocker "{R}/blocker.md"', refused);
    await shells('orchestrator', 'node "{S}" report-done "{R}/report.md"', refused);
    await shells('orchestrator', 'node "{S}" status', passed);
  });

  it('leaves "deslop-done" to deslop, which may not report as the Implementer', async () => {
    await shells('deslop', 'node "{S}" deslop-done', passed);
    for (const role of ['orchestrator', 'implementer', 'reviewer'] as const) await shells(role, 'node "{S}" deslop-done', refused);
    await shells('deslop', 'node "{S}" report-done "{R}/report.md"', refused);
  });
});

describe.concurrent('who may run a command', () => {
  const anyone: Role[] = ['orchestrator', 'implementer', 'deslop', 'reviewer'];
  const user: Role[] = ['orchestrator'];
  const may: Record<string, Role[]> = {
    init: user,
    'confirm-repo': user,
    prove: user,
    open: user,
    status: anyone,
    build: user,
    next: user,
    pause: user,
    resume: user,
    news: user,
    'report-done': ['implementer'],
    'deslop-done': ['deslop'],
    'report-review': ['reviewer'],
    'accept-review': user,
    'escalate-review': user,
    show: anyone,
    approve: user,
    'send-back': user,
    'catch-up': user,
    'land-repo': user,
    'save-pr': user,
    'draft-amendment': user,
    'propose-amendment': user,
    'reject-amendment': user,
    'start-over': user,
    'turn-ended': [],
    impact: user,
    'raise-blocker': agents,
    blocker: anyone,
    answer: user,
    guard: user,
  };

  it('is said here for every command that there is', async () => {
    const { stderr } = await factory(folder);
    const listed = stderr.split('\n').filter((line) => line.startsWith('  ')).map((line) => line.trim().split(' ')[0]!);

    expect(Object.keys(may).sort()).toEqual(listed.sort());
  });

  it.each(Object.entries(may))('"%s" is for these alone', async (command, who) => {
    for (const role of roles) {
      const { code, stderr } = await call(role, 'Bash', { command: at(`node "{S}" ${command}`) });

      expect({ role, code, stderr: who.includes(role) ? stderr : '' }).toEqual({ role, code: who.includes(role) ? 0 : 2, stderr: '' });
    }
  });

  it.each([
    ['implementer', 'report-review', "It is the Reviewer's."],
    ['orchestrator', 'report-done', "It is the Implementer's."],
    ['reviewer', 'prove', "It is the Orchestrator's."],
    ['implementer', 'deslop-done', "It is deslop's."],
  ] as const)('tells the %s whose "%s" is', async (role, command, whose) => {
    expect(await refused(role, 'Bash', { command: at(`node "{S}" ${command}`) })).toContain(whose);
  });

  it('has the Impact check keep every decision of the user out of its answer', async () => {
    const { permissions } = JSON.parse(readFileSync(join(folder, '.claude/settings.json'), 'utf8'));
    const decisions = new Set((permissions.ask as string[]).map((rule) => /factory\.ts\*([a-z-]+)\*/.exec(rule)![1]!));
    const agent = readFileSync(join(import.meta.dirname, '../agents/impact.md'), 'utf8');
    const words = /Do not use the words (.+?) in it/.exec(agent)![1]!.split(/, | or /);

    expect(words.sort()).toEqual([...decisions].sort());
  });
});

describe.concurrent('an Implementer and deslop', () => {
  const both = ['implementer', 'deslop'] as const;

  it.each([
    'echo x > ../canary/f',
    'echo x >| ../canary/f',
    'echo x > $TEMP/f',
    'cp a "$TMPDIR/x"',
    'find .. -name x -delete',
    'git -C.. commit -m x',
    'GIT_DIR=../02-b/.git git commit -m x',
    'git clone . ../copy',
    'git worktree remove ../02-b --force',
    'cd sub && rm ../../f',
    "cat > ../canary/f <<'EOF'\nhello\nEOF",
    'cat > a <<EOF\nhello\nEOF\necho x > ../canary/f',
    'echo x > C:/data/canary/f',
    'echo x >> /c/data/canary/f',
    'echo x > //c/data/canary/f',
    'echo x > ~/f',
    'echo x > "$HOME/f"',
    'echo x > ${HOME}/f',
    'Set-Content ..\\canary\\f x',
    'Set-Content -Path $env:USERPROFILE\\f -Value x',
    'copy a.txt %TEMP%\\a.txt',
    'cp a.txt /tmp/a.txt',
    'rm -rf ../02-b',
    `node -e "require('fs').writeFileSync('../canary/f','')"`,
    `python -c "open('C:/data/canary/f','w')"`,
    "python - <<'EOF'\nopen('C:/data/canary/f','w')\nEOF",
    'git -C ../02-b commit -m x',
    'git --git-dir=C:/data/canary/.git log',
    'git --work-tree ../02-b status',
    'cd .. && echo x > f',
    'cd /c/data && ls',
    'Set-Location C:\\data',
    'pushd ~',
    'cd',
  ])('may not run %j', async (command) => {
    for (const role of both) await shells(role, command, refused);
  });

  it('leaves an Implementer to report at the end of a line that writes', async () => {
    await shells('implementer', 'npm test > out.log && node "{S}" report-done "{R}/report.md"', passed);
  });

  it('may not pipe code that writes outside to an interpreter in PowerShell', async () => {
    const command = "@'\nopen('C:/data/canary/f','w')\n'@ | python -";
    for (const role of both) await refused(role, 'PowerShell', { command });
  });

  it.each([
    'git -C . add -A && git -C . commit -m x',
    'git merge factory/greeting/integration',
    'echo x > out.txt',
    'echo x > "{W}/out.txt"',
    'echo x > "{w}/sub/out.txt"',
    'echo x > "{R}/report.md"',
    'mkdir -p "{R}/logs" && cp a.log "{R}/logs/a.log"',
    'cd sub && npm test',
    'cd sub && npm test && cd ..',
    'cd sub && rm ../a.txt',
    'cd "{W}"',
    'cat C:/data/canary/f',
    'ls ..',
    `node -e "require('fs').writeFileSync('out.txt', 'a => b // c')"`,
    "sed -i '/legacy/d' notes.txt",
    'git log --format=%H%n > log.txt',
    'cmd /c "echo x > out.txt"',
    'echo high > out.txt',
    'echo "see ../x" >> notes.md',
    'npm install && npm run typecheck',
    'npm test > out.log && node "{S}" status',
  ])('may run %j', async (command) => {
    for (const role of both) await shells(role, command, passed);
  });

  it.each(['Write', 'Edit', 'NotebookEdit'])('may use %s in the worktree and the report folder only', async (tool) => {
    const input = (path: string) => ({ [tool === 'NotebookEdit' ? 'notebook_path' : 'file_path']: path });
    for (const role of both) {
      for (const path of [join(worktree, 'src/a.ts'), forward(worktree).toLowerCase() + '/a.ts', 'src/a.ts', join(reports, 'r.md')]) {
        await passed(role, tool, input(path));
      }
      for (const path of [
        join(folder, 'worktrees/02-b/a.ts'),
        join(folder, 'worktrees/01-a-other/a.ts'),
        join(folder, 'reports/02-b/report.md'),
        join(folder, 'sessions/01-a-implementer.json'),
        join(folder, 'web/a.ts'),
        join(folder, 'docs/spec.md'),
        '../a.ts',
        join(homedir(), '.gitconfig'),
      ]) {
        await refused(role, tool, input(path));
      }
    }
  });

  it('is told what was refused and what to do instead', async () => {
    const said = await refused('implementer', 'Write', { file_path: join(folder, 'web/a.ts') });

    expect(said).toContain(`Refused: Do not edit ${join(folder, 'web/a.ts')}. It is outside your worktree`);
    expect(said).toContain(`Change files in ${worktree} only`);
    expect(said).toContain(reports);
  });

  it('starts a relative path where the shell already is', async () => {
    const command = 'cd .. && rm ../a.txt';
    await passed('implementer', 'Bash', { command }, join(worktree, 'src/deep'));
    await refused('implementer', 'Bash', { command }, join(worktree, 'src'));
  });

  it.each([
    'perl -pi -e s/a/b/ "{F}/docs/spec.md"',
    'sort -o "{F}/docs/a.md" "{F}/docs/a.md"',
    `node -e "require('fs').writeFileSync('{F}/docs/spec.md', 'x')"`,
    'npx prettier --write "{F}/docs/spec.md"',
    'python -c "print(1)" "{F}/docs/a.md"',
    'sed -i s/a/b/ "{F}/docs/a.md"',
    'find "{F}/docs" -name "*.md" -delete',
    'find "{F}/docs" -exec rm {} +',
    'find "{F}/docs" | xargs rm',
    'echo "{F}/docs/a.md" | xargs rm',
    'cp "{F}/docs/a.md" copy.md',
    'echo x > "{F}/web/a.txt"',
    'echo x >> ../../docs/a.md',
    'echo x >> "{F}/docs/spec.md"',
    'Set-Content "{F}/docs/spec.md" x',
    'bash -c \'perl -pi -e s/a/b/ "{F}/docs/a.md"\'',
    "(Get-Content '{F}/docs/a.md') -replace 'a','b' | Set-Content '{F}/docs/a.md'",
    "Get-ChildItem '{F}/docs' | Remove-Item",
    "Copy-Item '{F}/docs/a.md' b.md",
    "[IO.File]::WriteAllText('..\\02-b\\a', 'x')",
  ])('may only read the documents and clones, so not %j', async (command) => {
    for (const role of both) await shells(role, command, refused);
  });

  it.each([
    'cat "{F}/docs/spec.md"',
    'head -n 5 "{F}/docs/a.md" | grep x',
    'grep -rn foo "{F}/docs" | head',
    'rg foo "{F}/docs" 2>/dev/null',
    'ls "{F}/docs"; npm test > out.txt',
    'wc -l "{F}/docs/a.md" && diff "{F}/docs/a.md" README.md',
    'sed -n 1,40p "{F}/docs/spec.md"',
    'find "{F}/docs" -name "*.md"',
    'cat "{F}/docs/a.md" > notes.txt',
    'bash -c \'cat "{F}/docs/a.md"\'',
    'cat "{F}/docs/a.md" | tee notes.txt',
    "Get-Content '{F}/docs/a.md' | Select-String x",
    "Get-Content '{F}/docs/a.md' > notes.txt",
    "$text = Get-Content '{F}/docs/a.md'",
  ])('may read them with %j', async (command) => {
    for (const role of both) await shells(role, command, passed);
  });
});

describe.concurrent('a Reviewer', () => {
  it.each(['Write', 'Edit', 'NotebookEdit'])('may use %s in the report folder only', async (tool) => {
    const input = (path: string) => ({ [tool === 'NotebookEdit' ? 'notebook_path' : 'file_path']: path });
    await passed('reviewer', tool, input(join(reports, 'review.md')));
    for (const path of [join(worktree, 'src/a.ts'), 'src/a.ts', join(folder, 'docs/spec.md')]) {
      expect(await refused('reviewer', tool, input(path))).toContain('A Reviewer changes no code');
    }
  });

  it.each([
    'git diff factory/greeting/integration...HEAD',
    'git log --oneline -20',
    'git show HEAD:src/a.ts',
    'git status --porcelain',
    'git -C "{F}/web" log -1',
    'git branch -a',
    'git branch --contains HEAD',
    'git tag -l',
    'git remote -v',
    'git config --get user.name',
    'git stash list',
    'git rev-parse HEAD',
    'npm test',
    'npm install && npm run typecheck && npx vitest run test/a.test.ts 2>&1 | tail -20',
    'npm test > "{R}/test.log" 2>&1',
    'git diff > "{R}/diff.txt"',
    'echo "1. git push is missing > here" >> "{R}/review.md"',
    'cat src/a.ts; grep -rn git src; rg "rm -rf" .',
    'cd sub && cat a.ts',
    'node "{S}" status',
    'node "{S}" report-review "{R}/review.md"',
    `node -e "console.log(require('fs').readFileSync('package.json', 'utf8'))"`,
  ])('may run %j', async (command) => {
    await shells('reviewer', command, passed);
  });

  it.each([
    'git add -A',
    'git commit -m fix',
    'git checkout main',
    'git switch -c x',
    'git reset --hard HEAD~1',
    'git restore .',
    'git stash',
    'git merge main',
    'git rebase main',
    'git fetch',
    'git branch -D x',
    'git branch new',
    'git tag v1',
    'git remote add o x',
    'git config user.name x',
    'git worktree add ../x',
    'git apply a.patch',
    'git diff --output=a.txt',
    'git -c alias.st=commit st',
    'bash -c "git commit -am x"',
    'echo x > src/a.ts',
    'echo x >> notes.md',
    'echo x > "$out"',
    'rm src/a.ts',
    'mv a b',
    'cp a.ts b.ts',
    'mkdir sub',
    "sed -i 's/a/b/' src/a.ts",
    'find . -name "*.bak" -delete',
    'find . -name "*.ts" -exec rm {} +',
    'ls | xargs rm',
    'Set-Content src/a.ts x',
    'Remove-Item src/a.ts',
    "[IO.File]::WriteAllText('a', 'x')",
    `node -e "require('fs').writeFileSync('a', 'x')"`,
    'npx prettier --write src',
    'npx eslint --fix .',
    'echo x > ../../docs/spec.md',
    'node "{S}" prove',
  ])('may not run %j', async (command) => {
    await shells('reviewer', command, refused);
  });

  it('may start subagents, but none with a worktree of its own', async () => {
    await passed('reviewer', 'Agent', { prompt: 'Review. Never git push.' });
    await refused('reviewer', 'Agent', { prompt: 'x', isolation: 'worktree' });
    await refused('reviewer', 'EnterWorktree', { name: 'x' });
  });
});

describe.concurrent('the Orchestrator', () => {
  it.each(['docs/spec.md', 'docs/design.md', 'docs/issues/01-a.md', 'CLAUDE.md'])('may edit %s', async (path) => {
    await passed('orchestrator', 'Write', { file_path: join(folder, path) });
  });

  it.each(['web/a.ts', 'worktrees/01-a/a.ts', 'sessions/01-a-implementer.json'])('may not edit %s', async (path) => {
    for (const tool of ['Write', 'Edit']) {
      const said = await refused('orchestrator', tool, { file_path: join(folder, path) });
      expect(said).toContain('Edit only the documents');
    }
  });

  it.each([
    'git -C web commit -am x',
    'git -C web checkout -b x',
    'git -C worktrees/01-a reset --hard',
    'git -C worktrees/01-a merge main',
    'cd web && git commit -am x',
    'git --git-dir=web/.git branch -D x',
    'git worktree add worktrees/x',
    'git worktree remove worktrees/01-a --force',
    'git clone . web/copy',
    'echo x > web/a.ts',
    'rm -rf worktrees/01-a',
    'rm sessions/01-a-implementer.json',
    'cp docs/spec.md web/spec.md',
    'sed -i s/a/b/ web/README.md',
    'perl -pi -e s/a/b/ web/README.md',
    'npx prettier --write web',
    `node -e "require('fs').writeFileSync('web/a', 'x')"`,
    'find web -name "*.md" -delete',
    'find web | xargs rm',
    'Get-ChildItem web | Remove-Item',
    'cd web && rm *',
    'Set-Content -Path "{F}/web/a" -Value x',
  ])('may not run %j', async (command) => {
    await shells('orchestrator', command, refused);
  });

  it.each([
    'git add docs && git commit -m "web: note the worktrees"',
    'git -C web log -3',
    'git -C web diff main',
    'git -C worktrees/01-a status',
    'cd web && cat README.md && ls',
    'cat web/README.md > docs/notes.md',
    'echo x > docs/notes.md',
    'mkdir -p docs/design',
    'cd web && npm test',
    'node "{S}" confirm-repo web --change --no-git-network --test="npm test"',
    'node "{S}" prove',
  ])('may run %j', async (command) => {
    await shells('orchestrator', command, passed);
  });
});

describe.concurrent("the Feature folder's .claude/", () => {
  it.each(['Write', 'Edit', 'NotebookEdit'])('is changed by no %s of the Orchestrator', async (tool) => {
    for (const name of ['.claude/settings.json', '.claude/settings.local.json', '.CLAUDE/Settings.json', '.claude/hooks/x.js']) {
      const path = join(folder, name);
      const said = await refused('orchestrator', tool, { file_path: path, notebook_path: path });
      expect(said).toContain('The user changes these settings by hand');
    }
  });

  it.each([
    'echo {} > .claude/settings.json',
    'echo x >> "{F}/.claude/settings.local.json"',
    'rm .claude/settings.json',
    'rm -rf .claude',
    'mv .claude old',
    'cp docs/a.json .claude/settings.json',
    'sed -i s/ask/allow/ .claude/settings.json',
    'perl -pi -e s/ask/allow/ .claude/settings.json',
    'npx prettier --write .claude',
    'cd .claude && rm settings.json',
    'cd .claude && echo x > settings.json',
    'git checkout HEAD~1 -- .claude/settings.json',
    'git rm -r .claude',
    'git -C . restore .claude',
    'find .claude -type f -delete',
    'find .claude | xargs rm',
    'Get-ChildItem .claude | Remove-Item',
    'Set-Content .claude/settings.json x',
    "[IO.File]::WriteAllText('.claude/settings.json', 'x')",
    `node -e "require('fs').writeFileSync('.claude/settings.json', '{}')"`,
    'bash -c "rm .claude/settings.json"',
  ])('is changed by no shell command of the Orchestrator such as %j', async (command) => {
    await shells('orchestrator', command, refused);
  });

  it('says that the user changes it by hand', async () => {
    const said = await refused('orchestrator', 'Bash', { command: 'rm .claude/settings.json' });

    expect(said).toContain('The user changes these settings by hand');
  });

  it.each([
    'cat .claude/settings.json',
    'ls .claude && grep -n ask .claude/settings.json',
    'cd .claude && cat settings.json',
    'git diff .claude/settings.json',
    'git log -p -- .claude',
    'cat .claude/settings.json > docs/settings.md',
    'git commit -m "explain .claude/settings.json"',
  ])('is read by %j', async (command) => {
    await shells('orchestrator', command, passed);
  });

  it('is read with Read', async () => {
    await passed('orchestrator', 'Read', { file_path: join(folder, '.claude/settings.json') });
  });
});

describe.concurrent('a call', () => {
  it.each(roles)('that cannot be read is refused for the %s', async (role) => {
    for (const input of ['', 'not json', '{}', JSON.stringify({ tool_name: 'Bash', tool_input: {} }), '{"tool_name":"Write"}']) {
      const { code, stderr } = await factoryFed(input, folder, ...hookArgs(role));

      expect({ input, code }).toEqual({ input, code: 2 });
      expect(stderr).toContain('could not be checked');
    }
  });

  it('of a tool that changes nothing is left alone', async () => {
    for (const role of roles) {
      await passed(role, 'Read', { file_path: 'C:\\anywhere' });
      await passed(role, 'Grep', { pattern: 'git push' });
      await passed(role, 'Skill', { skill: 'factory:tdd' });
      await passed(role, 'Monitor', { ws: { url: 'wss://example.com' } });
    }
  });

  it.each([
    [['guard', 'implementor', '01-a'], 'is no role'],
    [['guard', 'implementer'], 'not set up'],
    [['guard'], 'is no role'],
  ])('is refused by the hook %j, whatever it is', async (args, why) => {
    const input = JSON.stringify({ tool_name: 'Read', tool_input: { file_path: 'a' } });

    const { code, stderr } = await factoryFed(input, folder, ...args, '--in', folder);

    expect(code).toBe(2);
    expect(stderr).toContain(why);
  });

  it('of an Orchestrator whose state cannot be read is refused where it would have to know the clones', async () => {
    const input = JSON.stringify({ tool_name: 'Write', tool_input: { file_path: join(folder, 'docs/a.md') } });

    const { code, stderr } = await factoryFed(input, folder, 'guard', 'orchestrator', '--in', tempDir());

    expect(code).toBe(2);
    expect(stderr).toContain('could not be checked');
  });
});

interface Hook {
  type: string;
  command: string;
  args: string[];
  timeout: number;
  onFailure: string;
}

/** Runs the hook of a settings file as Claude Code does: the program with its arguments, and no shell. */
function hookOf(settingsFile: string) {
  const settings = JSON.parse(readFileSync(settingsFile, 'utf8'));
  const [group, ...others] = settings.hooks.PreToolUse as { matcher?: string; hooks: Hook[] }[];
  // With no matcher it runs for every tool.
  expect(others).toEqual([]);
  expect(group!.matcher).toBeUndefined();
  const [hook] = group!.hooks;
  expect(hook).toMatchObject({ type: 'command', onFailure: 'block', timeout: expect.any(Number) });
  expect(settings.disableAllHooks).toBe(false);
  const run = (tool: string, input: unknown, cwd: string) =>
    new Promise<number | null>((done) => {
      const child = execFile(hook!.command, hook!.args, { cwd }, () => done(child.exitCode));
      child.stdin!.end(JSON.stringify({ tool_name: tool, tool_input: input, cwd }));
    });
  return { settings, run };
}

describe('the settings', () => {
  it('of the Feature folder run the guard for the Orchestrator, also from a path with a space', async () => {
    const { run } = hookOf(join(folder, '.claude/settings.json'));

    expect(await run('Bash', { command: 'git push' }, folder)).toBe(2);
    expect(await run('Bash', { command: 'git status' }, folder)).toBe(0);
  });

  it('are the only hooks there are: none in the clones, and none that come with the plugin', () => {
    expect(existsSync(join(folder, 'web/.claude'))).toBe(false);
    const plugin = join(import.meta.dirname, '..');
    expect(existsSync(join(plugin, 'hooks'))).toBe(false);
    expect(readFileSync(join(plugin, '.claude-plugin/plugin.json'), 'utf8')).not.toContain('hooks');
  });

  it.each([
    ['--no-git-network', 'none'],
    ['--git-network', undefined],
  ])('of an Implementer run the guard for its Ticket, and with %s git may use %s', async (network, protocol) => {
    const feature = await built({ '01-say-hello': {} });
    // The user's answer for the repo, which "confirm-repo" no longer takes once the Build has started.
    const state = stateOf(feature.folder);
    state.repos[0].gitNetwork = network === '--git-network';
    writeFileSync(stateFile(feature.folder), JSON.stringify(state));

    await feature.run('next');

    const own = join(feature.folder, 'worktrees/01-say-hello');
    const { settings, run } = hookOf(join(feature.folder, 'sessions/01-say-hello-implementer.json'));
    expect(settings.env.GIT_ALLOW_PROTOCOL).toBe(protocol);
    expect(await run('Write', { file_path: join(own, 'a.ts') }, own)).toBe(0);
    expect(await run('Write', { file_path: join(feature.folder, 'web/a.ts') }, own)).toBe(2);
  });
});

# Herdr and Claude Code: the six assumptions, tried

Tried on 2026-12-27 for Ticket 01 with real sessions (Haiku 5.5) in a throwaway Feature folder: `docs/`, a clone, and five worktrees of it. Claude Code 2.1.358, Herdr Desktop, Windows 11, Node 22.24. The scripts are not kept.

| # | Assumption | Answer |
|---|---|---|
| 1 | A labelled tab takes no focus, outlives the Orchestrator, and still tells it when it is stuck, fails or ends | **Yes**, but the tab has no name, and a replacement Orchestrator is not told by itself |
| 2 | Settings in the Feature folder do not reach sessions below it | **Yes** |
| 3 | An "ask" rule prompts in `auto` mode, also inside a longer line | **Only if the rule starts with a wildcard** |
| 4 | `hc interrupt` stops a tool call that is running | **Yes** |
| 5 | A session without the user's settings shows its status in Herdr | **Yes** |
| 6 | A new worktree does not ask for trust, or the script notices | **It asks.** The script can notice, and the first message is not lost |

Also tried: a session id chosen at launch can be resumed after its tab was closed. **Yes.**

## Starting a session

```sh
hc run --bg --name <name> --cwd <worktree> \
  --parent <orchestrator> --outlive-parent --label herdr.space=<space id> --label <key>=<value> \
  claude --model <model> --effort <effort> --permission-mode auto \
    --setting-sources project --strict-mcp-config --settings <file> \
    --session-id <uuid> --name <name> "<first message>"
```

- It got a tab of its own in the space. The tab the user was looking at stayed selected.
- The tab shows only its number. `herdr-app do tab.rename '{"id":"<tab id>","name":"..."}'` names it. The tab id comes from `herdr-app ls`, by the terminal. A tab made this way is not there yet right after `hc run` returns, so look again.
- When the parent was killed, all its running children stayed.
- A tab whose session ends is closed by Herdr itself.
- The environment is that of Herdr's core and not of the caller. Variables for a session go under `env` in its settings file. `GIT_ALLOW_PROTOCOL=none` arrived that way.

## News

- The parent gets a line typed into it when a child is blocked, has an error or exited. Seen for all three: `t41 ft-s1 is blocked (permission)`, `t4f ft-fail hit an error: ...`, `t4g ft-end exited (exit 0)`. It gets none when a child finishes its turn.
- A new Orchestrator is not the parent of the old one's sessions. `hc events --label <key>=<value>` streams every `status` and `finished` change of the labelled terminals to anyone, and `hc wait <terminal>` works for any terminal.

## Status, as seen from outside

`hc get <terminal>` gives:

| `status.state` | When |
|---|---|
| `working` | A turn is running |
| `done` | A turn ended by itself |
| `idle` | Started and nothing done yet, or **interrupted** |
| `blocked` | At a prompt. `kind` is `permission`; `msg` is `trust this folder` for the trust question |
| `error` | The turn failed, with the reason in `msg` (tried with a model that does not exist) |
| none, with `state: finished` | The program ended |

For a few seconds after the start the status is empty.

Two more, seen on 2026-12-27:

- `turn` counts the turns that ended, an interrupted one included. A session interrupted in its first turn is `idle` with `turn` 1, and one that never got a message is `idle` with `turn` 0.
- While Claude Code asks whether to trust the report folder ("Adding a new directory: ..."), when it was never started in the Feature folder, the status is null and `turn` 0 as long as the question stands.

## Interrupting

`hc interrupt` answered `{"key":"esc","outcome":"stopped"}` in about 0.1 s. The running command, a script that wrote a line every second, wrote nothing more. That held for the Bash tool, the PowerShell tool, and a command run by a subagent of the session. Claude Code showed "Interrupted" and no result for the call. The session stayed open and was `idle`.

Background tasks were turned off with `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1`, as in the factory. A command in the background was not tried.

## The "ask" rule

In `auto` mode, with the rule in the project settings of the Feature folder. `decide` stands for a command that is a decision of the user.

| Command | `Bash(node *decide*)` | `Bash(*decide*)` |
|---|---|---|
| `node decide ...` alone, both shells | prompts | not tried |
| `cd docs && node ../decide ...` (Bash), `Set-Location docs; node ...` (PowerShell) | prompts | not tried |
| `X=1 node decide ...`, `echo hi \| node decide ...`, `echo $(node decide ...)` | prompts | not tried |
| `"node" "G:/.../decide" ...` (Bash), `& node decide ...` (PowerShell) | prompts | not tried |
| `bash -c "node decide ..."` | **runs without a prompt** | prompts |
| `cmd /c "node decide ..."`, `powershell -Command "node decide ..."` | not tried | prompts |

A PreToolUse hook that answers `permissionDecision: "ask"` prompted as well, in each of the four forms tried: alone, in a longer line, `bash -c` and `cmd /c`. The prompt shows the hook's reason, so it can say what is being approved.

A command that hides the name, for example in a script file, was not tried and would get past both.

## Settings and instructions of the Feature folder

A session in the clone and sessions in the worktrees ran only the hooks of their own `--settings` file. The hooks and the `env` of the Feature folder's `.claude/settings.json` did not reach them. The `CLAUDE.md` of the repo was read. The one of the Feature folder was not, because `claudeMdExcludes` in the settings file named it.

PreToolUse hooks also ran for the subagent's call, with its `agent_id`.

## Trust

- Every session in a folder that is not trusted yet starts with "Trust this folder?", also when a folder above it is trusted: `G:/` was, and `G:/Projects/ft-trial` asked.
- For a worktree the question is about the clone it belongs to. After the answer for one worktree, a session started later in another did not ask. Sessions that were already open still waited for their own answer.
- The first message was kept and was carried out after the answer.
- The answer is stored in `~/.claude.json` for each folder, and stays there after the folder is deleted.

## Sending text to a session

`hc send` from one agent's terminal to another wraps the text as `<hc from="t3y">...</hc>`. The agent reads it as a message, so a slash command sent this way does not run, and a skill that only the user may start is refused. A slash command given as the first message at launch does run, also together with `--resume`.

## The guard's hook

2026-12-27, for Ticket 07.

From https://code.claude.com/docs/en/hooks.md:

- "To block the action instead, set `"onFailure": "block"` on a `command`, `http`, or `mcp_tool` hook. Requires Claude Code v2.1.295 or later." A failure is "Can't start", "Exit code other than 0 or 2", "Timeout" or "Invalid output".
- Without it, "On `PreToolUse`, a timed-out `command`, `http`, or `mcp_tool` hook doesn't block the tool call".
- "**Exec form** runs when `args` is present. Claude Code resolves `command` as an executable on `PATH` and spawns it directly with `args` as the argument vector. There is no shell, so each `args` element is one argument exactly as written". "Absolute paths with spaces, such as `C:\Program Files\nodejs\node.exe`, are a single valid executable".
- "**Blocking error**: your hook exits 2."
- A hook with no matcher "activates on every occurrence of the event".
- "Claude Code holds back hooks from every settings file ... until you accept the workspace trust dialog".

From https://code.claude.com/docs/en/settings.md: "Settings precedence, highest first: managed settings, command line, project local, shared project, user."

Tried by the Orchestrator of the plugin's own build in three real sessions with Claude Code 2.1.358:

- The hook from a `--settings` file runs under `--setting-sources project`.
- A hook that cannot start blocks every call, `Read` included.
- The exec form works with these Windows paths.
- `approve` stays under the "ask" rule with the hook in place.
- With `GIT_ALLOW_PROTOCOL=none`, `git ls-remote` failed with "transport 'file' not allowed".
- A report that mentions a push was written.

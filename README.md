# factory

A private Claude Code plugin that takes a Feature from an idea to reviewed code in the terminal. What it is to become is in `.scratch/factory-cli/spec.md`; this file describes what is built.

It needs Windows, Node 22.18 or later, git and Herdr. It has no runtime dependencies and no build.

To try it in one session: `claude --plugin-dir <this folder>`.

## Skills

| Skill | Does |
|---|---|
| `/factory:init <name> <repo>...` | Makes the Feature folder, has you confirm each repo's commands, runs them on the main branch and opens the Feature's tab |

## The script

`node <plugin>/src/factory.ts <command>`. Apart from `init`, a command finds the Feature folder from anywhere inside it.

| Command | Does |
|---|---|
| `init <name> <repo>... [--in <folder>]` | Makes `<folder>/<name>/` (by default in the current folder) with a clone of each repo. A repo is the path of your checkout or a URL |
| `repo <name> (--change \| --read-only) (--git-network \| --no-git-network) [--install=..] [--typecheck=..] [--test=..]` | Records what you confirmed for one repo. It replaces all of it: a command left out is none |
| `prove` | Fetches each repo, fast-forwards its main branch, runs the recorded commands on it and records the result. Exits non-zero while the Build cannot start |
| `open` | Opens a Herdr tab named after the Feature, in the space of the terminal it is run from, in the Feature folder, running `claude --plugin-dir <plugin>`. The window goes over to it. Without a reachable Herdr it refuses and says how to start `claude` by hand |
| `status` | Shows the repos, what stops the Build from the setup, and for each document whether it is missing, not approved, approved, or lapsed and why |
| `show <spec\|design\|breakdown>` | Prints the files of the document, what changed since its last approval, everything that would make an approval refused, and a fingerprint of the content |
| `approve <spec\|design\|breakdown> <fingerprint>` | Your approval of what `show` printed. It commits exactly the files of that document and records the commit |

`repo` and `prove` can be run again at any time before the Build.

## Rules

- **Your checkouts are left alone.** Each repo is cloned from its remote (`origin`, or the only one). Uncommitted edits and `.env` files are not copied.
- **A name of a Feature** is up to 50 letters, digits, `-` and `_`, starting with a letter or digit.
- **`init` refuses** a repo without a remote or whose remote has no default branch with a commit, two repos with the same folder name, a folder that exists already, and a Feature folder inside a checkout you named. If any repo fails, all that was made is removed and each failing repo is named.
- **The Build cannot start** while a repo is not confirmed, a repo that may change has no test command, or a command has not passed on the main branch. Recording other commands for a repo drops its result.
- **The integration branch** `factory/<name>/integration` is made in the clone of a repo that may change, from the remote's default branch, without being checked out.
- **`prove` proves the remote's main branch.** It first fetches it, fast-forwards the clone's main branch and moves the integration branch with it, so a main branch that was fixed on the remote needs no new `init`. It refuses a repo, leaves both branches as they were and drops its earlier result when the fetch fails, when the clone cannot be fast-forwarded, or when either branch has commits of its own. The other repos are still proven.
- **One `prove` at a time.** Commands recorded while it runs are not marked as proven.
- A refusal goes to stderr, says why and what to do instead, and exits non-zero.

## Your decisions

`approve` and `repo` are your decisions. `init` writes "ask" rules for them into `.claude/settings.json` of the Feature folder, for Bash and PowerShell, so that Claude Code asks you in every permission mode, also when the command is part of a longer line. The rules hold in sessions started in the Feature folder, such as the tab `open` makes, and in no other.

## Approvals

| Document | Its files | Rests on |
|---|---|---|
| Spec | `docs/spec.md` | |
| design | `docs/design.md` and all under `docs/design/` | Spec |
| breakdown | `docs/issues/*.md` | Spec, design |

The glossary and the decisions are part of none.

- **`approve` refuses** what is no longer as `show` printed it, a document whose earlier ones are not approved as they are, and the problems below. It names all of them at once. Other changed or staged files of the folder stay as they are. A document that is committed already gets no new commit.
- **An approval holds** while the document is what was approved, and the approvals it rests on hold and are of the same content as when it was given. Otherwise it has lapsed. Putting a document back restores it and the later ones. A line ending that git changes is no change.
- **A design** needs the sections `## Contracts` and `## Breaking changes`. Either may say "None".

## Tickets and Contracts

A Ticket is a file `docs/issues/<NN>-<slug>.md`, in lowercase letters and digits separated by single hyphens.

```
# Say hello

**Repo:** web
**Blocked by:** 01, 02
**Provides:** Greeter, Story 1
**Uses:** Clock
```

- `Repo` is required, and names a repo that may change. The other lines can be left out or say "None".
- `Blocked by` names Tickets by number or file name, in that one line.
- A Contract is a `### Name` heading under `## Contracts` in the design. One that exists already has the line `Exists in: <repo>, <file>` under it, and that file holds the name.
- A story is written `Story 12`, and is a numbered item under `## User Stories` of the Spec. Case counts for no name.

The breakdown is refused for a line that cannot be read, a cycle, a name that is neither a Contract nor a story, a Contract name used twice, a Contract that two Tickets provide, one that is used and neither provided nor existing, and one used without depending, directly or through others, on the Ticket that provides it. These rules on providers are for Contracts: several Tickets may name one story.

## The Feature folder

```
<name>/
├── factory-state.json   the truth about the run
├── CLAUDE.md            where the pinned skills put the documents
├── .claude/             the settings, with the "ask" rules
├── docs/                the documents
├── <repo>/              a clone, on its main branch
└── worktrees/           the worktrees of the Tickets
```

The folder is a git repo of its own that ignores the clones, the worktrees and the state file. The code repos get no files of the workflow. Deleting the folder removes all of a Feature.

Only one command at a time reads and writes the state. It holds `factory-state.json.lock` for that moment only, never while a clone or a check runs, and a lock whose process is gone is taken over.

## Working on the plugin

```
npm install
npm run typecheck
npm test
```

Tests run the script as a process, with temporary folders and local bare repos as remotes (`test/support.ts`). They use neither the network nor your git config. Herdr's programs are faked: with `FACTORY_HERDR` set, the script runs `node <that file> <hc|herdr-app> <args...>` instead, and every test sets it.

# Detailed design

How the factory plugin works, why it is built this way, and what it cannot do yet. To use it, read the [user guide](user-guide.md).

- [The idea](#the-idea)
- [Terms](#terms)
- [Architecture](#architecture)
- [The flows](#the-flows)
- [How the work of AI agents is checked](#how-the-work-of-ai-agents-is-checked)
- [When the plan is wrong: Blockers and Amendments](#when-the-plan-is-wrong-blockers-and-amendments)
- [Pausing, crashes and stuck sessions](#pausing-crashes-and-stuck-sessions)
- [The guard and your decisions](#the-guard-and-your-decisions)
- [Technical decisions](#technical-decisions)
- [Current limitations](#current-limitations)
- [Maintaining the plugin](#maintaining-the-plugin)

## The idea

A chain of skills (interview, Spec, Tickets, implement, review) already gets a change built by agents. On its own it has four weak spots:

- Nobody reviews the Spec or the design before Tickets are written from them.
- When a design turns out wrong halfway, an orchestrating agent has to remember who is affected, and a message saying "stop" is only a request.
- An agent that says "done" is believed.
- When the orchestrating session ends, what it knew is gone.

The plugin divides the work in three:

- **Agents judge.** They interview, write, build, clean up and review.
- **A script does what must be exact.** It holds the state, runs the checks, merges, and works out who has to stop.
- **You decide.** You approve the Spec, the design, the Tickets, every change to them, and each final diff.

## Terms

| Term | Meaning |
|---|---|
| **Feature** | One change, over one or more repos, with a folder of its own |
| **Baseline** | The approved Spec, design and Tickets together |
| **Ticket** | One piece of the work, in one repo, for one agent |
| **Contract** | A named interface or data shape in the design that several Tickets share |
| **Orchestrator** | The Claude session in your own tab. It keeps the script going and brings decisions to you |
| **Implementer** | The agent that builds one Ticket |
| **Reviewer** | The agent that reviews one Ticket, or a repo's whole diff, and cannot change code |
| **Goldfish** | A fresh agent that reviews a document without having seen the conversation behind it |
| **Blocker** | A problem an agent may not settle alone |
| **Amendment** | A change to the Baseline that settles a Blocker |
| **Integration branch** | The branch in each clone where finished Tickets collect: `factory/<feature>/integration` |

## Architecture

![You talk to the Orchestrator, which runs the script. The script opens and interrupts the agents' tabs, checks and merges their work, keeps the state file and the approved documents, and pushes what you approved. The guard checks the tool calls of the Orchestrator and the agents.](diagrams/architecture.svg)

| Part | Job | Model |
|---|---|---|
| Orchestrator, in your tab | Runs the script's `next`, judges what the script cannot, brings decisions to you. Keeps no state of its own | your choice |
| Implementer, in a tab | Builds one Ticket in a worktree of its own | Sonnet, medium effort |
| Deslop, in a tab | Removes what reads as generated code from one Ticket | Sonnet, medium effort |
| Reviewer, in a tab | Reviews one Ticket, or a repo's whole diff | Opus, high effort |
| Goldfish and Impact check, subagents | Read a document or a diff. They have `Read`, `Glob` and `Grep` only | Opus, high effort |
| Script, `src/factory.ts` | Every exact step | none |
| Guard, a hook | Refuses tool calls that a role must not make | none |

### The script

One command-line program with subcommands. Each command does one thing and ends; there is no server. The main one is `next`. It does everything that is due and needs no judgement, several things at the same time, then says where each Ticket stands and who has to act. Running it again with nothing new changes nothing.

| Module in `src/` | Responsible for |
|---|---|
| `factory.ts` | The table of commands, and which role may run each |
| `commands.ts` | Setup, approvals, reports, starting the Build |
| `next.ts`, `lifecycle.ts` | What is due, which step follows which, attempts and rounds |
| `state.ts` | The state file and its lock |
| `tickets.ts` | Reading Tickets, Contracts and reports strictly |
| `blockers.ts`, `amendments.ts`, `impact.ts` | Who is affected, changing the Baseline, reading diffs for undeclared use |
| `workspace.ts`, `checks.ts` | Git, and running a repo's commands |
| `herdr.ts`, `sessions.ts` | Opening, messaging, interrupting and closing tabs, and what each session is started with |
| `attention.ts`, `news.ts`, `turns.ts` | Noticing sessions that are stuck, and telling the Orchestrator |
| `pause.ts`, `reopen.ts` | Pausing, and carrying on after a crash |
| `final.ts`, `landing.ts` | Final diffs, taking in the main branch, pushing |
| `guard.ts`, `shell.ts` | What a tool call would do, and whether the role may do it |

### The Feature folder

```
<name>/
├── factory-state.json   the truth about the run
├── CLAUDE.md            tells the skills where the documents go
├── .claude/             the settings: the guard, and the rules that make Claude Code ask you
├── docs/                spec.md, design.md, design/, issues/, GLOSSARY.md, adr/, research/, pr/
├── <repo>/              a clone, on its main branch
├── drafts/              Amendments being drafted
├── worktrees/           one for each Ticket and each final review
├── reports/             what the agents hand over, failures, diffs
└── sessions/            the settings of each agent's session
```

The folder is a small git repo that holds the documents only. Your code repos get no files of the workflow, and deleting the folder removes all of a Feature.

Two sources of truth live here. The committed documents say what was agreed. The state file says how far the run is: repos and their commands, approvals, Tickets, sessions, Blockers and a log. It is indented JSON, so you can read it. A command locks it only while it reads and writes, never while a check or a clone runs.

## The flows

| # | Flow | Skill you type | It calls | You approve |
|---|---|---|---|---|
| 1 | Setup | `init` | | each repo's role and commands |
| 2 | Interview | `grill-with-docs`, and `research` if a question needs reading up | `grilling`, `domain-modeling` | |
| 3 | Spec | `to-spec`, `goldfish` | `spec-comprehension`, `spec-zoom-out` | the Spec |
| 4 | Design | `design` | `codebase-design`, `archify`, `goldfish` with `design-risks`, `humanizer` | the design |
| 5 | Tickets | `to-tickets` | `goldfish` with `breakdown-readiness` | the breakdown |
| 6 | Build | `build` | `tdd`, `diagnosing-bugs`, `deslop`, `code-review` | answers to Blockers |
| 7 | Final diffs | | `code-review` | each repo's diff |
| 8 | Landing | | `pr`, `humanizer` | each branch name |

All are typed as `/factory:<skill>`. Flows 7 and 8 go on in the session that runs `build`.

### 1. Setup

`init` clones each repo from its remote, so your checkouts, uncommitted edits and `.env` files are left alone. Claude reads each clone and proposes its install, typecheck and test commands, and you confirm them. `prove` then runs them on the current main branch. The Build cannot start while a command fails there, or while a repo that may change has no test command. If any repo cannot be cloned, everything that was made is removed.

### 2. Interview

Claude asks questions, each with the answer it recommends. The words you agree on go to `docs/GLOSSARY.md` and lasting decisions to `docs/adr/`, so later agents use the same terms. These need no approval and never make one lapse.

### 3. Spec

`to-spec` writes the Spec from the conversation, with numbered user stories. Two Goldfish read it, one for what it leaves unsaid and one for whether it asks for more than is needed. Your session takes up each finding or says why not, and shows you all of them in one table.

### 4. Design

The design holds the modules, the test seams, diagrams, and two sections that the script checks for:

- `## Contracts`: each shared interface under a heading of its own. One that is in the code already has a line `Exists in: <repo>, <file>`, and the script checks that the file names it.
- `## Breaking changes`: what makes an existing user change something (a Breaking Change), or gives them a different result without their changing anything (a Default Change), with why and how to adapt.

A Goldfish looks for risks, wrong assumptions and breaking changes that are not listed. `humanizer` runs last and changes only how the prose reads.

### 5. Tickets

Each Ticket is a file `docs/issues/<NN>-<slug>.md` that changes one repo:

```markdown
# Say hello

**Repo:** web
**Blocked by:** 01, 02
**Provides:** Greeter, Story 1
**Uses:** Clock
```

The `Provides` and `Uses` lines are what lets the script work out later who a problem affects. So it is strict about them, and refuses a breakdown with a line it cannot read, a cycle, an unknown name, a Contract that two Tickets provide, or one that is used without depending on the Ticket that provides it. A Goldfish says whether each Ticket can be built without guessing, and whether together they build the whole Spec.

### 6. Build

![A Ticket goes from build to deslop, checks, review and merged. Failed checks go back to the Implementer up to three times and findings up to two times. What is still not settled then pauses the Ticket with a Blocker until you decide.](diagrams/ticket-life.svg)

A Ticket starts once every Ticket it depends on is merged. At most three are under way at once.

1. **Build.** `next` makes a worktree and opens a tab with an Implementer. Its first message points to the approved Spec, design and Ticket, so that it reads the originals. It works test-first and hands over a report that lists the choices it made alone. Work that is not committed is refused.
2. **Deslop.** A fresh agent removes what reads as generated code from the Ticket's diff, in commits of its own.
3. **Checks.** The script merges the integration branch into the Ticket's branch and runs install, typecheck and test. A failure goes to the Implementer with the end of the output.
4. **Review.** A Reviewer reads the diff against the repo's standards and against the Spec, and looks for Breaking and Default Changes that the design does not list. What must be fixed goes straight to the Implementer.
5. **Merge.** One at a time in each repo, and only if the integration branch is still the commit the checks ran on. Otherwise the checks run again.

### 7. Final diffs

When every Ticket is merged and no Blocker is open, a fresh Reviewer reads each repo's whole diff, above all for Tickets that are right alone and wrong together. What it wants fixed becomes one more Ticket, which goes through the same steps. Then you read the diff, and approve it or send it back with comments, which become a Ticket too.

### 8. Landing

Nothing is pushed until every changed repo is approved, as their changes belong together.

1. `catch-up` merges what is new on each main branch in a worktree apart and runs the checks. The integration branch moves only if they pass. A conflict or a failure becomes a Ticket.
2. If the content of a diff changed with that, the repo waits for your approval again.
3. `land-repo` pushes the approved commit to a new branch whose name you confirm. It never forces and never pushes to the main branch.
4. The Orchestrator writes the PR texts. You open and merge the PRs.

## How the work of AI agents is checked

No agent's claim moves work on by itself. Each of these catches something the others miss:

| What can go wrong | What checks it | What happens then |
|---|---|---|
| A document is unclear, or asks for too much | Goldfish, who never saw the conversation | You see each finding and what was done with it |
| A Ticket names something the design does not have | The script, before the breakdown can be approved | It is refused, with every problem named |
| "Done" is not true | The script runs the repo's own commands on the merged result | The failure goes back, three times at most |
| The code reads as generated | Deslop, a fresh agent | Its commits are dropped if the checks fail only with them |
| The code is wrong, or not what was asked | A Reviewer that did not write it and cannot edit it | The Implementer fixes or disputes each finding, for two rounds at most |
| An existing user would be broken by surprise | The Reviewer, against the design's list | A Blocker, or a note to you at the final review |
| A Ticket uses a Contract in question without saying so | The Impact check, before it merges | It is stopped, as if it had been found at once |
| Tickets are right alone and wrong together | The final Reviewer, on the whole diff | One more Ticket |
| The documents changed after you approved them | The script compares them with the approved commit | Nothing starts or merges until you approve again or put them back |
| An agent does what its role must not | The [guard](#the-guard-and-your-decisions) | The call is refused, with the reason |
| All of the above missed it | You, reading the final diff | You send it back |

Four rules hold these together:

- **The author never judges its own work.** The same Reviewer reads the fixes, so that it can hold them against what it found.
- **Agents report through commands.** A report goes in a file with fixed sections, and the script refuses one that lacks a section, leaves out a finding, or claims a fix without a commit. Nobody has to interpret prose.
- **Every loop has an end.** After three fix attempts, a Blocker goes to you. After two rounds of findings, the Orchestrator accepts the work with a reason that is logged and shown to you, or raises a Blocker. A deslop gets 20 minutes.
- **A finding can be disputed.** An Implementer that may only obey makes the code worse to please a review.

What no check covers is under [Current limitations](#current-limitations).

## When the plan is wrong: Blockers and Amendments

![An Implementer raises a Blocker. The script interrupts the affected agents and tells the Orchestrator, which brings you the evidence and options. You choose, see the exact change, and approve it. The script then tells each waiting agent the answer and what changed.](diagrams/blocker.svg)

An Implementer or a Reviewer raises a Blocker with the problem, the evidence, the Contracts or stories in question, two or three options and a recommendation. In that same command, the script sorts the other Tickets:

| State | Which Ticket | What happens to it |
|---|---|---|
| Paused | The one that raised the Blocker | Its session waits, with its work kept |
| Stopped | An affected one that had begun | Its tab is interrupted and its checks ended. All work is kept, uncommitted files included |
| Held | An affected one that had not begun | It does not start |
| Running | Any other | It goes on, but needs an Impact check before it merges |

A Ticket is affected if it provides or uses a name in question, or depends at any depth on one that does or on the one that raised it. The guard refuses every tool but reading in a paused or stopped session, so stopping does not depend on the agent's good will.

**An Impact check** reads the diff of a Ticket that is about to merge, for use of what is in question that the Ticket does not declare. "Unclear" counts as affected. A verdict holds as long as the content of the diff does.

You settle a Blocker in one of two ways:

- **An answer** leaves the Baseline as it is. It is for a choice the documents leave open.
- **An Amendment** changes the Spec, the design or the Tickets. The Orchestrator drafts it in a copy, and the script shows you the exact difference and stops the Tickets it would touch. Approving it approves the new Baseline as a whole. An Amendment cannot remove a Ticket or change a merged one: work that is merged and now wrong is repaired by a new Ticket.

Each waiting Implementer is then told the answer and what changed, and its Ticket goes on at the build step, so that its new work is cleaned, checked and reviewed again. If most of a Ticket's work is wrong under the new design, you can have it started over. The old work stays on a branch.

## Pausing, crashes and stuck sessions

**Pause.** `pause` interrupts every session at work and ends the checks. Nothing starts or merges until `resume`. A merge that has begun completes, and a check that was cut short takes no fix attempt.

**A new Orchestrator.** Whoever last ran `build` or `next` from a terminal is the Orchestrator. Everything it needs is in the state file, so a crash or a full context costs nothing.

**A session that ended** is opened again by `next`, as the same Claude session with its context. If it cannot be resumed, a new one is started once. If that ends too, it is left to you, so that nothing starts sessions without end.

**A script that was killed.** Before a merge or a push, the script records what it is about to do. The next command compares that with git, and takes it as done or does it again. No Ticket is merged twice.

**A session that is stuck** is named by `status`, `next` and `news`: at a prompt, failed, ended, or finished without handing over. No prompt is ever answered for you. `news` runs in the background and ends when something needs the Orchestrator, which wakes it. Herdr does not report that a turn ended, so a `Stop` hook in each tab does.

## The guard and your decisions

The guard is a hook that runs before every tool call, also those of subagents. `init` puts it in the Feature folder's settings for the Orchestrator, and each tab gets it at launch with its role and Ticket. Your other Claude sessions do not have it.

| Role | Refused |
|---|---|
| Every role | A push in any form, `gh`, and changing the state file |
| Orchestrator | Changing the clones, the worktrees, `sessions/` or `.claude/`, and running the agents' report commands |
| Implementer, deslop | Your decisions, starting or merging anything, and edits outside the Ticket's worktree and report folder |
| Reviewer | The same, and any edit outside its report folder |

It fails closed: a call it cannot read is refused, and a hook that crashes or times out blocks the call.

**Your decisions** are `approve`, `confirm-repo`, `answer`, `start-over` and `land-repo`. The Feature folder's settings have an "ask" rule for each, so Claude Code asks you to confirm in every permission mode, also when the command is part of a longer line.

**An approval belongs to content.** `show` prints a document with a fingerprint, and `approve` takes only that fingerprint, so you cannot approve something other than what you saw. It commits the document and records the commit. When a document changes, its approval lapses, and so do those that rest on it: the design rests on the Spec, and the breakdown on both. Putting the document back restores them.

**Sessions in tabs start clean.** They get this plugin and the repo's own instructions, and none of your global instructions, memory, connectors or other skills. Git's network access is off in them, unless you allowed it for the repo.

## Technical decisions

| Decision | Why | What it costs |
|---|---|---|
| The state is in a file that only the script writes | An agent's memory ends with its session, and two agents remember differently | Every step needs a command |
| One command, `next`, for all routine work | An agent cannot forget a step or do them in the wrong order | It is the largest module |
| Agents work in Herdr tabs, not as subagents | You can watch and steer each one, and they outlive the Orchestrator | It runs on Windows with Herdr only |
| Repos are cloned from their remote | Your checkouts are never touched | A repo needs a remote |
| Contracts are named and declared | The script can work out who is affected by a problem | Tickets take more care to write, and an undeclared use needs the Impact check |
| Deslop commits apart from the Implementer | A cleanup that breaks something can be dropped | One more session for each Ticket |
| Checks run on the merged result | The integration branch always works | The checks run again when it moved |
| Sessions start without your own setup | A change to your setup cannot change a Build | Your global preferences do not apply there |
| Skills are copied and pinned | An update of your own skills cannot change a Build | Updating them is a task of its own |
| TypeScript run by Node, no build and no dependencies | The guard starts on every tool call, so starting must be quick | Node 22.18 or later |
| The hooks are not part of the installed plugin | Your other sessions stay as they are | `init` and the script have to add them |
| Only the script pushes, to a new branch | No agent can publish anything, and the merge stays yours | You open the PR yourself |

What was settled before the Spec is in [decisions.md](decisions.md), the Spec in [`.scratch/factory-cli/spec.md`](../.scratch/factory-cli/spec.md), and what was tried on Herdr and Claude Code in [the research note](research/herdr-and-claude-code.md).

## Current limitations

**Not proven yet**

- The whole workflow has not been run from start to end with real agents. The tests play the agents, and only single assumptions were tried with real sessions. How often agents raise a needless Blocker, or miss a needed one, is not known.
- What a Feature costs in time and plan usage has not been measured.

**Not checked**

- Security. No agent looks for security faults, and there is no sandbox: agents and your repo's commands run on your computer.
- One repo against another repo's unpublished package. Each repo is tested alone.
- Tests that pass and prove little. The Reviewer may notice, but nothing measures it.
- Reviews are made by models and vary from run to run. Your reading of the final diff is the last check.

**The guard is a guardrail and no security boundary.** A script file, a command built from variables, a junction or an MCP tool gets past it.

**Not supported**

- Another system than Windows, or working without Herdr.
- Repos without a remote.
- Adding a repo to a Feature that is set up, or removing a Ticket once the Build has started.
- More than three Tickets at once. The number is fixed.
- Opening or merging PRs.
- Waiting for a plan limit to reset. You resume the Build yourself.
- Noticing changes made outside the Build, such as commits in your own checkouts.

**Rough edges**

- Claude Code asks once for each clone whether to trust the folder, and the Ticket waits until you answer in its tab.
- The Feature folder holds the plugin's path. If you move the plugin's folder, every tool call is refused until the path is right again.
- A process that a check left behind, through a script that had ended already, cannot be found and ended.

## Maintaining the plugin

### Tests

Tests run the script as a process against real git repos in temporary folders, with local bare repos as remotes. They look at what a user or an agent could see: output, refusals, files, branches and commits. Only Herdr is faked, by `test/herdr-stand-in.mjs`, and Claude is never started. `test/support.ts` and `test/builds.ts` make the repos and play the agents. `npx vitest run --shard=1/2` and `--shard=2/2`, run at the same time, make the suite quicker.

### The copied skills

| Path | Holds |
|---|---|
| `skills/<name>/` | The skill in use |
| `upstream/originals/<name>/` | The untouched original |
| `upstream/changes/<name>.patch` | What is changed here, only for a changed skill |
| `upstream/sources.json` | Source, commit, version, licence and change of each skill |
| `upstream/licenses/` | The licences |

The original with its patch is the skill in use, byte for byte, and `test/skills.test.ts` checks that. To change a copied skill, edit it in `skills/`, write its patch again with paths relative to the skill's folder, and say in `sources.json` what changed and why. A skill or agent may name only skills that the plugin has, as `factory:<name>`.

There are two exceptions. `archify` is 27 MB, so only the originals of the files its patch touches are kept, and a `digest` in `sources.json` stands for the rest. The four Goldfish reviews (`spec-comprehension`, `spec-zoom-out`, `design-risks`, `breakdown-readiness`) are too different from their originals for a patch, and are marked as adapted.

### Updating the copied skills

Finish a Build under way first, so that its agents do not change skills halfway.

```
npm run update-skills -- --check             what changed in the originals
npm run update-skills                        update, and commit if you say yes
npm run update-skills -- grilling to-spec    only these, with or without --check
```

It compares the recorded commit with the tip of the original's default branch, puts the patch back on top, runs the skill tests on a temporary copy, shows the difference and asks. Only a yes changes your files, in one commit. It does nothing while `skills/` or `upstream/` have uncommitted changes.

It reports a skill and leaves it as it was when the patch no longer applies, the original moved or was deleted, a licence changed, or the skill is adapted. It also leaves `archify` when a file that its patch does not touch was changed here.

### Updating a skill by hand

1. Put the new files in `upstream/originals/<name>/`.
2. Adapt `skills/<name>/`, and write its patch again unless the skill is adapted.
3. Set `commit` and `version` in `sources.json`. If the licence changed, replace the copy in `upstream/licenses/`.
4. Run `npm test` and commit.

For `archify`, put all new files in `skills/archify/` with the changes on top, and keep only the originals of the files the patch touches. Put the `digest` that the failing test names as received into `sources.json`, and commit with `git add -f skills/archify`, as it has `.gitignore` files of its own.

### The diagrams

The diagrams in `docs/diagrams/` are made with `archify`, each from the JSON beside it. To change one, edit the JSON, run `finalize`, and export the page with `skills/archify/bin/export-svg.mjs`.

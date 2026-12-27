# factory

A private Claude Code plugin that takes a Feature from an idea to reviewed code in the terminal. What it is to become is in `.scratch/factory-cli/spec.md`; this file describes what is built.

**New to it? Start with the [user guide](docs/user-guide.md).**

It needs Windows, Node 22.18 or later, git and Herdr. It has no runtime dependencies and no build.

To try it in one session: `claude --plugin-dir <this folder>`. To install it for good, this folder is a marketplace of its own (`.claude-plugin/marketplace.json`):

```
claude plugin marketplace add <this folder>
claude plugin install factory@factory-cli
```

Its skills and agents are then in every session, and no hook or rule with them. The sessions in tabs are started with `--setting-sources project` and `--plugin-dir`, so they have the plugin once.

## Skills

| Skill | Does |
|---|---|
| `/factory:init <name> <repo>...` | Makes the Feature folder, has you confirm each repo's commands, runs them on the main branch and opens the Feature's tab |
| `/factory:grill-with-docs` | Interviews you with recommended answers, and writes terms to `docs/GLOSSARY.md` and lasting decisions to `docs/adr/` |
| `/factory:to-spec` | Writes the Spec to `docs/spec.md` from the conversation |
| `/factory:design` | From the approved Spec, writes the design to `docs/design.md` with its diagrams, has it reviewed, runs it through `humanizer` and shows it to the script |
| `/factory:to-tickets` | From the approved design, writes the Tickets to `docs/issues/`, one repo each, has the script check them and has them reviewed |
| `/factory:goldfish [spec \| design \| breakdown]` | Has a document reviewed by agents that never saw the conversation, and shows you what was done with each finding |
| `/factory:build` | Makes your session the Orchestrator: it starts the Build, keeps it going, pauses it when you say so, tells you what waits for you and lands what you approved |

All but `init` are typed in the Feature folder. `grill-with-docs` runs on `/factory:grilling` and `/factory:domain-modeling`, and `/factory:research` reads up on a question and keeps its notes in `docs/research/`. A Reviewer uses `/factory:code-review`. `design` uses `/factory:codebase-design`, `/factory:archify` for the diagrams and `/factory:humanizer`. The PR texts are written with `/factory:pr` and `/factory:humanizer`.

## Design and Tickets

- **`design` starts only when the Spec is approved.** The design has its modules, the test seams agreed in the Spec (you are asked again only if it needs others), diagrams, `## Contracts` and `## Breaking changes`, which lists each Breaking Change and Default Change with why it is needed and how users adapt.
- **Diagrams** are in `docs/design/`, each as a page and the JSON it is made from. `archify` works in `.archify/` of the Feature folder, so that what it leaves behind is not part of what you approve.
- **`humanizer` runs after the review** and changes only how the prose reads: no decision, no Contract's name or definition, no `Exists in:` line and no heading that the script reads.
- **`to-tickets` starts only when the design is approved**, and asks you about the split before it writes.
- **Neither skill approves anything by itself.** It tells you to read the document, and runs `approve` only when you say so; Claude Code then asks you to confirm.

## The Goldfish

`goldfish` starts one fresh subagent for each review of a document, at the same time. Each can only read (Opus, high effort) and is given paths and nothing of the conversation.

| Document | Reviews | Given |
|---|---|---|
| Spec | comprehension, zoom-out | the Spec, the glossary, the clones |
| design | risks, wrong assumptions, and Breaking and Default Changes that are not listed | also the Spec |
| breakdown | whether each Ticket can be built without guessing, and whether the Tickets build the whole Spec | the Tickets, the Spec, the design, the glossary, the clones |

Your session then takes up each finding or says why not, and shows you all of them in one table. The review approves nothing, and asks before it changes a document that is approved already.

**The Spec is approved in the conversation**, as the design and the Tickets are. No other skill brings it up, so after the table of a Spec, `goldfish` runs `show spec`, tells you where to read it, and runs `approve spec` only when you say so; Claude Code then asks you to confirm. The `CLAUDE.md` of the Feature folder says that `/factory:goldfish spec` follows `/factory:to-spec`.

## The copied skills

| Folder | Holds |
|---|---|
| `skills/<name>/` | The skill in use |
| `upstream/originals/<name>/` | The untouched original: all its files, or for `archify` only those that the patch touches |
| `upstream/changes/<name>.patch` | What is changed here, only for a changed skill |
| `upstream/sources.json` | For each skill its repo, path, commit, version, licence and what was changed, or that it is the plugin's own |
| `upstream/licenses/` | The licences |

- **The original with its patch is the skill in use**, byte for byte. To change a pinned skill, edit it in `skills/`, then write the patch again as a diff from the original, with paths relative to the skill's folder, and say in `sources.json` what and why.
- **A large skill is not kept twice.** A source marked `"originals": "changed files"` (`archify`, 27 MB) keeps only the originals of the files its patch touches. All other files in `skills/` are as they came, and `digest` in `sources.json` names the whole original, so that the test and the update notice a file that was changed without the patch.
- **The Goldfish reviews are adapted**, too different from their originals for a patch. Their originals are kept and `sources.json` marks them.
- **No skill or agent names a skill, agent or command that the plugin does not have**, and one that calls another calls it as `factory:<name>`.

## Updating the copied skills

Finish a Build that is under way first, so that its agents do not change skills halfway. Then run this in the plugin's repo:

```
npm run update-skills -- --check             what changed in the originals
npm run update-skills                        update, and commit if you say yes
npm run update-skills -- grilling to-spec    only these, with or without --check
```

It fetches from GitHub only the commits it compares, without history, and compares all the skill's files, `also` included, between the recorded commit and the tip of the default branch, and shows the difference. It does not follow release tags, so the difference may hold work that is not released yet, also for `archify`. An update takes the new original, puts `upstream/changes/<name>.patch` on top and records the new commit and version. It runs `test/skills.test.ts` on the result in a temporary copy of the last commit, shows the resulting difference and asks `Commit this? [y/N]`. Only a yes changes your files, in one commit on the current branch.

These are reported and left as they were, while the other skills go on:

- the patch does not apply to the new original: you are shown the changes made here and what the original changed
- the original was moved or deleted, or holds something that is not a plain file
- the licence files that cover it changed, or none is found
- the skill is adapted (the Goldfish reviews)
- a file of `archify` that its patch does not touch was changed here, which an update would drop

To take such a change, do it by hand: put the new files in `upstream/originals/<name>/`, adapt `skills/<name>/` (and write its patch again, unless it is adapted), set `commit` and `version` in `sources.json`, run `npm test` and commit. For a licence, also replace the copy in `upstream/licenses/`. Until the new commit is recorded, the change is reported again.

By hand for `archify`: put all new files in `skills/archify/` with the changes on top, keep in `upstream/originals/archify/` only the new originals of the files the patch touches, and put the `digest` that the failing test names as received into `sources.json`. Commit with `git add -f skills/archify`, as it has `.gitignore` files of its own.

It does nothing while `skills/` or `upstream/` have uncommitted changes, when an original cannot be fetched, or before `npm install`. When the skill tests fail on the result it offers no commit: update the other skills by name, and that one by hand.

**The installed plugin** is read from this folder when it was installed from a marketplace that is this folder, or loaded with `--plugin-dir`. It has the update, also one by `git pull`, in the next session, or after `/reload-plugins`; `claude plugin update` has nothing to do. So the path of the script, which a Feature folder holds in its settings and sessions, stays the same through updating and removing the plugin. Add the marketplace by its folder only: from a git address Claude Code runs a copy in a folder named by its version, which an update or removal would take from under a Feature.

## The script

`node <plugin>/src/factory.ts <command>`. Apart from `init`, a command finds the Feature folder from anywhere inside it.

| Command | Does |
|---|---|
| `init <name> <repo>... [--in <folder>]` | Makes `<folder>/<name>/` (by default in the current folder) with a clone of each repo. A repo is the path of your checkout or a URL |
| `confirm-repo <name> (--change \| --read-only) (--git-network \| --no-git-network) [--install=..] [--typecheck=..] [--test=..]` | Records what you confirmed for one repo. It replaces all of it: a command left out is none |
| `prove` | Fetches each repo, fast-forwards its main branch, runs the recorded commands on it and records the result. Exits non-zero while the Build cannot start |
| `open` | Opens a Herdr tab named after the Feature, in the space of the terminal it is run from, in the Feature folder, running `claude --plugin-dir <plugin>`. The window goes over to it. Without a reachable Herdr it refuses and says how to start `claude` by hand |
| `status` | Shows the repos, what stops the Build from the setup, for each document whether it is missing, not approved, approved, or lapsed and why, and once the Build has started every Ticket |
| `show <spec\|design\|breakdown>` | Prints the files of the document, what changed since its last approval, everything that would make an approval refused, and a fingerprint of the content |
| `approve <spec\|design\|breakdown> <fingerprint>` | Your approval of what `show` printed. It commits exactly the files of that document and records the commit. See [Approvals](#approvals) |
| `build` | Starts the Build with the Tickets of the approved breakdown. On a Build that has started it starts nothing anew, and tries again each [session that was left to you](#carrying-on) |
| `next` | Does everything that is due, several things at the same time, ends, and prints where every Ticket stands and whom it waits for. Exits non-zero after an unexpected error |
| `pause` | The Orchestrator's: pauses the whole Build. See [Pause and resume](#pause-and-resume) |
| `resume` | The Orchestrator's: goes on with a paused Build |
| `news` | The Orchestrator's, run in the background: waits until something needs it, prints a line for each thing and ends. See [News](#news) |
| `report-done <file>` | The Implementer's, run in its worktree: hands over the report in its report folder |
| `deslop-done` | The deslop's, run in its worktree: hands over its commits |
| `turn-ended <role> <ticket> --in <folder>` | The `Stop` hook's of a session in a tab: tells the Orchestrator that its turn ended without handing over |
| `raise-blocker <file>` | The Implementer's at build and the Reviewer's at review, run in the worktree: raises the Blocker described in a file of its report folder |
| `report-review <file>` | The Reviewer's, run in the worktree: hands over its findings |
| `accept-review <ticket> "<reason>"` | The Orchestrator's: accepts the findings that are left after two Fix rounds |
| `escalate-review <ticket>` | The Orchestrator's: raises a Blocker over those findings |
| `impact <ticket> <check id> <blocker> <affected\|not-affected\|unclear> '<reason>'` | The Orchestrator's: records what the [Impact check](#impact-checks) answered |
| `blocker <number>` | Prints one Blocker in full |
| `answer <number> "<the answer>"` | Your answer to a Blocker |
| `draft-amendment <number>` | Copies the approved documents to `drafts/blocker-<number>/docs/`, to be changed there |
| `propose-amendment <number>` | Checks the draft, stops the Tickets it touches, and prints the difference and a fingerprint |
| `approve amendment <number> <fingerprint> "<the answer>"` | Your approval of what was proposed. It commits the changed documents and settles the Blocker |
| `reject-amendment <number>` | Drops the draft and leaves the Blocker open |
| `show final <repo>` | Writes the whole diff of a changed repo to a file and says how to read it. See [Final diffs](#final-diffs) |
| `approve final <repo> <fingerprint>` | Your approval of the diff that `show final` showed |
| `send-back <repo> '<comments>'` | The Orchestrator's, with your words: makes a fix Ticket of them |
| `start-over <ticket>` | Your decision to give up a Ticket's session and worktree and build it anew. Its work stays on a branch |
| `catch-up` | The Orchestrator's: takes the main branch of each changed repo in. See [Landing](#landing) |
| `land-repo <repo> <branch>` | Your decision: pushes the approved commit of the repo to a new branch of its remote |
| `save-pr <repo>` | The Orchestrator's: commits `docs/pr/<repo>.md`, the text for the PR, to the Feature's documents |
| `guard <role> [<ticket>] --in <folder>` | The hook's: reads a tool call on its input and refuses what the role must not do |

`confirm-repo` and `prove` can be run again at any time before the Build. Once it has started they are refused.

## Rules

- **Your checkouts are left alone.** Each repo is cloned from its remote (`origin`, or the only one). Uncommitted edits and `.env` files are not copied.
- **A name of a Feature** is up to 50 letters, digits, `-` and `_`, starting with a letter or digit.
- **`init` refuses** a repo without a remote or whose remote has no default branch with a commit, two repos with the same folder name, a folder that exists already, and a Feature folder inside a checkout you named. If any repo fails, all that was made is removed and each failing repo is named.
- **The Build cannot start** while a repo is not confirmed, a repo that may change has no test command, or a command has not passed on the main branch. Recording other commands for a repo drops its result.
- **The integration branch** `factory/<name>/integration` is made in the clone of a repo that may change, from the remote's default branch, without being checked out.
- **`prove` proves the remote's main branch.** It first fetches it, fast-forwards the clone's main branch and moves the integration branch with it, so a main branch that was fixed on the remote needs no new `init`. It refuses a repo, leaves both branches as they were and drops its earlier result when the fetch fails, when the clone cannot be fast-forwarded, or when either branch has commits of its own. The other repos are still proven.
- **One `prove` at a time.** Commands recorded while it runs are not marked as proven.
- A refusal goes to stderr, says why and what to do instead, and exits non-zero.

## The Build

`build` refuses without the three approvals, or while a repo's commands are not proven. It reads the Tickets from the approved commit.

A Ticket is `waiting` for its dependencies, `ready`, `running`, `paused`, `stopped`, `held` (see [Blockers](#blockers)) or `merged`. While running, paused or stopped it has a Step:

| Step | What happens |
|---|---|
| build | `next` makes the worktree `worktrees/<ticket>` on the branch `factory/<name>/<ticket>`, from the integration branch, and opens a tab with an Implementer in it. It builds and runs `report-done` |
| deslop | `next` opens a tab named `<ticket> deslop` in the same worktree, with a fresh agent that removes AI slop from the Ticket's diff. It commits and runs `deslop-done`. See [Deslop](#deslop) |
| checks | `next` merges the integration branch into the Ticket's branch, in its worktree, and runs install, typecheck and test there. What fails goes back to the Implementer, and the Ticket to build |
| review | `next` opens a tab named `<ticket> reviewer` in the same worktree, with a Reviewer who reads the Ticket's diff and runs `report-review`. See [Review](#review) |
| merge | While a Blocker that names something is open, the Ticket is first read by an [Impact check](#impact-checks). `next` puts a merge commit on the integration branch, without checking it out, if that branch is still the commit the checks ran on. Otherwise the checks run again. Then it closes the tabs. The worktree stays |

- **A breakdown that is approved again during the Build is what is built.** Tickets that have not begun may change, and new ones are added. `approve` refuses it, with nothing changed, when it changes or removes a Ticket that has begun or is merged, as nobody would tell its Implementer: put that file back, and make such a change through an [Amendment](#amendments) once a Blocker is open. No Ticket is removed.
- **A name of a Ticket that the Build does not have** is refused with the names it has.
- **A Ticket starts when every Ticket it depends on is merged**, also one of another repo. The Implementer is told that repo's clone and integration branch, and reads there with `git show <branch>:<file>` and `git grep <text> <branch>`, as the clone has its main branch checked out.
- **At most three Tickets are under way**, each from build to merge. The next starts as soon as a place is free. `status` says how many places are taken, and of a ready Ticket that it waits for one.
- **`next` does what is due at the same time**: while one Ticket's checks run, it fills a free place and merges another. It ends when nothing is due and nothing of its own runs. Each line it prints names its Ticket. After an unexpected error in one Ticket's action it goes on with the others, and exits non-zero.
- **Each repo takes one merge at a time**, also between two `next`. Tickets of different repos merge at the same time.
- **A conflict leaves both branches as they were.** `status` names the Ticket and the files.
- **A failure goes back to the Implementer**, into the session it has: a command that failed, a conflict, or a worktree with changes that are not committed. The Ticket goes back to build, and after the next `report-done` the checks run again. See [Fix attempts](#fix-attempts).
- **While a document is not approved as it is**, nothing starts or merges, and `next` says why.
- **`next` can be run at any time.** With nothing new it changes nothing, and two at once do not do the same thing twice: the second leaves what the first has in hand, says so, and does what is in nobody's hands. They also add worktrees to a clone one after the other. A command that was ended is done again, or recognised as done. A check holds no lock, and its result moves nothing on if the Ticket or its branch moved meanwhile.
- **`report-done` refuses** work that is not committed, a branch without a commit of its own, a file outside the report folder `reports/<ticket>/`, and a report without the section `## Choices made alone`, which may say "None". After a report the script sends the Orchestrator one line. The report counts also when that fails.
- **The Orchestrator** is the Herdr terminal that last ran `build` or `next`. Tabs open in its space. See [Carrying on](#carrying-on).
- **A tab is closed** after the merge, only if the script opened it and every terminal in it was started by the script.
- **`status` and `next` name a session** that the Ticket waits for and that is at a prompt, has failed, has ended, or finished its turn without handing over. See [Sessions that are stuck](#sessions-that-are-stuck).
- **A turn that ends is told to the Orchestrator.** Herdr does not tell it, so each session in a tab has a `Stop` hook. While the Ticket waits for that session, it sends one line with the Ticket and `Run "next"`, for an Implementer also that you may be needed in its tab. It never keeps the session from stopping, also when Herdr or the state cannot be reached. Interrupting a session runs no `Stop` hook.

## Pause and resume

A pause is of the whole Build and is no state of a Ticket: each keeps its state and Step. Neither command is one of your decisions under the "ask" rule. Only the Orchestrator may run them.

- **`pause`** interrupts every session that is at work, and ends the checks as those of a Stopped Ticket are ended. A merge that has begun completes. A session that is being started is interrupted once it is there. One that is at a prompt, also the question whether to trust a folder, is left alone, and a later `next` interrupts it once it works. A reading of a Reviewer ends with its interrupt and does not count.
- **While it is paused,** `next` starts, checks, sends and merges nothing. It only finishes the interrupts that are left, and a merge that has begun. `raise-blocker`, `answer`, `impact` and the reports of agents are taken, and nothing merges until `resume`. No Impact check is printed. A verdict of `impact` that stops a Ticket stops it at once.
- **`resume`** takes the pause away. The next `next` tells each session that was interrupted at work, once, to go on where it was, and asks a Reviewer whose reading ended to read again. A check that was cut short runs again and takes no fix attempt. Paused, stopped and held Tickets stay so. The 20 minutes of a deslop do not count the time of the pause.

## Sessions that are stuck

`status`, `next` and `news` judge how a session stands in the same way, and name it with its Ticket. Only a session that its Ticket waits for is judged. No prompt of a session is ever answered for you, and nothing is typed into a session that is at one.

| What Herdr says | What it means |
|---|---|
| At a prompt | It waits for you in its tab. The first time, Claude Code asks whether to trust the clone |
| No status for more than a minute after its start, with no turn yet | It waits for you in its tab. Claude Code asks so whether to trust the report folder, when it was never started in the Feature folder |
| Idle for more than a minute, with no turn yet | It never got its first message. `next` sends it again, once for each session. After that it is for you |
| Idle, after a turn | It was interrupted, and goes on when somebody writes in its tab. That alone drops no deslop: the 20 minutes do |
| Ended | `next` opens it again, see [Carrying on](#carrying-on). A deslop is dropped and done again |
| Failed, or finished its turn without handing over | You read in its tab what it needs. A deslop is dropped by `next` |

## News

`news` is how the Orchestrator hears of things without you asking. It runs in the background, and its end wakes the Orchestrator. It looks every 3 seconds and ends as soon as there is something new, with a line for each:

- that `next` has a session to open again, as it ended
- a session at a prompt, failed, ended and left to you, or that ended its turn without handing over; one that has been idle for more than a minute, not while the Build is paused; a deslop that has run for more than 20 minutes
- that `next` has something to do and no `next` runs, such as after a line that was lost
- that a Ticket waits for an [Impact check](#impact-checks) and no `next` runs, once for each check id, not while the Build is paused or a document is not approved. A check that `next` has printed counts as told
- that every Ticket is merged, or that the Build is paused
- a final Reviewer that needs somebody, a repo that [waits for you](#final-diffs), again when an approval has lapsed, and that every changed repo is approved

It goes on after the last merge, and has nothing left to wait for only when every changed repo is approved, or none changed.

Each is told once. The state keeps what was told, and it is told again only after it was over and came back. A second `news` takes over from the first, which ends without a word. It takes the lock of the state only to write, and it types into no session. A look starts no git process unless a branch of a final diff has moved since the last one.

## Deslop

- **Deslop is a session of its own**, new each time, with `agents/deslop.md` and the pinned `deslop` skill (Sonnet, medium). Its first message names the Ticket's diff (see [The diff of a Ticket](#the-diff-of-a-ticket)), the repo's commands and `deslop-done`. Its commits are its own: the script records the commit before it and the one after.
- **`deslop-done` is refused** while something is not committed, when commits of the work are missing from the branch, and when no deslop is expected.
- **Its tab is closed as soon as it is over**, by the rules that hold for the Implementer's.
- **One whose session ended** was cut short: it is discarded as below and done again, once until a `deslop-done`. When that one ends too, the Ticket goes on without it.
- **It fails** when its session ended for the second time, failed or finished its turn without `deslop-done`, or when `next` finds that it has run for more than 20 minutes. Its tab is closed first, and only then is the worktree put back to the commit before it, untracked files that are not ignored included. The Ticket goes on without it. While the tab cannot be closed, the Ticket waits. A session at a prompt is not a failure, however long it takes: `status` names it.
- **Its commits are dropped** when the checks fail, or the integration branch conflicts, with them on top. The script goes back to the commit before deslop, merges the integration branch again and checks once more. If that passes, the commits stay dropped, no fix attempt is taken and deslop is not done again. If that fails too, the Implementer is sent this second failure, of its own work, and deslop runs again after its next report.
- **Once the Implementer has committed on top of deslop's commits** they cannot be dropped, and a failure is the Implementer's. A fix of such a failure goes straight to the checks.
- **A worktree with changes that are not committed** gets no deslop until the Implementer has dealt with them, as dropping deslop would remove them.
- **`status` says what became of it**: kept, with its commits; changed nothing; or dropped, and why.
- **A Blocker that stops a Ticket at deslop** interrupts the deslop's tab as well as the Implementer's, closes it, puts the worktree back to before deslop and forgets it, so that it runs again after the next report. While the tab cannot be closed, the Implementer is not told to go on, also after your answer. `deslop-done` is refused.
- **A Ticket that goes on after a Blocker is deslopped again**, also when its deslop was done and the Ticket was stopped at checks or merge, as the Implementer changes its work after the answer. Commits that were kept stay in the branch.

## Review

- **The Reviewer** has `agents/reviewer.md` (Opus, high effort) and the pinned `code-review`, which runs two subagents: one for the repo's standards, one for the Spec. It can write in its report folder only. Its first message holds pointers: the [diff of the Ticket](#the-diff-of-a-ticket), the glossary and the decisions if there are any, the approved Spec, design and Ticket, the Implementer's report, the settled Blockers that concern the Ticket, the report folder and the command to report with. The tab stays until the Ticket is merged.
- **It also looks for Breaking Changes and Default Changes that the design does not list**, and raises a Blocker for one. After a Breaking Change someone who already uses a repo must change their code, settings or data to keep working; after a Default Change someone who changed nothing gets a different result. One that the design lists under `## Breaking changes` raises none, and what the design, the Spec or a settled Blocker decided is no finding.
- **`report-review <file>`** takes a file of the report folder with `## Must fix` and `## Notes`, each with a `### <title>` and its text for each finding, or "None". The first kind are numbered by reading: 1.1, 1.2, 2.1. From the second reading on, `## Earlier findings` has a line for each that was open: `1.1: settled, <why>` or `1.1: open, <why>`. It is refused when one is missing, when the worktree has changes, and when its head moved since the reading began, in which case the reading goes on from the new head.
- **What must be fixed goes to the Implementer** in the same command, as a file `reports/<ticket>/to-fix-<reading>.md` and what to do. It is sent as a failure is: never at a prompt, and when it cannot be sent, `next` does it. The Ticket goes back to build, and no fix attempt is taken.
- **The next report answers each** in `## Findings`: `1.1: fixed, <how>` or `1.1: disputed, <why>`. `report-done` refuses a report that leaves one out, and one that says "fixed" without a commit since the reading. When all are disputed, no commit is needed.
- **Notes only, or nothing,** and the Ticket goes on to merge. Notes are not sent; `status` shows them.
- **The same Reviewer reads again** whenever a report came after its review began, whatever it was for, and when deslop's commits were dropped. The checks run first. It does not when the script only merged the integration branch again and the checks passed. A worktree that is not as it was checked goes back to the checks before the Reviewer is asked.
- **Two Fix rounds.** A round is one sending of findings with the reading that follows. When findings are left after the second, nothing is sent, the Ticket keeps its place, and `next` and `status` show them with the Implementer's answers and the Reviewer's reasons. The Orchestrator then runs `accept-review <ticket> "<reason>"`, which is logged and shown and lets the Ticket merge, or `escalate-review <ticket>`, which raises a Blocker in the Ticket's name with the options "Fix as you say" and "Accept as it is". Its answer, or an Amendment that settles it, gives two new Fix rounds, goes to the Implementer, and the Reviewer is told it.
- **A Blocker** that pauses or stops a Ticket at review ends the reading, which does not count, and interrupts the Reviewer's tab of a stopped one. After the answer the Ticket goes on at build.
- **While a document is not approved as it is,** no Reviewer is asked.

## The diff of a Ticket

Deslop, the Reviewer and the Impact check are given `git diff <integration branch>...HEAD`. A fix Ticket that [takes the main branch in](#landing) would have all that others did on main in that. Once its branch holds the commit of main it was told to merge, they are given `git diff <that commit>...HEAD` instead: the Feature's work with the conflicts resolved. The message adds that what the Ticket itself did is in its merge commit (`git show --cc <commit>`) and the commits after it. Other fix Tickets are as any Ticket.

## Fix attempts

- **A Ticket has three**, over checks and conflicts together. The count is in the state, so a new Orchestrator goes on with it. Only a failure that was sent takes one: a check that was cut short, or that ran again because the integration branch moved, takes none unless it fails.
- **The failure after the third is not sent.** `next` raises a [Blocker](#blockers) in the name of the Ticket, with the failure as evidence. Your answer gives it three new attempts. A worktree that is not on the Ticket's branch is never sent, and raises a Blocker at once, whose answer gives none.
- **The message** says that it is from the factory's script, which attempt it is, the command and the last 20 lines of its output (or the files in conflict and the branch to merge, or the files that are not committed), and where the kept output is: `reports/<ticket>/failure-<n>.txt`, with the last 4000 characters.
- **A failure that cannot be sent is kept** and takes no attempt: Herdr refused, or the session has ended or is at a prompt. `next` says why, and a later `next` tries again. An ended session is opened again with the failure in its first message, which takes the attempt.
- A `next` that is ended while it sends, sends again. A `report-done` that arrives first counts as the answer to it.

## Blockers

An Implementer that finds a problem it may not settle writes a file with the sections `## Problem`, `## Evidence`, `## In question` (Contracts and stories such as `Story 12`, or `None`), `## Options` (two or three `###` headings, each with its text) and `## Recommendation` (the heading of one option, then why) and runs `raise-blocker`, and so does a Reviewer (see [Review](#review)). It is refused, with all that is wrong, for a missing section or an unknown name, and when the Ticket is not at work. Uncommitted work is fine.

- **Who is affected:** the Tickets that provide or use a name in question, and everything that depends on them or on the raiser, at any depth, also through merged Tickets.
- **In one write** the raiser is `paused`, every affected Ticket that had begun is `stopped`, and every one not started is `held`. Then the tabs of the stopped ones are interrupted and their checks ended. A check that was ended moves nothing on and takes no fix attempt. A merge that has begun completes. What Herdr refuses is told and recorded, and a later `next` does it. A tab that asks whether to trust the folder is not interrupted until you have answered.
- **Paused, stopped and held Tickets take no place.** The others carry on. Committed, uncommitted and untracked work stays as it is.
- **The guard** refuses every tool of a paused or stopped Ticket's session but `Read`, `Glob` and `Grep`, saying which Blocker it waits for. It reads the state file for that, tries again for two seconds if it cannot, and then refuses the call.
- **`status`** lists the open Blockers with their Ticket and who waits for them.
- **`answer`** settles a Blocker and leaves the Spec, design and Tickets as they are. A Ticket under several Blockers waits for all of them. One that had begun waits for a free place, and `next` then tells its Implementer, in the session it has, each problem and answer. It goes on at build, also if it had reported, and its earlier report and checks no longer count. A Ticket that was held, or stopped before it had a session, finds the problems and answers in its first message ("Before you started, this was settled: ..."). `report-done` is refused until the answers are sent. A session that has ended is opened again when its Ticket goes on, with the answers in its message.

## Impact checks

A Ticket may use a Contract in question without declaring it. So while a Blocker that names a Contract or story is open, a Ticket that is about to merge needs, for each such Blocker, the verdict "not affected" on its diff as it is now, also when it started after the Blocker. A Blocker that names nothing asks for none, and a merge that was claimed before the Blocker was raised completes.

- **`next` writes the question and the diff** to `reports/<ticket>/impact-<id>.md` and `.diff`, the whole diff however large, and prints the path, the id and the command to record the verdict. One check covers all the Blockers that need one.
- **The Orchestrator has it read** by the subagent `agents/impact.md` (Opus, high effort, `Read`, `Glob` and `Grep` only), whose whole message is the path. It records the answer for each Blocker with `impact`, which is its command and no decision of yours.
- **While it waits** the Ticket keeps its state, Step and place, the other Tickets of the repo go on merging, and `status` names it and the Blockers.
- **Not affected** lets it merge. The verdict belongs to the Blocker and to what the diff against the integration branch changes, without line numbers and object ids, so merging that branch in again asks for no new reading. A changed diff is read again.
- **Affected and unclear** put the Ticket among the Blocker's affected Tickets with the reason, as if it had been found when the Blocker was raised: it is Stopped with its work kept, its tab interrupted, what depends on it is Held, and after the answer it goes on at build, told the reason too. An Amendment or a rejected draft does not let go of it.
- **An id that is out of date** is refused: the diff changed, or the Ticket no longer waits to merge. Run `next` and have the new question read. A Blocker that is settled meanwhile needs no verdict, and the Tickets that only waited for one merge, by way of the checks if the integration branch moved.

## Amendments

A Blocker that a plain answer cannot settle changes the Baseline. `answer` is refused while a draft exists.

- **The draft** is a copy of the documents as approved, in `drafts/blocker-<number>/docs/`, which git ignores. Only the files under `docs/` that belong to the Spec, design or breakdown count. There is one for each open Blocker; `draft-amendment` again says where it is.
- **`propose-amendment` refuses**, naming everything at once: what `approve` and `build` refuse; a removed or renamed Ticket; a Ticket for a repo that is missing or read-only; a Ticket that has begun moved to another repo; a change to the file of a Ticket that is merged or being merged; no change at all. A Baseline amended or approved again since the draft was made is refused too, naming what differs, until that is in the draft.
- **Whom it stops:** besides those the Blocker affects, every Ticket that declares a Contract or story whose text changes, every Ticket whose own file changes, and all that depend on those. They wait for this Blocker. A new proposal or `reject-amendment` frees those it no longer touches, and `next` tells the ones that had begun to go on. Merged Tickets that declare something changed are named: whether a new Ticket has to repair them is for you to judge.
- **`approve amendment`** refuses a draft that is not what was proposed under that fingerprint, and a document in `docs/` that was changed otherwise. It commits the changed documents only, approves Spec, design and breakdown as of that commit, reads the Tickets again and settles the Blocker. If it was ended between the commit and the state, run it again: it makes no second commit.
- **Tickets keep** their state, session, attempts and work, and get the new dependencies, Contracts and criteria. New Tickets are added, held if another open Blocker affects them. Each that waited goes on at build, told the answer and which documents changed.
- **`start-over`** takes a paused or stopped Ticket, or one that had begun and waits to go on. All its work, uncommitted and untracked files included, is committed to `factory/<feature>/<ticket>-earlier-<n>`. Ignored files are not kept. The tabs of its Implementer, deslop and Reviewer are closed, what deslop did is forgotten, so that it is deslopped again after its next report, its review is forgotten, so that it gets a new Reviewer, and its worktree and branch removed, and are made anew from the integration branch when it goes on, with no attempts used. It keeps its state under open Blockers, and its first message holds their answers. It is refused, with nothing changed, when a tab cannot be closed.

## Carrying on

The Orchestrator, a tab or the script can end at any moment. Run `/factory:build` in a new session: it runs `build`, `status`, `next` and `news`.

- **The new Orchestrator** is whoever ran `build` or `next` last from a terminal. Every line of the script and of the `Stop` hooks goes to it from then on, and `news` tells it all that holds, also what the earlier one was told. Nothing is typed into the old one, and two at once are not guarded against beyond that.
- **Open tabs** go on as they are.
- **All of this holds for final Reviewers too**, who are waited for until their report is taken, and for the sessions of fix Tickets.
- **A session that ended** (`finished`, or unknown to Herdr) while its Ticket waits for it is opened again by `next`: the same Claude session with `--resume`, all the flags it was started with, in a tab of the same name. The old tab is closed if it holds only that terminal. Its message says that it had ended, that its files are as it left them, and all that is owed to it: findings, a failure, answers to Blockers. A fix attempt or Fix round that was sent before is not taken again. A Reviewer that ended in the middle of a reading reads that again, a final Reviewer from the start and at the integration branch's head of that moment.
- **When it cannot be resumed**, as it ends again before its first turn is over, a new session is started once, with the first message of its role and the note that another had begun. When that ends too, it is yours: `status` and `news` say so, and `next` leaves it alone. A report, a review or a raised Blocker starts the count anew.
- **`build` tries again** each session that was left to you, and the next `next` opens it. It starts the count anew for every session that has ended and is waited for, those of final Reviewers too. `status`, `next` and `news` say when one is left to you: it ended twice before its first turn was over, so read in its tab why. `next` alone does not open it, so that nothing starts sessions without end.
- **Not opened again** are sessions of Paused, Stopped and Held Tickets, which are when their Ticket goes on, nothing while the Build is paused or a document is not approved, and a session that failed, as at a usage limit, which stays with you.
- **A script that was killed** leaves a state that the next command goes on from. A merge that was recorded is recognised as made or made then, once. A session that was started and not recorded is found by its label. A check is run again and takes no fix attempt. A lock of a process that is gone is taken over.
- **A `catch-up` that was killed** is run again. It ends the checks that were left running, undoes a merge that was not finished, and merges and checks anew. An integration branch that had moved already is recognised as caught up.
- **A `land-repo` that was cut off** is run again with the same name, and a push that had arrived counts, see [Landing](#landing). `save-pr` can be run again at any time.
- **A damaged state file**, one that is not JSON or lacks what every state has, is refused by every command with its path and what is wrong, and is not written to. Put back an earlier copy, if you have one.

## Final diffs

- **One review of each repo's whole diff.** Once every Ticket of the breakdown is merged and no Blocker is open, `next` starts a Reviewer for each repo that changed, at most three at once, and none while a document is not approved as it is. It runs in the worktree `worktrees/final_<repo>`, detached at the integration branch's head, in a tab `<repo> final review`, with `agents/reviewer.md` and the pinned `code-review`. It reads from where the integration branch left the main branch, and looks above all for Tickets that are right alone and wrong together. The integration branch is never checked out.
- **It hands over once** with `report-review`, in the format of a first reading. It raises no Blocker, as there is no Ticket to pause: a Breaking Change or Default Change that the design does not list is a note beginning "For the user:", which `show final` shows before your approval. The PR text lists those you accepted, beside the design's. Its tab is closed by the next `next`. The review is not repeated.
- **What must be fixed becomes one fix Ticket** for the repo, named `fix_<n>_<repo>`, which no Ticket of a breakdown can be. It is in the state only, its text is `reports/<fix Ticket>/ticket.md`, it declares no Contracts and depends on nothing, and it goes through the life of any Ticket.
- **`show final <repo>`** writes the diff to `reports/final_<repo>/final.diff` and prints the file, the git command, the size, what each Implementer decided alone, the notes, the reviews that were accepted with a reason, and a fingerprint of the diff's content, without line numbers and object ids.
- **`approve final <repo> <fingerprint>`** is your decision, so Claude Code asks you. It is refused while a Ticket or fix Ticket of the repo is not merged, while its review is not done, and when the diff is no longer as shown. The approval holds while the content of the diff is what you saw.
- **`send-back <repo> '<comments>'`** makes a fix Ticket of your words and drops your approval of the repo. It is refused while a Ticket or fix Ticket of the repo is not merged.
- **`status` and `next`** say of each changed repo whether it is being reviewed, being fixed, waits for you or is approved. A repo that did not change is not asked about. When all are approved, the [landing](#landing) is next.
- **A final Reviewer's session** is judged, its lost first message sent again once, and it is opened again after it ended, as a Ticket's are. See [Carrying on](#carrying-on).
- **`pause`** interrupts a final Reviewer at work, which is asked to read again after `resume`. No final review starts meanwhile. A report from one that could not be interrupted is taken, and its fix Ticket waits. `show final`, `approve final` and `send-back` work while the Build is paused, and nothing follows until `resume`.

## Landing

Once every changed repo is approved: `catch-up`, then `land-repo` for each repo, then the PR texts. `next` and `status` say which is next. All three are refused while the Build is paused, a Ticket is not merged, a Blocker is open, a document is not approved as it is, or a changed repo is neither approved as it is nor pushed.

- **`catch-up`** fetches the main branch of each changed repo that is not pushed. Where it has commits that the integration branch lacks, it is merged in the worktree `worktrees/final_<repo>`, detached, and install, typecheck and test run there. Only when they pass does the integration branch move, from the commit it was at. Your checkouts and the integration branch are never checked out. When the content of the diff is the same afterwards, your approval stands. Otherwise the repo waits for you again, and `status` says why. One runs at a time, and `pause` ends its checks and leaves everything as it was.
- **A conflict or a failed check** makes a fix Ticket that names the commit of the main branch to merge, with the files in conflict or the end of the output. Its [diff](#the-diff-of-a-ticket) is read against that commit. The integration branch stays. Run `catch-up` again after the fix Ticket is merged.
- **`land-repo <repo> <branch>`** is your decision, so Claude Code asks you, and you confirm the name of the branch. It fetches first. It refuses when `catch-up` has not run for every changed repo or the main branch moved since, when the name is no branch name or is the main branch, and when the remote has a branch of that name, whatever its case. It pushes `<commit>:refs/heads/<branch>` and nothing else (no tags, no submodules), never forced, and your hooks run. Afterwards it asks the remote what the branch holds.
- **A push that fails or is cut off** can be run again. With the same name, a branch that holds exactly the approved commit counts as pushed, as the state says that a push to it had begun. Another name starts anew. What git says is shown without the user, password or query of a URL.
- **The PR text** is written by the Orchestrator to `docs/pr/<repo>.md` and saved with `save-pr <repo>`, once every changed repo is pushed. When several repos land, each text says which PR comes first and why.
- **At the end** `next` and `status` say for each repo its branch, its commit and where its PR text is. You open and merge the PRs, and can delete the Feature folder once they are merged. The script never opens or merges a PR and never pushes to the main branch.

## A check that is ended

The state names the process of the command that runs, and when it was started. **Interrupting `next`** with Ctrl+C or Ctrl+Break, or closing its window, ends that command with all it started. **A `next` that was killed** (Task Manager, `taskkill /F`, a `kill` from a program) cannot do that, as Windows lets no program catch it: the next `next` first ends what is left, then runs the checks again. A check that `pause` ends is run again after `resume`.

A process is out of reach when the one that started it had ended already, such as a server that a command starts through a script that exits. Finding processes uses PowerShell, and only when a check is ended.

## The sessions in tabs

An Implementer is a Claude session in a tab named after its Ticket, which takes no focus. `agents/implementer.md` gives its model, effort, tools and instructions. Its first message holds only pointers: the approved Spec, design and Ticket, the repo's commands, its report folder and the command to report with. It gets the plugin and the instructions of its repo, and nothing of your own setup, and so do deslop and the Reviewer:

| | |
|---|---|
| Command line | `--setting-sources project`, `--strict-mcp-config`, `--plugin-dir`, `--permission-mode auto`, `--tools`, `--session-id`, `--add-dir` for the report folder |
| Its settings, `sessions/<ticket>-<role>.json` | The guard, and the `Stop` hook. `GIT_ALLOW_PROTOCOL=none`, unless you allowed the repo git's network access. No memory, attribution, connectors, synced or bundled skills, or waiting at a usage limit. No instruction files of yours, of the folders above the worktree, or of the clones and `docs/`. Writes outside the worktree and the report folder are refused, `docs/` and the clones are read without asking, and `git push` is denied. No background tasks. `FACTORY_FOLDER`, `FACTORY_ROLE` and `FACTORY_TICKET` say which session it is |

What the command line and the settings cannot do, unlike the factory: the session's environment is that of Herdr, so `ANTHROPIC_*` and `CLAUDE*` variables set there reach it, and it signs in as you do.

## What the guard refuses

`init` puts a hook into `.claude/settings.json` of the Feature folder, for the Orchestrator, and each tab gets one in its own settings. It runs `guard` before every tool call, also those of subagents. No other session has it: the plugin brings no hooks. The role and the Ticket are in the hook's command line, so nothing missing turns an agent into the Orchestrator. It never allows a call: one it has nothing against goes on to Claude Code's own permissions. A refusal says what was refused, why, and what to do instead.

| Role | Refused |
|---|---|
| Every role | `turn-ended`, a push in any form (`git push`, `send-pack`, `subtree push`, an alias for it), any `gh`, naming `GIT_ALLOW_PROTOCOL` in a command, and changing the state file or its lock, by an edit or a shell command. Reading it is fine |
| Every role but the Orchestrator | The decisions (`approve`, `confirm-repo`, `answer`, `start-over`, `land-repo`) and every other command that is not listed for its role below, such as `prove`, `build` and `next`. Worktree tools and `RemoteTrigger`. While the Ticket is paused or stopped: every tool but `Read`, `Glob` and `Grep` |
| `orchestrator` | `report-done`, `deslop-done`, `report-review` and `raise-blocker`. Edits, writing commands and git commands that change something, in the clones, the worktrees, `sessions/` and `.claude/` of the Feature folder. `.claude/` holds its guard and your "ask" rules: it may read them, and you change them by hand |
| `implementer`, `deslop` | Script commands other than `status`, `show`, `blocker`, `raise-blocker` and their own report (`report-done`, `deslop-done`). Edits outside the worktree and the Ticket's report folder. Shell commands that write and name a place outside them, `git` or `cd` elsewhere, and naming the rest of the Feature folder in anything but a command that reads |
| `reviewer` | Script commands other than `status`, `show`, `blocker`, `report-review` and `raise-blocker`. Edits outside the report folder. Redirections and writing programs that go elsewhere, `--write` and `--fix`, code that writes, and git commands other than those that read |

Who may run a command of the script is said for each in the script's one table of commands, which the guard reads. A command that says nothing there is the Orchestrator's alone.

The Orchestrator's decisions stay under the "ask" rule: the guard says nothing about them there.

- **It fails closed.** A call or a role it cannot read is refused (exit code 2), and the hook is set to `onFailure: "block"`, so a hook that cannot start, crashes or takes more than 30 seconds blocks the call. That needs Claude Code 2.1.295 or later. The settings name Node and the plugin by their full paths: if either moves, every call is refused until the path is right again.
- **Text is not a command.** Quoted words, heredocs, here-strings, comments and git's messages may mention a push or hold a `>`. A file's content is never looked at.
- **It is a guardrail, not a boundary.** A script file, a command built from variables, code that starts a program, a junction, or a tool of an MCP server gets past it.
- **Not covered:** the tools that the sessions in tabs do not have, such as `Workflow`, `CronCreate`, `REPL`, `CodeHost` and MCP tools.

## Your decisions

`approve`, `confirm-repo`, `answer`, `start-over` and `land-repo` are your decisions. `init` writes "ask" rules for them into `.claude/settings.json` of the Feature folder, for Bash and PowerShell, so that Claude Code asks you in every permission mode, also when the command is part of a longer line or its name is quoted. The rules hold in sessions started in the Feature folder, such as the tab `open` makes, and in no other.

## Approvals

| Document | Its files | Rests on |
|---|---|---|
| Spec | `docs/spec.md` | |
| design | `docs/design.md` and all under `docs/design/` | Spec |
| breakdown | `docs/issues/*.md` | Spec, design |

The glossary (`docs/GLOSSARY.md`), the decisions (`docs/adr/`) and the research notes (`docs/research/`) are part of none. They have no approval and no fingerprint, and a change to them never makes an approval lapse. Each approval of the Spec, the design or the breakdown, each approval of an Amendment and `save-pr` commits them as they are, in a commit of their own before its own. The Implementer, the Reviewers and the Goldfish are told of the decisions when there are any.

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
- A story is written `Story 12`, and is a numbered item under `## User Stories` of the Spec. Case and space count for no name, nor do zeros before the number: `story 012` is `Story 12`.

The breakdown is refused for a line that cannot be read, a cycle, a name that is neither a Contract nor a story, a Contract name used twice, a Contract that two Tickets provide, one that is used and neither provided nor existing, and one used without depending, directly or through others, on the Ticket that provides it. These rules on providers are for Contracts: several Tickets may name one story.

## The Feature folder

```
<name>/
├── factory-state.json   the truth about the run
├── CLAUDE.md            where the pinned skills put the documents
├── .claude/             the settings, with the "ask" rules
├── docs/                the documents
├── <repo>/              a clone, on its main branch
├── drafts/              the Amendments that are being drafted
├── worktrees/           the worktrees of the Tickets and of the final reviews
├── reports/             the report folder of each Ticket and final review, with the text of each fix Ticket
└── sessions/            the settings and instructions of each agent's session
```

The folder is a git repo of its own that ignores the clones, the worktrees, the reports, the sessions, the drafts, what `archify` works in (`.archify/`) and the state file. The code repos get no files of the workflow. Deleting the folder removes all of a Feature.

The state file is indented JSON, to be read. Only one command at a time reads and writes the state. It holds `factory-state.json.lock` for that moment only, never while a clone or a check runs, and a lock whose process is gone is taken over. A lock of the same kind, `factory-state.json.<repo>.worktrees.lock`, is held while a worktree is added to a clone.

## Working on the plugin

```
npm install
npm run typecheck
npm test
```

Tests run the script as a process, with temporary folders and local bare repos as remotes (`test/support.ts`). They use neither the network nor your git config. The one exception is `test/skills.test.ts`, which reads the plugin's own skills and agents. Herdr's programs are faked: with `FACTORY_HERDR` set, the script runs `node <that file> <hc|herdr-app> <args...>` instead, and every test sets it. `test/herdr-stand-in.mjs` keeps the terminals and tabs that are opened, so a test says only what is special about them. `test/builds.ts` makes a Feature of one or more repos that is ready to build and plays its Implementers and Reviewers. `npx vitest run --shard=1/2` and `--shard=2/2`, run at the same time, make the suite quicker.

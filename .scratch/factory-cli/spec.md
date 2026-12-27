# Factory CLI: the software factory from the terminal

**Status:** ready-for-agent

Terms with a capital are defined in the glossary of the existing factory (`G:\Projects\software-factories\GLOSSARY.md`). Terms that are new here are under [Terms](#terms). The user's decisions before this spec are in `docs/decisions.md`.

## Problem Statement

I take a change from an idea to reviewed code with a chain of skills: `grill-with-docs`, `to-spec`, `to-tickets`, `implement`, and a review by hand. I like working in the terminal, where I can see and steer each agent. I do not want to go through a web page for it.

The chain on its own is weaker than the factory with a UI:

- Nothing reviews the Spec or the design before Tickets are written from them.
- One Ticket is built at a time, or an orchestrating agent runs several and has to remember who is affected when a design turns out wrong. A message saying "stop" is only a request.
- An agent that says "done" is believed unless somebody checks.
- When the orchestrating session ends, what it knew is gone.

I want the quality of the factory with the workflow of the terminal.

## Solution

A private Claude Code plugin with skills, hooks and one script.

I run init with a name and some repos and get a feature folder with a clone of each repo. In that folder I am interviewed, a Spec is written, and agents that never saw the conversation review it. I approve it. A technical design follows, with diagrams and named Contracts, and I approve that. The work is split into Tickets, and I approve the breakdown.

Then I start the Build. The Orchestrator, in my tab, has Tickets built in parallel. Each Implementer and Reviewer is a Claude session in a Herdr tab that I can watch and type into. Each Ticket is built, deslopped, checked, reviewed and merged. If an Implementer finds that the approved design does not work, the affected Tickets stop at once, the others carry on, and I decide.

At the end I read one diff for each repo. What I approve is pushed as a branch with the PR text written for me, and I open and merge the PR.

Agents make the judgements. The script holds the state and does what must be exact: who stops, what may merge, whether the checks passed, what I approved. The hooks refuse what an agent must not do.

## Terms

| Term | Meaning |
|---|---|
| **Orchestrator** | The Claude session in the user's own tab. It keeps the script going, makes the judgements the script cannot, and brings decisions to the user |
| **Reviewer** | The agent that reviews one Ticket, and its fixes, without being able to change code |
| **Script** | The one command-line program that holds the state of a Feature and does the exact work |
| **Step** | Where a Ticket is in its life: build, deslop, checks, review, merge. A Ticket that is Paused or Stopped keeps its Step |
| **Fix round** | The Implementer answers a Reviewer's findings and the same Reviewer reads the result |

Here, Feature folder means the folder that init makes. The Baseline is the approved Spec, design and Tickets.

Where this differs from the factory's glossary:

- There are no Cases. The design's "Breaking changes" section takes their place. It lists Breaking Changes and Default Changes, each with why it is needed and how users adapt.
- Deslop is done for each Ticket and not once more on a whole branch.
- Landing is only by a pushed branch, never by a local merge.

## User Stories

### Setup

1. As a user, I want to start a Feature with one command that takes a name and some repos, so that I do not copy anything by hand.
2. As a user, I want each repo cloned from its remote, so that my own checkouts, uncommitted edits and `.env` files are left alone.
3. As a user, I want to name a repo by the path of my checkout or by its URL, so that I can use whichever I have at hand.
4. As a user, I want init to refuse a repo that has no remote and say why, so that I do not find out at landing that nothing can be pushed.
5. As a user, I want init to remove what it made if any repo fails, and to name each repo that failed, so that I can run it again.
6. As a user, I want the install, typecheck and test commands of each repo proposed from its own files, so that I only have to confirm or correct them.
7. As a user, I want the confirmed commands run once on the main branch, so that no Build starts on a repo that is already broken.
8. As a user, I want to say which repos may change and which are only for reading, so that a Feature does not spread without my knowing.
9. As a user, I want the documents kept in a small git repo of their own, so that my code repos get no files of the workflow.
10. As a user, I want a tab opened in the new Feature folder when init is done, so that I can go straight on to the interview.

### Spec

11. As a user, I want to be interviewed with recommended answers, so that decisions are made before code is written.
12. As a user, I want terms and lasting decisions written down during the interview, so that later agents use the same words.
13. As a user, I want the Spec written from the conversation, so that I do not repeat myself.
14. As a user, I want Goldfish to review the Spec for what is unclear and for what is more than needed, so that gaps are found before I read it.
15. As a user, I want to see which findings were taken up and which were not, with the reason, so that nothing is dropped silently.
16. As a user, I want to approve the Spec, so that the design rests on something I agreed to.

### Design

17. As a user, I want a technical design with modules, test seams and diagrams, so that I can judge the approach before Tickets exist.
18. As a user, I want every interface that several Tickets share to be a named Contract, so that parallel work fits together.
19. As a user, I want breaking changes listed in a section of their own, so that I approve them knowingly.
20. As a user, I want a Goldfish to look for risks and undeclared breaking changes in the design, so that they are found while they are cheap.
21. As a user, I want the design to read like a person wrote it, so that I actually read it.
22. As a user, I want to approve the design, so that no Ticket is written from one I have not seen.

### Tickets

23. As a user, I want each Ticket to change one repo, so that it can be merged in one step.
24. As a user, I want each Ticket to name the Tickets it depends on and the Contracts it provides and uses, so that the script can order the work and find who is affected.
25. As a user, I want a Ticket the script cannot read refused with a message that says how to write it, so that no dependency is ignored.
26. As a user, I want a Contract that the design does not define refused, so that a misspelt name does not hide an Affected Ticket.
27. As a user, I want a Goldfish to say whether each Ticket can be built without guessing, so that Implementers do not have to make design choices.
28. As a user, I want to approve the breakdown, so that the Build starts from something I agreed to.
29. As a user, I want an approval to lapse when the document is changed afterwards, so that what is built is what I approved.

### Build

30. As a user, I want Tickets with nothing left to wait for built in parallel, at most three at once, so that the work is quick and my machine and plan can take it.
31. As a user, I want each Implementer in a Herdr tab named after its Ticket, so that I can watch it and type to it.
32. As a user, I want new tabs opened without taking the focus, so that I am not interrupted.
33. As an Implementer, I want a worktree and branch of my own, so that other Tickets cannot disturb my work.
34. As an Implementer, I want to be given pointers to the Spec, design and Ticket, so that I read the approved text and not a retelling.
35. As a user, I want a fresh agent to remove AI slop from each Ticket, so that the code does not read as generated.
36. As a user, I want the script to run the repo's commands itself, so that "done" is checked and not believed.
37. As a user, I want deslop's changes dropped if the checks fail only with them, so that a cleanup never breaks working code.
38. As an Implementer, I want the output of a failed check sent to me, so that I can fix it with the context I have.
39. As a user, I want a third failed fix attempt to become a Blocker, so that no agent goes in circles on my plan.
40. As a user, I want each Ticket reviewed for standards and against the Spec by an agent that did not write it, so that the author's blind spots are covered.
41. As a Reviewer, I want to send my findings straight to the Implementer, so that the Orchestrator does not retell them.
42. As an Implementer, I want to dispute a finding with a reason, so that I do not make the code worse to please a review.
43. As a user, I want at most two Fix rounds, after which the Orchestrator decides or asks me, so that two agents do not argue for ever.
44. As a user, I want Tickets merged one at a time, with the checks passing on the merged result, so that the integration branch always works.
45. As a user, I want to see at any time what every Ticket is doing and waiting for, so that I know where things stand.
46. As a user, I want an Implementer to list the choices it made alone, so that I can read them without being asked each time.
47. As a user, I want finished tabs closed once their Ticket is merged, so that my window stays readable.
48. As a user, I want to pause the whole Build and resume it, so that I can use my machine or plan for something else.
49. As a user, I want to be told when a session is stuck at a prompt, has failed or has ended, so that the Build does not stall silently.

### Blockers and Amendments

50. As an Implementer, I want to raise a Blocker with evidence, options and a recommendation, so that a design problem is settled by the user and not by my guess.
51. As a user, I want the Affected Tickets stopped the moment a Blocker is raised, so that no work is built on a design in question.
52. As a user, I want Stopped Tickets to keep their work, uncommitted files included, so that nothing is lost if the answer leaves them right.
53. As a user, I want Tickets that are not affected to carry on, so that one problem does not stall the Build.
54. As a user, I want a Ticket that uses the Contract without declaring it found before it merges, so that a missing declaration does not let bad work through.
55. As a user, I want the evidence, two or three options and a recommendation in my tab, so that I can decide without searching.
56. As a user, I want to settle a Blocker without changing the Baseline when a plain answer is enough, so that small questions stay small.
57. As a user, I want to see the exact change to the Spec, design or Tickets before I approve an Amendment, so that the Baseline never moves without me.
58. As a user, I want nothing resumed before I approve, so that no agent builds on a draft.
59. As an Implementer, I want to be told what changed when I resume, so that I can adapt what I have.
60. As a user, I want work that is already merged and now wrong to be put right by a new Ticket in the Amendment, so that history is not rewritten.
61. As a user, I want a Breaking Change or Default Change that the design does not list to come to me as a Blocker, so that nobody is broken by surprise. One that only the final review finds is a note that I see before I approve the diff, as no Ticket is left to pause.
62. As a user, I want a Ticket under several Blockers to wait for all of them, so that it does not resume too early.

### Interruptions

63. As a user, I want to close the Orchestrator and carry on in a new session, so that a crash or a full context costs nothing.
64. As a user, I want open tabs found again and ended sessions resumed with their context, so that no work is repeated.
65. As a user, I want a step that was cut short recognised as done or done again, so that no Ticket is merged twice.
66. As a user, I want the state in a file I can read, so that I can see what the script believes.

### Finish and landing

67. As a user, I want one review of each repo's whole diff after the last Ticket, so that Tickets that are right alone and wrong together are caught.
68. As a user, I want to read and approve the final diff of each repo, so that nothing leaves my machine unseen.
69. As a user, I want to send a repo back with comments, so that I can ask for changes without fixing them myself.
70. As a user, I want my approval to lapse if the diff changes, so that I approve what is pushed.
71. As a user, I want to be told if the main branch moved, with the checks run again on the result, so that I do not open a PR that is already broken.
72. As a user, I want the approved branch pushed and the PR text written to my conventions, so that I only have to open the PR.
73. As a user, I want nothing merged to main by the workflow, so that the last step stays mine.
74. As a user, I want everything of a Feature inside its folder, so that I can delete the folder once the PRs are merged.

### Guardrails

75. As a user, I want pushes by agents refused, so that only the script pushes, and only what I approved.
76. As a user, I want edits by a Stopped Ticket refused with the reason, so that stopping does not depend on the agent's good will.
77. As a user, I want edits outside a Ticket's worktree refused, so that my own checkouts and the other Tickets are safe.
78. As a user, I want a Reviewer unable to change code, so that a review stays a review.
79. As a user, I want only my own confirmation to count as an approval, so that no agent approves its own work.
80. As a user, I want none of these hooks and rules in my other Claude sessions, so that my normal work is unaffected.

### Upkeep

81. As a user, I want to update the pinned skills from their originals with one command that shows me what changed, so that I get improvements without being surprised by them.

## Implementation Decisions

### Shape

- The plugin is named `factory`. Claude Code puts a plugin's name before its skills, so the commands in the decisions are typed `/factory:init` and `/factory:build`. The pinned skills keep their names, such as `/factory:to-spec`.
- The script is one program with subcommands. Every command does one thing and ends. There is no server and no background process of its own.
- It runs on Windows with Node 22.18 or later, which runs TypeScript without a build. It has no runtime dependencies, because the hook starts it on every tool call.
- The plugin is installed once for the user, so its skills are listed in every session. Its hooks and rules are not part of what is installed: init and the script add them where they belong.
- One command, `next`, does everything that is due and needs no judgement: it starts ready Tickets, deslop, checks and reviews, sends the output of failed checks to the Implementer, merges, and closes tabs. It ends when nothing more is due, and prints what is under way and what waits for a judgement.
- The other commands are for what `next` cannot decide: the reports of agents, the judgements of the Orchestrator, the decisions of the user, setup, status, and pausing the Build. The script refuses one that does not fit the state and says why.
- The Orchestrator runs `next` in the background, because checks can take long, and again after every report, judgement and decision. Two that run at once do not do the same thing twice.
- What is left to the Orchestrator: findings that are disputed or left after two Fix rounds, Impact checks, drafting Amendments, whether a Ticket resumes or starts over, sessions that are stuck, and everything it brings to the user.
- The script opens, messages, interrupts and closes the tabs. Stopping a Ticket is thereby part of raising a Blocker, and not a second step an agent could forget.

### Modules

| Module | Responsible for |
|---|---|
| Commands | The script's command line: reading arguments, refusing, printing. Agents and hooks use nothing else |
| State | Reading and writing the state file, one command at a time |
| Tickets | Reading Ticket files strictly, and the design's Contracts. Carried over from the factory |
| Blockers | Who is affected, and what state a Ticket is in while Blockers are open. Carried over from the factory |
| Lifecycle | Which Step may follow which, how many attempts are left, what is due |
| Workspace | Clones, worktrees, branches, merges, diffs, and when a final diff counts as changed. Carried over from the factory, except for cloning |
| Checks | Running a repo's commands and stopping them with everything they started. Carried over from the factory |
| Herdr | The only code that calls `hc` and `herdr-app` |
| Guard | Whether a tool call may run. The rules for pushes and outside edits are carried over from the factory |

The factory's prompts for the Implementer, deslop, the design and the drafting of an Amendment are the starting point for the ones here.

### State

- The state file is in the Feature folder, outside its git history. It is the truth about the run. The committed documents are the truth about the Baseline.
- A write replaces the file as a whole. A command holds a lock only while it reads and writes, never while a check, a merge or an agent runs. A lock left by a process that is gone is taken over.
- A long command records that it started and its process, lets go of the lock, and reads the state again before it records its result. If its Ticket was stopped meanwhile, the result does not move the Ticket on.
- The file holds: the repos with their role and commands, the approvals, every Ticket with its state and Step, attempts and rounds, the tab and session of each agent, the Blockers and Amendments, and a log.
- A Ticket is in one of these states: waiting, ready, running, Paused, Stopped, Held, merged. While it is running, Paused or Stopped it also has a Step.
- The Build as a whole can be paused, which is not the state of a Ticket. It interrupts every tab, ends the checks, and starts and merges nothing until it is resumed. The Tickets keep their states. A merge that has begun completes.
- Before a merge or a push the script records what it is about to do. The next command compares that with git and either accepts it as done or does it again.

### Feature folder

- It has the factory's layout: `docs/` with the Spec, the design, the Tickets, and a glossary and decisions if the interview makes any. The clones are beside `docs/`. The clones, the worktrees and the state file are ignored by its git repo.
- Init writes the instructions that tell the pinned skills where the Spec and Tickets go.
- Branches are `factory/<feature>/integration` and `factory/<feature>/<ticket>`, as in the factory.
- Init makes the folder in the folder it is called from, unless told another. It uses the main branch that the remote names as its default.
- The init skill's agent reads each repo and proposes its commands. The factory's code for that looks for manifests at the root of a repo only, which the trial repo does not have. Install and typecheck can be empty.
- The Build cannot start while a command fails on the main branch, or while a repo that may change has no test command.

### Tickets and Contracts

- A Ticket file has the lines the factory reads: "Repo", "Blocked by", "Provides" and "Uses". The pinned `to-tickets` is changed to write them.
- A Contract is a heading in the design's section on Contracts. A name in "Provides" or "Uses" must be one of those or a numbered story of the Spec. Case does not count.
- Every Contract that a Ticket uses is provided by a Ticket, or the design says that it exists already. The breakdown is refused if two Tickets provide the same one, or if a Ticket uses one without depending, directly or through others, on the Ticket that provides it.

### Approvals

- There are five: Spec, design, breakdown, each Amendment, and each repo's final diff.
- An approval records the commit it was given for. Before the Build, a changed document needs its approval again, and so do the later ones that rest on it. During the Build, approving an Amendment approves the new Baseline as a whole. If a document changes in any other way, nothing starts or merges until it is approved again or put back. For a final diff, a change of the diff's content makes it lapse.
- The script's approval commands are under an "ask" permission rule in the Feature folder, so that Claude Code asks the user in every permission mode. So are the other decisions of the user: the answer that settles a Blocker, the roles and commands of the repos, and starting a Ticket over. The rule matches the command anywhere in a line, because one that starts with the program is passed by `bash -c "..."`. The guard refuses all of them in every other session of the workflow.
- Approving a document commits exactly what the user was shown.

### Life of a Ticket

1. **Build.** A tab opens in the Ticket's worktree with the Implementer. It builds test-first and reports done through the script, with the choices it made alone. A report with uncommitted work is refused.
2. **Deslop.** A fresh agent in a tab of its own, on the same worktree. It commits separately, so that its changes can be dropped.
3. **Checks.** The script merges the integration branch into the Ticket's branch and runs the repo's commands. If they fail, and pass without deslop's commits, those are dropped. Any other failure, and a conflict, goes to the Implementer. The third failed fix attempt raises a Blocker.
4. **Review.** A Reviewer in a tab of its own runs `code-review` on the Ticket's diff. It also looks for Breaking Changes and Default Changes that the design does not list, and raises a Blocker for one it finds. It hands its findings to the script, which in that same command points the Implementer to them, without the Orchestrator in between. Each finding is either one that must be fixed or a note. The Implementer fixes or disputes, the checks run again, and the same Reviewer reads the result. After two Fix rounds with findings left, the Orchestrator accepts the work with a reason that is logged, or raises a Blocker.
5. **Merge.** One at a time for each repo. If the integration branch moved since the checks, step 3 is done again first. While a Blocker that names something is open, the Ticket goes through an Impact check before it merges (see Blockers and Amendments).

Whatever the Implementer changes after the review began goes through the checks and to the same Reviewer again, also the fix of a conflict or a late failure. A deslop that was cut short is discarded and done again.

At most three Tickets are under way at once, which also limits the Reviewers. A Ticket takes a place from build to merge. A Paused or Stopped one gives its place free and waits for one when it resumes.

### Agents and tabs

| Agent | Where | Model |
|---|---|---|
| Orchestrator | The user's tab, in the Feature folder | The user's choice |
| Implementer, deslop | Herdr tab | Sonnet 5.6, medium |
| Reviewer | Herdr tab | Opus 5.6, high |
| Goldfish, Impact check | Read-only subagent of the Orchestrator | Opus 5.6, high |

- The plugin has its own Implementer agent, based on the factory's prompt for it: it reports, and raises Blockers, only through the script.
- The sessions in tabs are started without the user's own setup, as the factory does it (ADR-0001 there): no global or parent instructions, no memory, connectors, or skills other than the pinned ones, so that a change to the user's setup cannot change a Build. They do get the plugin and the instructions of the repo they work in.
- Git's network access is off in those sessions, unless the user says at init that a repo's commands need it. In the factory's trials this stopped pushes that the hook missed.
- The Orchestrator is the user's own session and does have their global instructions, which tell it to start implementers itself. The build skill says that here only the script does.
- The script chooses each session's id when it starts it, so that an ended session can be resumed with its context.
- Agents report through the script, never by prose that somebody has to interpret. They write the text of a report to a folder kept for that Ticket's reports and give the script its path. Text inside a shell command would be read by the guard as commands: a finding that mentions `git push` is refused by the factory's guard.
- The script sends the Orchestrator one line, so that it wakes up. That line can be lost while the Orchestrator waits at a prompt, so it runs `next` after every decision of the user.
- While agents work, the Orchestrator waits in the background for news from Herdr. The script's status names every session that is stuck at a prompt, has failed or has ended.
- The script starts sessions with `hc`, set to outlive the Orchestrator and labelled with the Herdr space, which gives each a tab there. `herdr-app` is used to find the space, and to name and close tabs.
- Claude Code asks once for each clone whether to trust it, in the first session in one of its worktrees. The script does not answer for the user. It reports the tab as waiting for them, and the session carries on with its first message after the answer.
- Every session carries a label of its Feature. An Orchestrator that replaced another is not told about the sessions the first one started, so it follows them by that label.
- The script closes only tabs it opened, and not one that holds a terminal it did not start.

### Blockers and Amendments

- To raise a Blocker, an Implementer or a Reviewer gives the problem, the evidence, the names in question, two or three options and a recommendation. The names must be known Contracts or stories. The list can be empty.
- In that same command the script pauses the Ticket, finds the Affected Tickets by the factory's rule, interrupts their tabs, ends their checks, and marks those not started as Held. A Ticket whose merge has begun completes it.
- Running Tickets that are not affected work on. While a Blocker that names something is open, a Ticket that is about to merge is first given to a read-only agent for the Impact check, which answers affected, not affected or unclear. Unclear counts as affected, and the Ticket is Stopped with its work kept. A diff that was already found not affected is not read again. A Blocker that names nothing causes no reading.
- A Blocker is settled by an answer, which leaves the Baseline as it is, or by an Amendment.
- An Amendment is drafted by the Orchestrator in a copy of the documents, so that a Ticket that carries on still reads the approved ones. The script shows the difference, and stops the Tickets that use a Contract the draft changes and that the Blocker did not name.
- Approving an Amendment commits it, reads the Tickets again, works out the new order, and resumes. Each resumed Implementer is told the answer and the changed documents. If the Baseline changed, its Ticket goes back to the build Step, so that what it changes is deslopped, checked and reviewed again. The Orchestrator can have a Ticket started over instead, which asks the user first, because it gives up work.
- An Amendment that makes merged work wrong has to add a Ticket that repairs it. An Amendment can change and add Tickets. It cannot remove one, add a repo, or let a read-only repo change.

### Finish and landing

- When all Tickets are merged, a fresh Reviewer reads each repo's whole diff. Findings that must be fixed become one fix Ticket for that repo, which goes through the same life. So do the user's comments when a repo is sent back. The review of the whole diff is not repeated after that, because the fix Ticket has a review of its own.
- Fix Tickets are in the state only. They say how to repair the work, not what was agreed.
- Before landing, the script fetches the main branch. If it moved, it is merged into the integration branch and the checks run. A conflict or a failure becomes a fix Ticket. If the diff's content is then the same, the approval stands.
- Nothing is pushed until every changed repo is approved, because their changes belong together.
- The script pushes the approved commit to a new branch whose name the user confirms. It never pushes to the main branch and never forces.
- The PR text is written with the pinned `pr` and `humanizer` skills and saved with the documents. If several repos land, it says which PR comes first.

### Hooks

- Init puts the hooks and the permission rules in the settings of the Feature folder, for the Orchestrator. The script gives each tab its own settings at launch, which name its role and Ticket, so that the hook does not have to guess who is calling. No other session has them.
- The hook refuses, for every role: `git push` and its variants, and changing the state file. For the Orchestrator also: changes in the clones, the worktrees, and `.claude/` of the Feature folder, which holds its own hook and the "ask" rules.
- For every role but the Orchestrator: the commands that stand for a decision of the user.
- For an Implementer and deslop: edits outside the worktree and the Ticket's report folder. While their Ticket is Paused or Stopped: every tool except reading.
- For a Reviewer: edits outside the Ticket's report folder, and commands that change files or branches.
- A refusal says what is refused, why, and what to do instead.
- A call the guard cannot read is refused. The hook is set to block when it fails or times out.
- A second hook runs when a session in a tab ends its turn. If its Ticket still waits for it, the script tells the Orchestrator, because Herdr reports prompts, errors and exits but not that. It never keeps a session from stopping.
- These are guardrails against mistakes. A script or an indirect command can get past them.

### Skills

| Skill | Origin |
|---|---|
| `init`, `design`, `build`, `goldfish` | New |
| `grill-with-docs`, `grilling`, `domain-modeling`, `research`, `to-spec`, `codebase-design`, `tdd`, `diagnosing-bugs`, `code-review`, `deslop`, `humanizer`, `pr` | Pinned as in the factory's skill pack |
| `to-tickets` | Pinned, changed to write the Ticket lines above |
| `archify` | Pinned from the user's own skills |
| The four reviews of a Spec or Baseline | From the factory's skill pack, changed to answer in text instead of through a factory tool. The risk review loses its check of coverage, which goes to the readiness review, and looks at the "Breaking changes" section instead of Cases |

- Where a pinned skill calls another, it calls the pinned one. No pinned skill names a skill, agent or command that the plugin does not have, so that the plugin works in a Claude Code with nothing else installed.
- The skills are copies and not a dependency on their authors' plugins, because some are changed here, and so that one install is enough.
- A file lists each skill's source, version, licence and changes. The changes are kept apart from the untouched original.
- Pinned skills are updated only by a command that the user runs. It shows what changed in the original, puts the changes made here back on top, stops where the two clash, runs the tests, and keeps the result only when the user approves. The four Goldfish reviews are too different from their originals for that, so for them it only says that the original changed.
- `goldfish` runs the reviews that fit the document: comprehension and zoom-out for the Spec, risks for the design, readiness, with coverage, for the breakdown. Each runs in a fresh subagent that is given the document and not the conversation.

## Testing Decisions

- **What a good test is.** It does what a user or an agent does and checks what they could see: what the command prints, whether it is refused, the state file, the branches, files and commits. It does not call the script's inner functions.
- **One seam: the script's command line.** Each test runs the script as a process in a temporary Feature folder with real git repos, real remotes that are local bare repos, and small real check commands.
- **Only Herdr is faked.** A stand-in for its two programs records what was opened, sent, interrupted and closed, and can be told to fail or to report a tab as gone.
- **Claude is not started.** The test plays the agents by running the commands they would run.
- **The guard is tested through the same seam.** A test gives the hook command a tool call as Claude Code would and reads its answer.
- **Cases to cover above all:**
  - who is Paused, Stopped, Held or free to go on, at any depth of dependency and with several Blockers
  - work kept by a Stopped Ticket, uncommitted and untracked files included
  - no merge before the Impact check, also for a Ticket that started after the Blocker, and none of a Stopped Ticket
  - nothing resumed before approval, and approvals that lapse
  - a Blocker raised while checks run
  - reports whose text looks like a command
  - `next` does all that is due, stops at what needs a judgement, and changes nothing when run again
  - two commands at once, and a command killed before, during and after a merge or a push
  - deslop's changes dropped, three fix attempts, two Fix rounds
  - what each role is refused
- **Prior art.** The factory's tests of blockers, answers, impact checks, "Blocked by" lines, merging, deslop and recovery have these cases, in the same style with temporary repos. They run through the factory's core, so the cases are rewritten for this seam. Its guard tests call the guard directly. Their cases are taken over and sent through the hook command.
- **Once by hand, with real agents.** Before the trial, one run on two sample repos in which a Contract is deliberately wrong: a Blocker is raised, a second Ticket is stopped, a third carries on, an Amendment is approved, and the Orchestrator is closed and replaced on the way. It runs with an empty Claude configuration that has only the sign-in and the plugin. It uses the user's Claude plan, so it is not part of the suite and is started only when the user says so.

## Out of Scope

- Security review. The user skipped it for now. What was found about it is under Further Notes.
- Testing a repo against another repo's unpublished package.
- Learning a team's conventions. `code-review` reads the standards a repo documents.
- Detecting changes made outside the Build, such as commits in the user's own checkouts.
- Working without Herdr, or on another system than Windows.
- Repos without a remote.
- Adding a repo to a Feature once it is set up. That takes a new Feature.
- Opening or merging PRs.
- Waiting by itself for a plan limit to reset. The user resumes the Build.
- Any change to the existing factory, and moving a Feature from one to the other.
- A web page.

## Further Notes

### To confirm early

The design rests on these, and the documentation does not settle them. Ticket 01 tried them on 2026-12-27; `docs/research/herdr-and-claude-code.md` has what was seen. All hold, except that 3 needs a rule that matches anywhere in the line, and that for 6 Claude Code does ask, once for each clone:

1. A tab opened with a label takes no focus, and a session set to outlive the Orchestrator still tells it when it is stuck, fails or ends. The manuals describe the label, the option and the news, but not all three together.
2. Settings in the Feature folder do not reach sessions in the clones and worktrees below it, or do no harm there.
3. An "ask" rule prompts the user for the approval commands in `auto` mode, also when the command is one part of a longer line.
4. `hc interrupt` stops an agent in the middle of a tool call. The guard is the second line of defence if it does not.
5. A session started without the user's settings still shows its status in Herdr. The status seems to come from Claude Code itself: the Herdr hook in the user's settings does nothing in Herdr Desktop.
6. A new worktree does not make Claude Code ask whether to trust the folder, or the script notices when it does and its first message was lost.

### Facts checked on 2026-12-26

- Claude Code 2.1.358 is installed. Blocking when a hook fails needs 2.1.295 or later.
- It takes an agent, a session id, settings, a plugin folder and a permission mode at launch.
- Hooks also run in subagents. Subagents can start their own, which `code-review` does.

### Trial

In `hr-games`, the host of the `apricot-blossom` lucky draw chooses which Ranks get a bigger confetti burst. That Feature has its own interview and Spec. After it, the user decides between this and the factory.

### If security review is taken up later

- Claude Code's own `/security-review` always compares with the remote's default branch, so it does not fit a single Ticket.
- Anthropic's open-source version of it (MIT) has one agent look for problems and a fresh one try to dismiss each. That can be adapted to any base.
- Published results vary a lot from run to run, which speaks for two independent passes on a final diff.

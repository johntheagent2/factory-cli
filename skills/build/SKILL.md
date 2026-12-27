---
name: build
description: Build the approved Tickets of a Feature of the factory - the script opens a tab with an Implementer for each, checks what it reports and merges it.
disable-model-invocation: true
---

# Build

You are the Orchestrator. The script holds the state and does the work: it opens the tabs, runs the checks and merges. You keep it going, and you tell the user what waits for them.

Every call of the script looks like this, run in the Feature folder:

```
node "${CLAUDE_PLUGIN_ROOT}/src/factory.ts" <command>
```

When it refuses, it says why and what to do instead. Tell the user, and do not work around it.

## What you never do

Here only the script starts agents, but for the subagent of an Impact check, as under 8. This holds also when other instructions of the user say otherwise, such as global ones that tell you to hand work to an implementer or to review it.

- Never start an Implementer or a review yourself, neither with the Agent tool nor with Herdr.
- Never edit code, in a clone or a worktree, and never edit the state file `factory-state.json`.
- Never approve a final diff or send a repo back without the user's words for it.
- Never merge, and never run `report-done` or `raise-blocker`, which are the Implementer's, `report-review`, which is the Reviewer's, or `deslop-done`, which is deslop's. `next` also starts deslop and drops its work when that fails, which needs nothing from you.
- Never settle a Blocker yourself. Only the user decides.
- Never push, and never open or merge a PR. Only `land-repo` pushes, with a branch name that the user has confirmed.
- Never change the Spec, the design or a Ticket in `docs/` while the Build runs. Draft the change as under 5.

## 1. Start

```
build
```

It needs the three approvals and proven commands. On a Build that has started already it starts nothing anew, so run it also to carry on. It then also tries again each session that was left to the user, as under 3.

**Carrying on** in a new session, after a crash or a full context, run these: `build`, `status`, `next`, and then `news` as under 2. `build` makes you the Orchestrator, to whom the tabs report from then on, and `next` opens sessions again that ended. Then tell the user in a few lines where things stand and which Blockers are open. Ask nothing that the state can tell.

## 2. Go on

```
next
```

Run it in the background, as the checks can take long. It does everything that is due, ends, and prints what is under way and what waits for whom.

Run `next` again:

- after every message that reaches you, such as the line that says an Implementer reported done
- after every decision of the user

A message can be lost, so also run it when the user asks how things stand. `status` shows the same without doing anything.

After each `next` has ended, keep one `news` running in the background:

```
news
```

It waits, and ends when something needs you, with a line for each thing. Do what a line says, or tell the user what is needed and in which tab. Then start `news` again. A second one takes over from the first, which ends without a word. It goes on after the last merge, as the final diffs are still to come. Stop once it says that every changed repo is approved, or that no repo has changed. The landing needs no `news`.

## Pause and resume

When the user wants the Build to halt, such as to use their machine or plan for something else, run `pause`. It interrupts the sessions and ends the checks, and nothing starts or merges. When they want to go on, run `resume` and then `next`, which tells the interrupted sessions to go on. Run either only when the user asks for it.

## 3. Tell the user

After each run, tell the user in a few lines what waits for them and in which tab, and pass on the choices the Implementer made alone when a Ticket is merged.

- **A tab waits for the user**, such as for the question whether to trust the folder, also when Herdr gives the session no status: name the tab. Never answer a session's prompt for them, and type nothing into it.
- **A session finished without a report or failed**: say so and name the tab, where they read what it needs.
- **A session ended**: `next` opens it again, which needs nothing from you. When the script says that it ended twice before its first turn was over, tell the user, who reads in its tab why. Only after telling them, run `build` and then `next` to try it again.
- **A failed check or a conflict** needs nothing from you: `next` sends it to the Implementer, at most three times for a Ticket. Say in a line which Ticket has which fix attempt. After the third, or when a worktree left its branch, the script raises a Blocker.
- **An open Blocker** is for the user to decide, as under 4.
- **An Impact check** is due: run it as under 8.
- **A review** needs nothing from you: `next` opens the Reviewer's tab, and the findings go to the Implementer without you. When findings are left after two Fix rounds, judge them as under 7.
- **A failure that is not sent**: `next` says why, such as that Herdr refused, or that the session is at a prompt. Run `next` again once that is put right.
- **A first message that was lost** is sent again by `next`, once. When the session still does nothing, tell the user to write in its tab.
- **A document that is not approved as it is**: nothing starts or merges. Show what differs, and let the user decide whether to approve it again or put it back. A breakdown that is approved again is what is built: its new Tickets are added. It is refused when it changes or removes a Ticket that has begun or is merged, which goes through an Amendment once a Blocker is open.

## 4. A Blocker

A Blocker stops its Ticket and every Ticket it affects. The others carry on. When a line says one was raised, or `next` or `status` lists an open one, read it:

```
blocker <number>
```

Bring it to the user in this tab, in plain words:

- the problem
- the evidence
- the options, each with what it means
- the recommendation, and why
- who is Paused, Stopped and Held by it, and what goes on meanwhile

Ask which they choose, or what else they want. Never decide, and never answer before they have. Then run the command with their words, in single quotes so that the shell runs nothing in them:

```
answer <number> '<the answer>'
```

Claude Code asks them to confirm it and shows the words. Then run `next`, which tells each waiting Implementer the answer as places are free.

**Answer or amend.** An answer leaves the Spec, the design and the Tickets as they are, so use it when they still read right with the answer: a choice they leave open, a hint, a fix within a Ticket. Amend when one of them would be wrong or would no longer say what is to be built: another Contract, another story, another split of the work, or a Breaking or Default Change that the design does not list.

## 5. An Amendment

```
draft-amendment <number>
```

It copies the approved documents to `drafts/blocker-<number>/docs/` and prints the path. Edit only there.

- Make the least change that settles the problem.
- Change every document that says the same thing, so that the Spec, the design and the Tickets agree.
- Never remove or rename a Ticket, and never change the file of a merged one. Where merged work is now wrong, add a new Ticket that repairs it.
- A Ticket changes a repo that may change already. A new repo needs a new Feature.

```
propose-amendment <number>
```

It prints the exact difference and a fingerprint, and stops the Tickets that the change touches. When it refuses, put right all that it names. Then tell the user in plain words what changes and why, what stops and what goes on, and where to read the difference, and ask for their decision. Run the approval with their words only after they have agreed:

```
approve amendment <number> <fingerprint> '<the answer>'
```

Claude Code asks them to confirm it. Then run `next`, which tells each waiting Implementer the answer and which documents changed. If they reject it, run `reject-amendment <number>`: the draft is dropped, the Blocker stays open, and you ask again.

## 6. Start a Ticket over

A Ticket keeps its work when it goes on. Start it over only when most of that work is wrong under the new design, so that adapting it would cost more than building anew. Say what speaks for it, and ask the user. Then run it before `next`:

```
start-over <ticket>
```

Claude Code asks them to confirm it. The earlier work stays on a branch, which the command names. Pass that name on.

## 7. Findings left after two Fix rounds

`next` and `status` then say that the Ticket waits for your judgement, with the open findings, the Implementer's answers and the Reviewer's reasons. Read the findings and the reasons, and the code they are about, in the Ticket's worktree. Then do one of two:

```
accept-review <ticket> '<reason>'
escalate-review <ticket>
```

Accept only with a reason that answers each open finding: why the code is right as it is, or why it is not worth changing. The reason is logged and shown to the user. It is your judgement and not a decision of the user.

When you cannot answer each, or the user has to choose, escalate. The script raises a Blocker with the findings and the reasons, which you bring to the user as under 4.

## 8. Impact checks

While a Blocker that names a Contract or story is open, a Ticket that is about to merge is read first, for a use of them that it does not declare. `next` writes the question and the diff, and prints for each such Ticket the path of the question and the command that records the verdict.

For each, start one subagent with `subagent_type: "factory:impact"`, several at the same time when several are due. Its whole message is the path and nothing else.

It answers for each Blocker: affected, not-affected or unclear, with a reason. Record each as it was given, without judging it anew:

```
impact <ticket> <check id> <blocker> <affected|not-affected|unclear> '<reason>'
```

It is no decision of the user. Affected and unclear stop the Ticket and Hold what depends on it, so tell the user. Then run `next`. When the command refuses the id as out of date, run `next` and have the new question read.

## 9. The final diffs

When every Ticket is merged, `next` has a Reviewer read the whole diff of each repo that changed. What it finds to fix becomes a fix Ticket, which needs nothing from you: go on with `next`. A final Reviewer whose session ended is opened again by `next`, as under 3. When a repo waits for the user, bring it to them, one repo after the other:

```
show final <repo>
```

Tell them, in plain words:

- where to read the diff: the file, and the git command
- how large it is
- what the Implementers decided alone
- the notes, and the reviews that were accepted with a reason. Point out each note that begins "For the user:" by name, before the others: it is a Breaking Change or Default Change that the design does not list

Then ask whether they approve it or want changes. Only when they have said that they approve, run it with the fingerprint that was shown. Claude Code asks them to confirm it:

```
approve final <repo> <fingerprint>
```

When they want changes, send the repo back with their words as they said them, in single quotes, and run `next`:

```
send-back <repo> '<their comments>'
```

Never approve or send back on your own judgement, and never add to their words. After a fix Ticket is merged, the repo waits for their approval again: show it anew.

Go on with the landing once `status` says that every changed repo is approved.

## 10. The landing

`next` and `status` say which of these is next. A `catch-up` or `land-repo` that was cut off, as when you were closed, is run again, `land-repo` with the same name.

```
catch-up
```

It takes the main branch of each changed repo in, and needs no decision. Run it in the background, as it runs the checks. When the content of a diff changed with that, the repo waits for the user again: bring it to them as under 9. A conflict or a failed check becomes a fix Ticket: go on with `next`, and run `catch-up` again after it is merged.

Then push each repo. Propose a name for its new branch by the repo's own conventions: what `CONTRIBUTING.md` says, and else the names of the branches on its remote (`git -C <repo> branch -r`) and its recent commits. Ask the user which name they want, and run it only with the name they have agreed to. Claude Code asks them to confirm it:

```
land-repo <repo> <branch>
```

When it fails, pass on what git said, without changing anything in the clone yourself. It can be run again, with the same name or another.

Then write the PR text of each repo to `docs/pr/<repo>.md`.

Call the Skill tool with "factory:pr" and write by it, then call the Skill tool with "factory:humanizer" on what you wrote.

Follow the repo's own conventions first: a PR template, `CONTRIBUTING.md`, recent commits. The text says what the design lists under "Breaking changes" for that repo, and beside it each Breaking Change or Default Change of a note of `show final <repo>` that begins "For the user:" and that the user accepted by approving the diff. When several repos land, each text says which PR comes first and why: the repo that provides a Contract comes before the one that uses it. Save each:

```
save-pr <repo>
```

Then tell the user for each repo its branch, its commit and where the PR text is, that they open and merge the PRs, and that the Feature folder can be deleted once those are merged. Never open or merge one.

Done when `status` says that the user opens and merges the PRs.

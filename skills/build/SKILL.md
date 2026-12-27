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

Here only the script starts agents. This holds also when other instructions of the user say otherwise, such as global ones that tell you to hand work to an implementer or to review it.

- Never start an Implementer or a review yourself, neither with the Agent tool nor with Herdr.
- Never edit code, in a clone or a worktree, and never edit the state file `factory-state.json`.
- Never merge, and never run `report-done`, which is the Implementer's, or `deslop-done`, which is deslop's. `next` also starts deslop and drops its work when that fails, which needs nothing from you.

## 1. Start

```
build
```

It needs the three approvals and proven commands. On a Build that has started already it changes nothing, so run it also to carry on.

## 2. Go on

```
next
```

Run it in the background, as the checks can take long. It does everything that is due, ends, and prints what is under way and what waits for whom.

Run `next` again:

- after every message that reaches you, such as the line that says an Implementer reported done
- after every decision of the user

A message can be lost, so also run it when the user asks how things stand. `status` shows the same without doing anything.

## 3. Tell the user

After each run, tell the user in a few lines what waits for them and in which tab, and pass on the choices the Implementer made alone when a Ticket is merged.

- **A tab waits for the user**, such as for the question whether to trust the folder: name the tab. Never answer a session's prompt for them.
- **A session finished without a report, failed or ended**: say so and name the tab, where they read what it needs.
- **A failed check or a conflict** needs nothing from you: `next` sends it to the Implementer, at most three times for a Ticket. Say in a line which Ticket has which fix attempt.
- **A Ticket that waits for a judgement** has used its three fix attempts, or its worktree is not on its branch. It stays where it is and keeps its place. Tell the user its name and tab, the command that failed and the end of its output, what the Implementer said in its tab, and what you think is wrong. No command moves such a Ticket on yet, so do not fix it yourself, and ask how they want to go on.
- **A failure that is not sent**: `next` says why, such as that Herdr refused, or that the session is at a prompt or has ended. Run `next` again once that is put right. An ended session cannot be opened again yet.
- **A document that is not approved as it is**: nothing starts or merges. Show what differs, and let the user decide whether to approve it again or put it back.

Done when the script says that every Ticket is merged.

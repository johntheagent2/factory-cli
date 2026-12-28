# User guide

factory is a Claude Code plugin. A **plugin** adds commands to Claude Code. This one takes a change from an idea to a pull request in your terminal. You are interviewed, you approve what is to be built, and several Claude sessions build it. Nothing leaves your computer until you approve it.

**The whole workflow has not yet been run from start to end with real agents.** Each step was tried alone. Make your first Feature a small one, and expect to find faults.

A **Feature** is one change. The examples here are a small one called `cents`, on two repos, `store` and `shop`. Their output is what the plugin's script printed, with `...` where it is shortened. The agents in that run were played by hand, so what Claude says to you is described here and not quoted.

For how it works inside, please refer to the [detailed design](detailed-design.md).

## The flow at a glance

![Each stage of a Feature ends with something you approve: the repos, the Spec, the design, the Tickets, the final diffs. A Blocker interrupts the Build until you settle it.](diagrams/feature-flow.svg)

| Step | You type | You decide | You then have |
|---|---|---|---|
| [1. Set up](#1-set-up-the-feature) | `/factory:init` | which repos may change, and their commands | a Feature folder with a clone of each repo |
| [2. Interview](#2-be-interviewed) | `/factory:grill-with-docs` | the answers | agreed terms and decisions |
| [3. Spec](#3-approve-the-spec) | `/factory:to-spec`, `/factory:goldfish spec` | whether this is what you want | an approved Spec |
| [4. Design](#4-approve-the-design) | `/factory:design` | whether this is how to build it | an approved design |
| [5. Tickets](#5-approve-the-tickets) | `/factory:to-tickets` | whether the split is right | an approved breakdown |
| [6. Build](#6-build) | `/factory:build` | [the Blockers](#8-answer-a-blocker) that come up | every Ticket built, checked, reviewed and merged |
| [9. Final diffs](#9-approve-the-final-diffs) | your answer | whether each diff is good | approved diffs |
| [10. Landing](#10-land-it-and-open-the-pull-requests) | your answer | the names of the branches | pushed branches and PR texts |

## Prerequisites

- Windows.
- Herdr, the terminal program in which each agent gets a tab of its own. Its commands `hc` and `herdr-app` must be on your `PATH`.
- Node.js 22.18 or later (`node --version`).
- git (`git --version`).
- Claude Code 2.1.295 or later, signed in (`claude --version`).
- One or more git repos, each with a remote and a test command that passes on its main branch.

**Only use repos you trust.** The agents and your repo's commands run on your computer without a sandbox. A Build also uses your Claude plan, with several sessions at once.

## Set it up

### 1. Install the plugin

Get a copy of this repo and keep it in a folder that stays where it is. Here it is `C:\work\factory-cli`. In PowerShell:

```powershell
claude plugin marketplace add C:\work\factory-cli
claude plugin install factory@factory-cli
```

A **marketplace** is a list of plugins that Claude Code can install from. This folder is one, with this one plugin in it. You see:

```
Adding marketplace…✔ Successfully added marketplace: factory-cli (declared in user settings)
Installing plugin "factory@factory-cli"...✔ Successfully installed plugin: factory@factory-cli (scope: user)
```

Add it by its folder, as above, and not by a git address. The plugin is then run from that folder. From a git address Claude Code would run a copy, and an update could break a Feature under way.

You need no other skills or plugins.

### 2. See that it works

```powershell
claude plugin list
```

```
  ❯ factory@factory-cli
    Version: 0.1.0
    Read from: C:\work\factory-cli
    Scope: user
    Status: ✔ enabled
...
```

Then start `claude` in any folder and type `/factory:`. The plugin's commands are offered. Outside a Feature folder you get the commands only. Its hooks and rules, which limit what agents may do, are not there.

### Update it

The installed plugin is read from its folder, so there is nothing to install again. Change the folder, with either of these, run in it:

```powershell
git pull
npm run update-skills
```

`git pull` brings a newer plugin. `npm run update-skills` brings newer versions of the skills the plugin has copied from others (run `npm install` once before the first time). Then start a new session, or type `/reload-plugins` in one that is open. Finish a Build under way first, so that its agents do not change halfway.

`claude plugin update factory@factory-cli` is not needed. It says that the plugin "is read from its folder" and that there is nothing to update.

To remove it:

```powershell
claude plugin marketplace remove factory-cli
```

This also uninstalls the plugin. Your folder stays. Do not move or delete the folder while a Feature is under way, because the Feature folder holds its path.

## Use it

You answer questions, read and approve documents, settle the problems that come up, and open the pull requests. Claude Code asks you to confirm each command that records one of your decisions: `approve`, `confirm-repo`, `answer`, `start-over` and `land-repo`. It shows the command and waits for your yes. This holds in sessions started in the Feature folder.

### 1. Set up the Feature

In a Herdr terminal, start `claude` in the folder where the Feature is to live, here `C:\work`, and type:

```
/factory:init cents C:\work\store C:\work\shop
```

Each repo is the path of your checkout or its URL. Claude runs the script, which makes the **Feature folder** `C:\work\cents` with a **clone**, a separate copy, of each repo from its remote. Your own checkouts are not touched.

```
Feature folder: C:\work\cents
  store: C:\work\cents\store
  shop: C:\work\cents\shop
...
```

Claude then reads each clone and proposes commands to install, typecheck and test it. For each repo you say:

- may the Feature change it, or only read it?
- are these the right commands?
- do they need git to reach the network?

It records your answers with `confirm-repo`, then `prove` runs the commands on the main branch:

```
store: running the commands on main
store: passed
shop: running the commands on main
shop: passed
Nothing stands in the way of the Build from the setup.
```

Last, `open` makes a Herdr tab named `cents` in the Feature folder, with Claude Code in it. Claude Code may ask whether you trust the folder. **Do everything from here on in that tab.**

```
Opened the tab "cents" in C:\work\cents. Go on there.
```

If no tab can be opened, it says how to start `claude` there by hand.

The session in this tab is the **Orchestrator**. It talks to you, and later keeps the work going.

### 2. Be interviewed

```
/factory:grill-with-docs I want prices kept in cents, as sums in euros are off by a cent.
```

Claude asks questions, each with the answer it recommends. Accept it or give your own. It writes the words you agree on to `docs\GLOSSARY.md`, and lasting decisions to `docs\adr\`. These and the notes in `docs\research\` need no approval. They are committed along with your next approval.

### 3. Approve the Spec

```
/factory:to-spec
```

Claude writes the **Spec**, what is to be built and why, to `docs\spec.md`. It first asks you where the work is to be tested.

```
/factory:goldfish spec
```

A **Goldfish** is a fresh agent that reads a document without having seen your talk, so it finds what the document leaves unsaid. You get a table of its findings, and what was done with each. The review approves nothing.

Then Claude asks for your approval. Read `docs\spec.md` and say that you approve it. Claude runs `approve spec` with the **fingerprint**, which stands for exactly the content you were asked about, and Claude Code asks you to confirm.

```
The Spec is approved, as of commit 23651812be.
```

An **approval** commits the document to the Feature folder's own git. If the document changes afterwards, the approval no longer counts.

### 4. Approve the design

```
/factory:design
```

Claude writes `docs\design.md`: the parts of the code, diagrams under `docs\design\`, and two sections to read with care.

- **Contracts** are the interfaces and data shapes that several pieces of the work share, such as `Item`.
- **Breaking changes** lists what would surprise someone who uses a repo. After a **Breaking Change** they must change something to keep working. After a **Default Change** they get a different result although they changed nothing.

A Goldfish looks for risks, and you see what was done with its findings. Read the design and open the diagrams. Then tell Claude that you approve it. It runs `approve design` with the fingerprint, and Claude Code asks you to confirm.

```
The design is approved, as of commit 10b1effae2.
```

### 5. Approve the Tickets

```
/factory:to-tickets
```

A **Ticket** is one piece of the work, in one repo, small enough for one agent. Claude shows you the split and asks whether to merge or divide anything. It writes them to `docs\issues\`, and a Goldfish checks that each can be built without guessing. The list of all Tickets is the **breakdown**. One looks like this:

```markdown
# 02: Label from cents

**Repo:** shop
**Blocked by:** 01
**Provides:** Story 2
**Uses:** Item

**What to build:** `label` takes the Contract Item.
```

`Blocked by` names Tickets that must be merged first. `Provides` and `Uses` name Contracts, or numbered stories of the Spec. Read the Tickets and tell Claude that you approve them. Confirm when asked.

```
The breakdown is approved, as of commit 7e063b039b.
```

### 6. Build

```
/factory:build
```

The **Build** is where agents work through the Tickets, at most three at once.

```
The Build has started, with 3 Ticket(s). Go on with "next".
...
01-items: opened a tab for its Implementer
03-readme: opened a tab for its Implementer
Places taken: 2 of 3
Tickets:
  01-items: running, step build
    tab: "01-items" (terminal t102)
    waits for: the Implementer's report
  02-label: waiting
    waits for: 01-items to be merged
  ...
```

The first time an agent starts in a repo, Claude Code asks in its tab whether you trust the folder. Go to the tab and answer.

Each Ticket then goes through these steps. You need do nothing.

1. An **Implementer** builds it, tests first, in a **worktree**, a working folder of its own.
2. **Deslop**: a fresh agent removes what reads as generated code.
3. The script runs your repo's commands itself. What fails goes back to the Implementer, at most three times.
4. A **Reviewer**, which cannot change code, reads the Ticket's changes. The Implementer fixes or disputes what it finds, for two rounds at most. After that the Orchestrator accepts the work with a reason, or asks you.
5. The script **merges** it into the Feature's **integration branch**, where finished work collects. Its tabs close.

The Orchestrator tells you what waits for you, and which choices an Implementer made alone.

If more work turns up, new Tickets can be added to the breakdown and approved again as above. Tickets that have not begun may change too. One that has begun or is merged may not: that needs a Blocker and an Amendment, as in step 8.

### 7. Watch, steer and pause

Each tab is named after its Ticket, such as `01-items` or `01-items reviewer`. You can read along and type to an agent. If you interrupt one, it goes on when you write in its tab.

To see where everything stands, ask the Orchestrator. It runs `status`.

To stop for a while, say "pause the Build". It runs `pause`, which interrupts the agents:

```
The Build is paused. Nothing starts, is checked, sent or merged until "resume".
```

Say "resume" to go on. The Orchestrator runs `resume` and then `next`:

```
The Build goes on. Run "next": it tells the sessions that were interrupted to go on.
...
01-items: its Implementer is told to go on
```

You can close the Orchestrator at any time, or lose it to a crash. To carry on, start `claude` in `C:\work\cents` in a Herdr terminal and type `/factory:build`. Nothing is lost, and open tabs go on. An agent whose session ended is opened again:

```
The Build started already, at 2026-12-27T13:27:01.206Z. Nothing changed. Go on with "next".
...
    session: has ended without a report, and "next" opens it again
...
01-items: opened a tab for its Implementer
```

If an agent's session ends twice before it gets anywhere, the Orchestrator tells you. Read in its tab why, put that right, and say to try again. It runs `build` and then `next`.

### 8. Answer a Blocker

A **Blocker** is a problem an agent may not settle alone, because what you approved would have to change, or because a Ticket keeps failing. Its Ticket is **paused**. Tickets it affects are **stopped** if they had begun, keeping their work, or **held** if not. The others go on.

The Orchestrator brings it to you: the problem, the evidence, two or three options and a recommendation.

```
Blocker 1, raised by 01-items: open

## Problem
The design gives no rule for a price that is not a whole number of cents.

## Evidence
`store` sells thread by the metre at 0.125 EUR, which is 12.5 cents. ...

## In question
Item, Story 1

## Options
### Round to the nearest cent
...
### Refuse such a price
...
## Recommendation
Round to the nearest cent: because the shop keeps working.

## Affected Tickets
02-label: held, as it declares a name in question
```

Say which option you choose, or what else you want. There are two ways to settle it.

**An answer** leaves your documents as they are. It is for a choice they leave open. The Orchestrator runs `answer` with your words, and you confirm:

```
Blocker 2 is answered. Run "next": it tells the Implementers who waited, as places are free.
...
02-label: told the answer, and goes on
```

**An Amendment** changes the Spec, design or Tickets, for when one of them would now be wrong. The Orchestrator drafts it in a copy and shows you the difference:

```
===== changed: docs/design.md
...
-`{ id: string, name: string, cents: number }`, `cents` a whole number. From `store`'s `itemOf`.
+`{ id: string, name: string, cents: number }`, `cents` a whole number, rounded to the nearest one. From `store`'s `itemOf`.
...
===== Tickets that wait for this Blocker
01-items: paused
02-label: held
===== Fingerprint: 13a780449f31
```

Nothing resumes before you approve. Approving commits the changed documents, approves Spec, design and breakdown anew, and tells each waiting Implementer your answer and what changed.

```
The Amendment for Blocker 1 is approved, as of commit 895e025fdb:
  docs/design.md
Run "next": it tells the Implementers who waited what changed, as places are free.
```

If you do not want it, say so. The draft is dropped and the Blocker stays open. When most of a Ticket's work is wrong under the new design, the Orchestrator may propose `start-over`, which builds it anew and keeps the old work on a branch.

While a Blocker is open, a Ticket that is about to merge is first read by another agent, in case it uses what is in question without saying so. This is an **Impact check**, and it needs nothing from you:

```
03-readme: found not affected by Blocker 1. Run "next".
```

### 9. Approve the final diffs

When every Ticket is merged, a Reviewer reads the whole change of each repo. What it wants fixed becomes one more Ticket. Then each repo waits for you:

```
Final diffs:
  store: waits for you: show final store
  shop: waits for you: show final shop
```

The Orchestrator shows you one repo at a time:

```
===== The final diff of store
File: C:\work\cents\reports\final_store\final.diff
Read it with git: git -C "C:\work\cents\store" diff 4a336c04a6db...7773bfb9eed4...
Size: 3 file(s), 5 line(s) added, 3 removed
===== What each Implementer decided alone
01-items:
  None
===== Notes
None
...
===== Fingerprint: 63672bb79f65
```

Read the diff. A note that begins "For the user:" is a Breaking or Default Change that your design does not list. If you approve the diff, the pull request text lists it. Then say that you approve it, and confirm when asked, or say what you want changed. Your comments become a Ticket, and the repo comes back to you afterwards.

```
The final diff of store is approved, as of commit 7773bfb9ee. Run "next".
```

### 10. Land it and open the pull requests

**Landing** is getting the approved work to your remote. It starts when every changed repo is approved. First `catch-up` brings in what is new on each main branch and runs your commands again:

```
store: main has not moved beyond what factory/cents/integration holds
shop: main moved to bdc5d7a458, and is merged in. Running the checks.
shop: the checks pass, and the diff is what the user approved. factory/cents/integration is at 2d1358b4f1.
```

If a diff is then no longer what you approved, the repo waits for your approval again. After a conflict or a failed check, a Ticket is made to fix it, and `catch-up` runs again once that is merged.

Then, for each repo, the Orchestrator proposes a branch name that fits the repo's habits. When you agree to one, it runs `land-repo`, and you confirm. This is the only time anything is pushed, and never to the main branch.

```
store: pushed 7773bfb9ee to the branch mk/prices-in-cents. Run "status" for what comes next.
```

It then writes the text of each pull request, and saves it with `save-pr`. When there are several, each text says which to merge first. At the end `status` shows:

```
Landing:
  store: pushed to the branch mk/prices-in-cents, commit 7773bfb9ee
  shop: pushed to the branch feat/prices-in-cents, commit 2d1358b4f1
  store: PR text: C:\work\cents\docs\pr\store.md
  shop: PR text: C:\work\cents\docs\pr\shop.md
The user opens and merges the PRs. The Feature folder C:\work\cents can be deleted once they are merged.
```

**You open the pull requests**, on the site that hosts your repos, from those branches and with those texts. You merge them.

### 11. Delete the Feature folder

Once the pull requests are merged, close the Feature's Herdr tabs and delete the folder. This removes the clones, the documents and the record of the Feature. Copy out any document you want to keep first.

```powershell
Remove-Item -Recurse -Force C:\work\cents
```

## When something goes wrong

A message that begins `Refused:` says why, and what to do instead.

**A tab is stuck.** An agent waits at a question of Claude Code. `status` names it, and the Orchestrator tells you:

```
03-readme: its session in the tab "03-readme" waits for you in its tab: Claude Code asks whether to trust the folder. Tell the user.
```

Go to the tab and answer. Nothing answers for you. If a session failed, as at a usage limit, read in its tab what it needs.

**Tests fail on the main branch.** `prove` stops the Feature before anything is built:

```
shop: "npm test" exited 1
...
The Build cannot start yet:
  shop: "npm test" failed on main. Correct it with "confirm-repo shop", then run "prove".
```

If the command is wrong, give Claude the right one. If the code is broken, fix it on the remote and run `prove` again.

**An approval has lapsed**, because a document changed after you approved it. Nothing starts or merges until you deal with it.

```
Spec: lapsed, as it was approved with other content (changed docs/spec.md)
design: lapsed, as the Spec is lapsed
breakdown: lapsed, as the Spec is lapsed; the design is lapsed
```

Put the file back as it was, or read it and approve it again, then the later ones. During a Build, a change to what you approved goes through an Amendment.

Ask Claude to show it and approve it. With no session, you can do it yourself in a terminal in the Feature folder. `show spec` prints the document and its fingerprint, and `approve spec` approves what was printed:

```powershell
cd C:\work\cents
node C:\work\factory-cli\src\factory.ts show spec
node C:\work\factory-cli\src\factory.ts approve spec 7b6d016d5125
```

```
===== docs/spec.md
# Prices in cents
...
===== Fingerprint: 7b6d016d5125
```

For the other two it is `show design` and `approve design`, or `show breakdown` and `approve breakdown`.

**The script refuses a Ticket.** It says what is wrong, and no breakdown is approved until it is right. Here `Item` was misspelt:

```
===== Approving it would be refused:
  Ticket 02-label names Itme, which is neither a Contract of docs/design.md nor a story of the Spec. Write the name of a "### " heading under "## Contracts", or "Story <number>".
```

Ask Claude to put it right.

**A Ticket still fails its checks after three fixes.** It becomes a Blocker, and you settle it as in step 8.

## Commands

You type the skills. Claude runs the script's commands for you, and Claude Code asks you to confirm those marked with a star.

| To | Command of the script |
|---|---|
| see where everything stands | `status` |
| read a document with its fingerprint, and approve it * | `show spec`, `approve spec`. The other two are `show design` and `show breakdown` |
| set what a repo's commands are *, and try them | `confirm-repo`, `prove` |
| start or carry on the Build, and do all that is due | `build`, `next` |
| halt the Build, and go on | `pause`, `resume` |
| read a Blocker, and settle it with an answer * | `blocker`, `answer` |
| settle it with a change to the documents * | `draft-amendment`, `propose-amendment`, `approve amendment` |
| drop that change | `reject-amendment` |
| build a Ticket anew * | `start-over` |
| read a repo's final diff, and approve it * | `show final`, `approve final` |
| ask for changes to it | `send-back` |
| take in the main branch, and push * | `catch-up`, `land-repo` |

To run one yourself, use a terminal in the Feature folder: `node C:\work\factory-cli\src\factory.ts status`. Without a command, it lists them all.

The skill `/factory:research` reads up on a question and keeps its notes in `docs\research\`.

## What it does not do

- **No security review.** Nothing here looks for security faults. Review for them yourself.
- **No security boundary.** The plugin's **hooks**, checks that run before an agent does something, refuse pushes and edits outside a Ticket's worktree. They guard against mistakes only. A script or an indirect command gets past them.
- **Windows only**, and only with Herdr.
- It does not open or merge pull requests, or push to a main branch.
- It does not test one repo against another repo's unpublished package.
- It cannot add a repo to a Feature that is set up. Make a new Feature.
- It does not wait for your plan's limit to reset. Resume the Build yourself.

The detailed design has the [full list](detailed-design.md#current-limitations).

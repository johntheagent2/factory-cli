# Decisions before the spec

Settled with the user on 2026-12-26. "The factory" is the existing web app in `G:\Projects\software-factories`; its `GLOSSARY.md` defines Contract, Blocker, Amendment, Affected Ticket, Goldfish and Deslop, which mean the same here.

## Goal

The factory's workflow from the terminal, without its UI: an agent orchestrates, and code guards the parts that must be exact. It sits beside the factory, which stays as it is. After one real trial the user decides between them.

## Form

- A private Claude Code plugin in this repo, holding skills, hooks and one script.
- It carries its own pinned copies of the skills it uses, so an update of the user's global skills cannot change a build.
- The blocker rule (`src/core/blockers.ts`) and the ticket reader (`src/core/tickets.ts`) are copied from the factory. Their logic does not depend on the UI, but both import types, and `tickets.ts` also helpers, from other core files. Their tests run through the whole factory, so the cases are rewritten here.
- It needs Herdr. There is no fallback without it for now.

## Who does what

| Part | Job |
|---|---|
| Orchestrator, in the user's tab | Runs the script's `next`, judges what the script cannot, brings Amendments to the user. Keeps no state of its own |
| Implementers, in Herdr tabs | One Ticket each, in a worktree of its own. At most three at once |
| Reviewers, in Herdr tabs | One per Ticket. Cannot edit code. Write findings to a file and message the Implementer directly |
| Script | Every routine step, through one command `next`: starting Tickets, deslop, checks, reviews, merging. Ticket states, who is affected by a Blocker, running the checks, merging one Ticket at a time |
| Hooks | Refuse pushes before approval, edits by a stopped Ticket, and edits outside a Ticket's worktree |

The hooks load only in sessions this workflow starts. They guard against mistakes and are not a security boundary: a shell command can get around them.

Models: Sonnet 5.6 at medium effort for Implementers and deslop, Opus 5.6 at high for reviewers.

## Workflow

1. **Setup.** `/factory-init <feature> <repos>` runs a script that creates the feature folder, clones each repo from its remote, creates the integration branches and the documents folder, proposes the test commands and runs them once to prove they pass. The user confirms the commands and which repos may change.
2. **Spec.** `grill-with-docs`, `to-spec`, Goldfish review. The user approves.
3. **Design.** `design.md`: modules, test seams, archify diagrams, every shared interface as a named Contract, and a "Breaking changes" section. Uses `codebase-design`. Goldfish review, then `humanizer`. The user approves.
4. **Tickets.** `to-tickets`. A Ticket changes one repo and lists the Contracts it provides and uses. The user approves the breakdown.
5. **Build.** `/factory-build`. Each Ticket: implement, deslop by a fresh agent, checks, `code-review`, merge. The same reviewer checks the fixes, for two rounds at most, then it goes to the orchestrator.
6. **Finish.** One `code-review` of each repo's whole diff. The user approves each final diff.
7. **Landing.** The orchestrator pushes a branch and writes the PR text with `pr` and `humanizer`. The user opens and merges the PR. Nothing here ever merges to main.

The feature folder is a small git repo with the factory's layout: `docs/spec.md`, `docs/design.md`, `docs/issues/`, and the clones beside `docs/`.

## Blockers and Amendments

- The Implementer reports the problem through the script, which stops the Affected Tickets at once.
- The Ticket that raised it pauses. Tickets that declare the Contract in question, or depend on an affected one, stop and keep their work.
- The others carry on, but cannot merge until an agent has checked that their diff does not use that Contract undeclared.
- The orchestrator shows the user the evidence, two or three options, and the exact change to the spec, design or Tickets. Nothing resumes until the user approves.
- Stopped Tickets are then told what changed and resume. They start over only if their approach no longer works.
- A breaking change that the design does not list becomes an Amendment.

## State and restart

The script keeps every Ticket's state in a file in the feature folder. That file is the truth, never an agent's memory. A new session that runs `/factory-build` reads it, finds the open tabs and carries on.

## Testing

One seam, agreed on 2026-12-26: the script's command line, with real git repos and only Herdr faked. The script opens, interrupts and closes the tabs itself. One run with real agents on sample repos with a broken Contract is done by hand before the trial.

## Out of scope for now

- Security review. The user skipped it on 2026-12-26.
- Testing a repo against another repo's unpublished package.
- Learning a team's conventions.
- Detecting changes made outside the build.

## Trial

- Feature: in the `apricot-blossom` lucky draw of `hr-games`, the host chooses which Ranks get a bigger confetti burst. "Placement" was read as Rank, which the user has not corrected. The highest Rank already has a special reveal; the feature's own interview settles how the two combine.
- One small repo may never raise a Blocker. Stopping and resuming is therefore tested separately first, on sample repos with a deliberately broken Contract.

## Facts checked on 2026-12-26

- PreToolUse hooks also run inside subagents. A hook can deny a call, and the agent sees the reason.
- Subagents can start subagents, three layers deep by default. `code-review` starts two.
- `hc interrupt <terminal>` ends an agent's current turn and keeps its session.
- `claude --plugin-dir <folder>` loads a plugin for one session.
- The pinned `deslop` and the four Goldfish skills are in the factory's `skill-pack/skills/`. The Goldfish skills answer through factory tools, so they need changes here.

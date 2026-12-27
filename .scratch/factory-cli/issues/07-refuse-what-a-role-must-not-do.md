# 07: Refuse what each role must not do

**Spec:** `../spec.md`: Stories 75, 77 to 80; Hooks

**What to build:** A hook checks every tool call of the workflow's sessions and refuses what the role must not do, with a reason the agent can act on. The rules for pushes and outside edits come from the factory's guard, with their test cases.

**Blocked by:** 06 (Build one Ticket from start to merge)

**Status:** done

- [x] A push in any form the factory's guard knows is refused for every role, and so is changing the state file
- [x] An Implementer cannot edit outside its worktree and its Ticket's report folder
- [x] A Reviewer cannot edit anything but its report, nor run commands that change files or branches
- [x] No role but the Orchestrator can run a command that stands for a decision of the user
- [x] Each refusal says what was refused, why, and what to do instead
- [x] A report whose text mentions a push or looks like a redirection is not refused
- [x] A call that cannot be read is refused, and the call does not run when the hook fails or times out
- [x] Git's network access is off in the sessions in tabs, except for a repo for which the user allowed it
- [x] A Claude session outside the workflow has none of this
- [x] The README describes the commands and rules this Ticket adds

## Comments

2026-12-27: Done. Tried with Claude Code 2.1.358 in three real sessions, one with the settings of an Implementer, one with a hook that cannot start, one in the Feature folder. 18 calls were made, and each was refused or let through as it should be. A hook that cannot start blocks every call. `docs/research/herdr-and-claude-code.md` has the details. Added to the spec: the Orchestrator may not change `.claude/` of the Feature folder, which holds its own guard and the "ask" rules.

One call takes 130 to 270 ms. Not caught: a git command that changes `.claude/` without naming it, such as `git reset --hard`. The settings name Node and the plugin by their full paths, so moving either blocks every call of a Feature that is already set up.

The rules for deslop and the Reviewer are tested but have no session yet (10 and 11). Refusing every tool of a Paused or Stopped Ticket is left to 12.

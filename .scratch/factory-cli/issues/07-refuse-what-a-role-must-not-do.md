# 07: Refuse what each role must not do

**Spec:** `../spec.md`: Stories 75, 77 to 80; Hooks

**What to build:** A hook checks every tool call of the workflow's sessions and refuses what the role must not do, with a reason the agent can act on. The rules for pushes and outside edits come from the factory's guard, with their test cases.

**Blocked by:** 06 (Build one Ticket from start to merge)

**Status:** ready-for-agent

- [ ] A push in any form the factory's guard knows is refused for every role, and so is changing the state file
- [ ] An Implementer cannot edit outside its worktree and its Ticket's report folder
- [ ] A Reviewer cannot edit anything but its report, nor run commands that change files or branches
- [ ] No role but the Orchestrator can run a command that stands for a decision of the user
- [ ] Each refusal says what was refused, why, and what to do instead
- [ ] A report whose text mentions a push or looks like a redirection is not refused
- [ ] A call that cannot be read is refused, and the call does not run when the hook fails or times out
- [ ] Git's network access is off in the sessions in tabs, except for a repo for which the user allowed it
- [ ] A Claude session outside the workflow has none of this
- [ ] The README describes the commands and rules this Ticket adds

# 16: Carry on after a crash or a closed Orchestrator

**Spec:** `../spec.md`: Stories 63 to 66; State

**What to build:** The Orchestrator, a tab or the script itself can end at any moment. A new session that runs `/factory:build` finds out where things stand and goes on, without repeating or losing work.

**Blocked by:** 10 (Deslop each Ticket), 11 (Review each Ticket), 12 (Raise a Blocker, stop who is affected, answer and resume)

**Status:** ready-for-agent

- [ ] A new Orchestrator goes on with the open tabs, which now report to it
- [ ] An Implementer or Reviewer whose session ended is resumed with its context, and told that it was interrupted
- [ ] A deslop that was cut short is discarded and done again
- [ ] The script killed before, during or after a merge leaves a state from which the next command either recognises the merge or makes it, once
- [ ] A check that was cut short runs again and does not count as a fix attempt
- [ ] Open Blockers, and their Paused, Stopped and Held Tickets, are as they were
- [ ] The state file is readable, and one that is damaged is reported and not overwritten
- [ ] The README describes the commands and rules this Ticket adds

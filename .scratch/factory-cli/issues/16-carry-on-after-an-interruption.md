# 16: Carry on after a crash or a closed Orchestrator

**Spec:** `../spec.md`: Stories 63 to 66; State

**What to build:** The Orchestrator, a tab or the script itself can end at any moment. A new session that runs `/factory:build` finds out where things stand and goes on, without repeating or losing work.

**Blocked by:** 10 (Deslop each Ticket), 11 (Review each Ticket), 12 (Raise a Blocker, stop who is affected, answer and resume)

**Status:** done

- [x] A new Orchestrator goes on with the open tabs, which now report to it
- [x] An Implementer or Reviewer whose session ended is resumed with its context, and told that it was interrupted
- [x] A deslop that was cut short is discarded and done again
- [x] The script killed before, during or after a merge leaves a state from which the next command either recognises the merge or makes it, once
- [x] A check that was cut short runs again and does not count as a fix attempt
- [x] Open Blockers, and their Paused, Stopped and Held Tickets, are as they were
- [x] The state file is readable, and one that is damaged is reported and not overwritten
- [x] The README describes the commands and rules this Ticket adds

## Comments

2026-12-27: Merged, joined with ticket 17, so final Reviewers are opened again too. Typecheck and all 832 tests pass on the merged code.

Tried with real sessions before that join. An Implementer cut off at work was resumed where it was and finished. One that ended before its first turn could not be resumed, so a new one took its place and finished. A Reviewer cut off while reading was resumed and read from the start. A second Orchestrator took over with `build`. Tested only through the command line: a deslop that was cut short, a script killed around a merge, a damaged state file, and a final Reviewer that ended.

An ended session is opened again also when the user closed its tab on purpose. To keep one from going on, pause the Build. A deslop whose session ended is done again once; when that one ends too, the Ticket goes on without it.

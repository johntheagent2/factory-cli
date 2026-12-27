# 10: Deslop each Ticket

**Spec:** `../spec.md`: Stories 35 and 37; Life of a Ticket

**What to build:** Before the checks, a fresh agent in a tab of its own removes AI slop from the Ticket's diff. If that breaks something, its changes are dropped and the Ticket goes on without them.

**Blocked by:** 09 (Send failed checks and conflicts back to the Implementer)

**Status:** done

- [x] Deslop runs in a fresh session with the pinned skill, on the Ticket's worktree, after the Implementer reported done and before the checks
- [x] Its changes are commits of their own
- [x] If the checks fail and pass without those commits, the commits are dropped. This does not count as a fix attempt
- [x] If the checks fail both ways, the Implementer gets the failure of its own work
- [x] A deslop that changes nothing, or whose session fails, does not hold the Ticket up
- [x] Deslop has the same limits as an Implementer in what it may edit and run
- [x] The README describes the commands and rules this Ticket adds

## Comments

2026-12-27: Merged, joined with ticket 12. Typecheck and all 713 tests pass on the integration branch. Tried with real sessions: slop removed and kept as a commit of its own; a deslop that was interrupted and one that ended its turn without `deslop-done` dropped, with the worktree put back and no fix attempt taken; and a deslop cut short by a Blocker while it had an uncommitted edit, where the commit of the Implementer stayed and deslop ran again after the answer. Dropping the commits after a failed check was only tested through the command line.

The first try showed that Herdr tells nobody when a session ends its turn without handing over. Every session in a tab now has a `Stop` hook that tells the Orchestrator, which also covers Implementers. The spec has a line on it.

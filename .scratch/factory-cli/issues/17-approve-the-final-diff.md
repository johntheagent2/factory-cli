# 17: Review and approve each repo's final diff

**Spec:** `../spec.md`: Stories 67 to 70; Finish and landing

**What to build:** When every Ticket is merged, a fresh Reviewer reads the whole diff of each repo that changed. Then the user reads it, and approves it or sends it back.

**Blocked by:** 11 (Review each Ticket)

**Status:** done

- [x] The review of the whole diff starts by itself after the last merge, once for each changed repo
- [x] Findings that must be fixed become one fix Ticket for that repo, which is built, deslopped, checked, reviewed and merged like any other. The review of the whole diff is not repeated
- [x] The user is shown where to read the diff and what the Implementers decided alone
- [x] Sending a repo back with comments makes a fix Ticket of them
- [x] The approval needs the user's confirmation, and lapses if the content of the diff changes
- [x] Fix Tickets are not added to the committed documents
- [x] The README describes the commands and rules this Ticket adds

## Comments

2026-12-27: Merged, joined with tickets 13 and 15. Typecheck passes, and each of the 805 tests passed on the merged commit. One of them failed in the first full run and passed when its third of the tests was run again: `next` had opened no tab, probably as a call to the stand-in for Herdr took longer than its limit of 30 seconds while the computer was busy. That was not proved, but a slowed call gives the same failure, and the next `next` opens the tab.

Tried with a real final Reviewer and a real Orchestrator. The Reviewer, not told what was wrong, found two Tickets that were each right alone and wrong together (cents shown as euros), which became one fix Ticket. The Orchestrator showed the first diff and asked for the approval, and approved nothing itself. The fix Ticket was not built with real agents.

A look of `news` started about two dozen git processes while a diff waited for the user. It starts none now unless a branch moved.

A final Reviewer whose session ended is only named to the user here. Ticket 16 opens it again.

# 11: Review each Ticket

**Spec:** `../spec.md`: Stories 40 to 43; Life of a Ticket

**What to build:** After the checks, a Reviewer who did not write the code reads the Ticket's diff for standards and against the Spec. Its findings go straight to the Implementer, and the same Reviewer reads the fixes.

**Blocked by:** 04 (Interview, Spec and Goldfish review), 07 (Refuse what each role must not do), 09 (Send failed checks and conflicts back to the Implementer)

**Status:** done

- [x] The Reviewer runs in a tab of its own with the pinned `code-review`, on the Ticket's diff only, and with the approved documents
- [x] In the command that hands over the findings, the Implementer is pointed to them, without the Orchestrator in between
- [x] Each finding is one that must be fixed or a note. A review with notes only lets the Ticket go on
- [x] The Implementer answers each finding that must be fixed with a fix or a reason. The checks run again before the Reviewer reads the result
- [x] After two Fix rounds with findings left, `next` stops at that Ticket. The Orchestrator accepts it with a reason that is logged, or puts it to the user
- [x] Whatever the Implementer changes after the review began goes through the checks and to the same Reviewer again, also the fix of a conflict or a late failure
- [x] Tried once with a real Implementer and Reviewer
- [x] The pinned skills this Ticket adds pass the test that they name nothing the plugin does not have
- [x] The README describes the commands and rules this Ticket adds

## Comments

2026-12-27: Merged, joined with tickets 10, 12 and 14. Typecheck and all 752 tests pass on the merged code. Tried with a real Implementer, deslop and Reviewer, where a small driver ran `next` in place of an Orchestrator: a bug planted in the work that the tests let through was found, with the line of the design it goes against; the finding went straight to the Implementer, who fixed it with a test; the same Reviewer read the fix and settled it; and the Ticket merged after one Fix round. Disputes, two Fix rounds with findings left, accepting, escalating and a Blocker of the Reviewer were only tested through the command line.

Seen in that try: Claude Code asks whether to trust the report folder when Claude was never started in the Feature folder, and Herdr then gives no status. Ticket 15 has it in its brief.

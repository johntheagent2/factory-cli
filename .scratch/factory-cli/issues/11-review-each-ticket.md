# 11: Review each Ticket

**Spec:** `../spec.md`: Stories 40 to 43; Life of a Ticket

**What to build:** After the checks, a Reviewer who did not write the code reads the Ticket's diff for standards and against the Spec. Its findings go straight to the Implementer, and the same Reviewer reads the fixes.

**Blocked by:** 04 (Interview, Spec and Goldfish review), 07 (Refuse what each role must not do), 09 (Send failed checks and conflicts back to the Implementer)

**Status:** ready-for-agent

- [ ] The Reviewer runs in a tab of its own with the pinned `code-review`, on the Ticket's diff only, and with the approved documents
- [ ] In the command that hands over the findings, the Implementer is pointed to them, without the Orchestrator in between
- [ ] Each finding is one that must be fixed or a note. A review with notes only lets the Ticket go on
- [ ] The Implementer answers each finding that must be fixed with a fix or a reason. The checks run again before the Reviewer reads the result
- [ ] After two Fix rounds with findings left, `next` stops at that Ticket. The Orchestrator accepts it with a reason that is logged, or puts it to the user
- [ ] Whatever the Implementer changes after the review began goes through the checks and to the same Reviewer again, also the fix of a conflict or a late failure
- [ ] Tried once with a real Implementer and Reviewer
- [ ] The pinned skills this Ticket adds pass the test that they name nothing the plugin does not have
- [ ] The README describes the commands and rules this Ticket adds

# 14: Change the approved design with an Amendment

**Spec:** `../spec.md`: Stories 57 to 60; Blockers and Amendments; Approvals

**What to build:** When a plain answer is not enough, the Orchestrator drafts a change to the Spec, the design or the Tickets. The user sees exactly what changes and approves or rejects it. Only then does the work go on, with the new Baseline.

**Blocked by:** 12 (Raise a Blocker, stop who is affected, answer and resume)

**Status:** done

- [x] The draft is kept apart from the approved documents, so that a Ticket that carries on never reads it
- [x] The user sees the exact difference before the prompt, and approving commits just that
- [x] A draft that changes a Contract the Blocker did not name stops the Tickets that use it as well
- [x] A draft that leaves a breakdown the script cannot accept is refused, and so is one that removes a Ticket, adds a repo or lets a read-only repo change
- [x] Rejecting drops the draft, leaves the Blocker open and resumes nothing
- [x] Approving approves the new Baseline as a whole, reads the Tickets again and works out the new order
- [x] Each resumed Implementer is told the answer and which documents changed, and its Ticket goes back to the build Step
- [x] The Orchestrator can have a Ticket started over, which needs the user's confirmation. Its earlier work stays on a branch
- [x] New Tickets of the Amendment, such as one that repairs merged work, are built like the others
- [x] A document changed in any other way during the Build stops starts and merges until it is approved or put back
- [x] The README describes the commands and rules this Ticket adds

## Comments

2026-12-27: Merged, joined with ticket 10. Typecheck and all 731 tests pass on the integration branch. Tried with real sessions, before the join: a Blocker stopped a second Implementer in the middle of a command, the Orchestrator drafted a change of the Spec, the design and both Tickets, the approval prompted and committed just those four files, a Ticket was started over with its earlier work kept on a branch, and both Tickets merged with the new design. A rejected draft, a new Ticket that repairs merged work and a draft overtaken by another were only tested through the command line.

A limit: a merged Ticket's file cannot change, so an Amendment cannot remove or rename a Contract or story that a merged Ticket declares. It can change its text, and add a Ticket that repairs the work. `start-over` does not keep files that git ignores.

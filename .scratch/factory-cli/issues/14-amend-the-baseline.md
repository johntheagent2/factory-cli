# 14: Change the approved design with an Amendment

**Spec:** `../spec.md`: Stories 57 to 60; Blockers and Amendments; Approvals

**What to build:** When a plain answer is not enough, the Orchestrator drafts a change to the Spec, the design or the Tickets. The user sees exactly what changes and approves or rejects it. Only then does the work go on, with the new Baseline.

**Blocked by:** 12 (Raise a Blocker, stop who is affected, answer and resume)

**Status:** ready-for-agent

- [ ] The draft is kept apart from the approved documents, so that a Ticket that carries on never reads it
- [ ] The user sees the exact difference before the prompt, and approving commits just that
- [ ] A draft that changes a Contract the Blocker did not name stops the Tickets that use it as well
- [ ] A draft that leaves a breakdown the script cannot accept is refused, and so is one that removes a Ticket, adds a repo or lets a read-only repo change
- [ ] Rejecting drops the draft, leaves the Blocker open and resumes nothing
- [ ] Approving approves the new Baseline as a whole, reads the Tickets again and works out the new order
- [ ] Each resumed Implementer is told the answer and which documents changed, and its Ticket goes back to the build Step
- [ ] The Orchestrator can have a Ticket started over, which needs the user's confirmation. Its earlier work stays on a branch
- [ ] New Tickets of the Amendment, such as one that repairs merged work, are built like the others
- [ ] A document changed in any other way during the Build stops starts and merges until it is approved or put back
- [ ] The README describes the commands and rules this Ticket adds

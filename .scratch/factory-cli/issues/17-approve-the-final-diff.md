# 17: Review and approve each repo's final diff

**Spec:** `../spec.md`: Stories 67 to 70; Finish and landing

**What to build:** When every Ticket is merged, a fresh Reviewer reads the whole diff of each repo that changed. Then the user reads it, and approves it or sends it back.

**Blocked by:** 11 (Review each Ticket)

**Status:** ready-for-agent

- [ ] The review of the whole diff starts by itself after the last merge, once for each changed repo
- [ ] Findings that must be fixed become one fix Ticket for that repo, which is built, deslopped, checked, reviewed and merged like any other. The review of the whole diff is not repeated
- [ ] The user is shown where to read the diff and what the Implementers decided alone
- [ ] Sending a repo back with comments makes a fix Ticket of them
- [ ] The approval needs the user's confirmation, and lapses if the content of the diff changes
- [ ] Fix Tickets are not added to the committed documents
- [ ] The README describes the commands and rules this Ticket adds

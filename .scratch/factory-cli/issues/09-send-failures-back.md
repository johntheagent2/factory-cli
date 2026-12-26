# 09: Send failed checks and conflicts back to the Implementer

**Spec:** `../spec.md`: Stories 38 and 39; Life of a Ticket

**What to build:** When the checks fail or a merge conflicts, the Implementer who wrote the code gets the output in its own session and fixes it.

Until Blockers exist, a Ticket that has used its three attempts stops there and waits for the Orchestrator.

**Blocked by:** 08 (Build several Tickets in order and in parallel)

**Status:** ready-for-agent

- [ ] The Implementer gets the command that failed and the end of its output, or the files in conflict, in the session it already has
- [ ] After its next report the checks run again
- [ ] There are three fix attempts for each Ticket, and the count survives a restart of the Orchestrator
- [ ] After the third failed attempt nothing is sent any more, and `next` names the Ticket as waiting for a judgement
- [ ] A check that is ended leaves none of its processes behind
- [ ] The README describes the commands and rules this Ticket adds

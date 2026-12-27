# 09: Send failed checks and conflicts back to the Implementer

**Spec:** `../spec.md`: Stories 38 and 39; Life of a Ticket

**What to build:** When the checks fail or a merge conflicts, the Implementer who wrote the code gets the output in its own session and fixes it.

Until Blockers exist, a Ticket that has used its three attempts stops there and waits for the Orchestrator.

**Blocked by:** 08 (Build several Tickets in order and in parallel)

**Status:** done

- [x] The Implementer gets the command that failed and the end of its output, or the files in conflict, in the session it already has
- [x] After its next report the checks run again
- [x] There are three fix attempts for each Ticket, and the count survives a restart of the Orchestrator
- [x] After the third failed attempt nothing is sent any more, and `next` names the Ticket as waiting for a judgement
- [x] A check that is ended leaves none of its processes behind
- [x] The README describes the commands and rules this Ticket adds

## Comments

2026-12-27: Done. Tried with a real Orchestrator and two real Implementers at the same time, while the integration branch moved under them: one Ticket got a failing test, the other a conflict. Each message arrived as one turn, each Implementer fixed its own in one attempt (17 and 24 seconds), and both were merged and their tabs closed. All tests pass on the merged result. Ctrl+C in a real Herdr terminal ended a check with the process it had started.

A `next` that is ended from outside, as by Task Manager, cannot end its check. The next `next` does. A Ticket after its third attempt waits, and no command moves it on until 12.

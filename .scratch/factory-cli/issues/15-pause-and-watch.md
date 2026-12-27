# 15: Pause the Build and notice stuck sessions

**Spec:** `../spec.md`: Stories 48 and 49; State; Agents and tabs

**What to build:** The user can halt everything and go on later. And a session that waits at a prompt, has failed or has ended is noticed, and does not leave the Build waiting for nothing.

**Blocked by:** 12 (Raise a Blocker, stop who is affected, answer and resume)

**Status:** done

- [x] Pausing interrupts every tab and ends the checks. Nothing starts or merges until the Build is resumed. A merge that has begun completes
- [x] Resuming goes on from where each Ticket was. Paused, Stopped and Held Tickets are still so
- [x] The status and `next` name each session that is stuck at a prompt, has failed or has ended without a report, with its Ticket and tab
- [x] The Orchestrator hears of such a session without the user asking, and tells the user what is needed
- [x] A session whose first message was lost is noticed and gets it again, once
- [x] No prompt of a session is answered on the user's behalf
- [x] The README describes the commands and rules this Ticket adds

## Comments

2026-12-27: Merged, joined with ticket 13. Typecheck and all 786 tests pass on the merged code. Tried with real sessions and a terminal in place of the Orchestrator: `news` told once of each tab that asked whether to trust the clone, and after a minute of the question about the report folder, for which Herdr gives no status; `pause` stopped two sessions in the middle of work, and `next` did nothing meanwhile; after `resume` one went on and finished; a pause that came while two sessions were starting said so, and `next` interrupted them later; a session without its first message got it again after a minute; a closed tab was told as ended. Checks cut short by a pause were only tested through the command line.

One thing is not as the first criterion says: `pause` leaves a session that is at a prompt alone, as interrupting it would answer the prompt for the user. `next` interrupts it once it works again, so it can work for a while during a pause.

A test of the state failed once under load while ticket 17 was built. It was a real fault in the lock of the state, by which changes could be lost; it is fixed in `7353526`.

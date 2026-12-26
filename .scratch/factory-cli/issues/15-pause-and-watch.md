# 15: Pause the Build and notice stuck sessions

**Spec:** `../spec.md`: Stories 48 and 49; State; Agents and tabs

**What to build:** The user can halt everything and go on later. And a session that waits at a prompt, has failed or has ended is noticed, and does not leave the Build waiting for nothing.

**Blocked by:** 12 (Raise a Blocker, stop who is affected, answer and resume)

**Status:** ready-for-agent

- [ ] Pausing interrupts every tab and ends the checks. Nothing starts or merges until the Build is resumed. A merge that has begun completes
- [ ] Resuming goes on from where each Ticket was. Paused, Stopped and Held Tickets are still so
- [ ] The status and `next` name each session that is stuck at a prompt, has failed or has ended without a report, with its Ticket and tab
- [ ] The Orchestrator hears of such a session without the user asking, and tells the user what is needed
- [ ] A session whose first message was lost is noticed and gets it again, once
- [ ] No prompt of a session is answered on the user's behalf
- [ ] The README describes the commands and rules this Ticket adds

# 12: Raise a Blocker, stop who is affected, answer and resume

**Spec:** `../spec.md`: Stories 50 to 53, 55, 56, 58, 59, 62 and 76; Blockers and Amendments

**What to build:** An Implementer finds a problem it may not settle. In the command that says so, the script stops exactly the Tickets it affects. The user gets the evidence, options and a recommendation, answers, and the work goes on from where it was.

The rule for who is affected comes from the factory, and its test cases are rewritten for the script's command line. Changing the Baseline comes in Ticket 14.

**Blocked by:** 07 (Refuse what each role must not do), 09 (Send failed checks and conflicts back to the Implementer)

**Status:** ready-for-agent

- [ ] A Blocker is raised with a problem, evidence, names in question, two or three options and a recommendation. An unknown name is refused, and no name at all is allowed
- [ ] When the command ends, the Ticket is Paused, every running Affected Ticket is Stopped and its tab interrupted, and those not started are Held, at any depth of dependency
- [ ] This also happens at once while a long check runs. A check of a Stopped Ticket is ended, and its result moves nothing on
- [ ] A Stopped Ticket keeps its work, uncommitted and untracked files included. A merge that has begun completes
- [ ] While a Ticket is Paused or Stopped, the hook refuses every tool of its session except reading, with the reason
- [ ] Tickets that are not affected carry on, and the freed places are used
- [ ] The Orchestrator shows the Blocker in the user's tab. The answer needs the user's confirmation, and nothing resumes before it
- [ ] After the answer each session goes on with its context and is told the answer. A Ticket under several Blockers waits for all of them
- [ ] The third failed fix attempt now raises a Blocker, and its answer gives three new attempts
- [ ] The README describes the commands and rules this Ticket adds

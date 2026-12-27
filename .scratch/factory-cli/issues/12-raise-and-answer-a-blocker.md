# 12: Raise a Blocker, stop who is affected, answer and resume

**Spec:** `../spec.md`: Stories 50 to 53, 55, 56, 58, 59, 62 and 76; Blockers and Amendments

**What to build:** An Implementer finds a problem it may not settle. In the command that says so, the script stops exactly the Tickets it affects. The user gets the evidence, options and a recommendation, answers, and the work goes on from where it was.

The rule for who is affected comes from the factory, and its test cases are rewritten for the script's command line. Changing the Baseline comes in Ticket 14.

**Blocked by:** 07 (Refuse what each role must not do), 09 (Send failed checks and conflicts back to the Implementer)

**Status:** done

- [x] A Blocker is raised with a problem, evidence, names in question, two or three options and a recommendation. An unknown name is refused, and no name at all is allowed
- [x] When the command ends, the Ticket is Paused, every running Affected Ticket is Stopped and its tab interrupted, and those not started are Held, at any depth of dependency
- [x] This also happens at once while a long check runs. A check of a Stopped Ticket is ended, and its result moves nothing on
- [x] A Stopped Ticket keeps its work, uncommitted and untracked files included. A merge that has begun completes
- [x] While a Ticket is Paused or Stopped, the hook refuses every tool of its session except reading, with the reason
- [x] Tickets that are not affected carry on, and the freed places are used
- [x] The Orchestrator shows the Blocker in the user's tab. The answer needs the user's confirmation, and nothing resumes before it
- [x] After the answer each session goes on with its context and is told the answer. A Ticket under several Blockers waits for all of them
- [x] The third failed fix attempt now raises a Blocker, and its answer gives three new attempts
- [x] The README describes the commands and rules this Ticket adds

## Comments

2026-12-27: Merged. Typecheck and all 680 tests pass on the integration branch. Tried with a real Orchestrator and Implementers on a design that was wrong about existing code: the Implementer raised a Blocker by itself, the Ticket that used the Contract was refused all but reading, the one that depended on it was Held, the third carried on, Claude Code asked before the answer was recorded, and all four Tickets merged with work that follows it. Interrupting a session in the middle of a command was only tested against the stand-in for Herdr; it is to be tried with real sessions once 10 and 12 are joined.

A Ticket that was Held is told the answer when it starts, because an answer leaves the documents as they are. `raise-blocker` is refused to the Orchestrator. The join with deslop is part of ticket 10.

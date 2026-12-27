# 19: Real run on two sample repos with a broken Contract

**Spec:** `../spec.md`: Testing Decisions, Once by hand

**What to build:** The whole workflow once with real agents, before it is used on a real Feature. Two small sample repos get a Feature in which one Contract cannot work as designed.

**Ask the user before starting.** The run uses their Claude plan, and they make the approvals in it.

**Blocked by:** 05 (Design and Ticket breakdown), 13 (Catch undeclared use and undeclared breaking changes before a merge), 14 (Change the approved design with an Amendment), 15 (Pause the Build and notice stuck sessions), 16 (Carry on after a crash or a closed Orchestrator), 18 (Push what was approved, with the PR text)

**Status:** ready-for-agent

- [ ] The user said that the run may start
- [ ] The run goes from init to pushed branches, on sample repos with local remotes
- [ ] It uses an empty Claude configuration with only the sign-in and this plugin, the Orchestrator's session included, so that nothing of the user's own setup can hide a missing part. The user's real configuration is not changed
- [ ] In it a Blocker is raised, a second Ticket is Stopped, a third carries on, and an Amendment is approved
- [ ] The Orchestrator is closed during the Build and a new one carries on
- [ ] A record says what happened, how long it took, how much plan usage it took as far as that can be seen, and what went wrong
- [ ] What went wrong is fixed, with a test where the script was at fault, or written down as a new Ticket
- [ ] The README is corrected where the run showed it to be wrong

## Comments

2026-12-27: The user does not want this now. It waits until they say so. Ticket 20 no longer waits for it.

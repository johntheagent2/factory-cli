# 05: Design and Ticket breakdown

**Spec:** `../spec.md`: Stories 17 to 21 and 27; Tickets and Contracts; Skills

**What to build:** From the approved Spec, a technical design is written that the user can judge, and from the approved design the Tickets. Both are reviewed by Goldfish before the user reads them.

**Blocked by:** 03 (Approve documents so that only the user's confirmation counts), 04 (Interview, Spec and Goldfish review)

**Status:** ready-for-agent

- [ ] `/factory:design` writes a design with modules, test seams, diagrams, a section on Contracts and a section on breaking changes
- [ ] The design is run through the pinned `humanizer` after the Goldfish review, without changing what it decides or any name of a Contract
- [ ] The risk review looks at the design for risks, wrong assumptions, and Breaking Changes and Default Changes that the section does not list. It asks for no Cases and does not report missing Tickets
- [ ] The pinned `to-tickets` writes one repo for each Ticket and the lines that the script reads. What it writes is accepted by the script
- [ ] The readiness review says of each Ticket whether it can be built without guessing, and whether everything in the Spec is built by a Ticket
- [ ] Tried once by hand from a Spec to an accepted breakdown, and the result is described in the Ticket's comments
- [ ] The pinned skills this Ticket adds pass the test that they name nothing the plugin does not have
- [ ] The README describes the commands and rules this Ticket adds

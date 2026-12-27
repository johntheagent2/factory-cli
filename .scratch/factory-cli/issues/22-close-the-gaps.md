# 22: Close the gaps between the Tickets

**Spec:** `../spec.md`: Stories 9, 12, 29, 49 and 61; State; Life of a Ticket; Blockers and Amendments

**What to build:** A review of the whole code against the Spec, after Tickets 01 to 18, 20 and 21 were merged, found faults that no Ticket shows by itself. They are put right here.

**Blocked by:** 18 (Push what was approved, with the PR text), 20 (Install the plugin for good, and write the user guide)

**Status:** claimed

- [ ] A breakdown that is approved again during the Build is what is built: new Tickets are added and changed lines count, or it is refused with the reason and what to do instead
- [ ] Deslop, the Reviewer and the Impact check of a fix Ticket that takes the main branch in are not given the work of others on that branch as the Ticket's
- [ ] However a Ticket or a Blocker writes the number of a story, the same story is the same name
- [ ] A session that ended for good can be opened again by a command, also a final Reviewer's, and `status` says which
- [ ] The glossary, the ADRs and the research notes of a Feature are committed with its documents, and the agents are pointed to the ADRs
- [ ] A Breaking Change that only the final review found is in the PR text when the user accepted it
- [ ] Each command says in the one table who may run it, and one that says nothing is refused to every agent but the Orchestrator
- [ ] A name of a Ticket that does not exist is refused with the names that do
- [ ] The README, the guide and the skills agree with this

## Comments

**A deliberate change from story 61.** A Breaking Change or Default Change that only the final review finds does not come to the user as a Blocker, as there is no Ticket to pause. It stays a note that begins "For the user:". `show final` shows it before the approval, the Orchestrator points it out by name, and the PR text lists those the user accepted, beside the design's.

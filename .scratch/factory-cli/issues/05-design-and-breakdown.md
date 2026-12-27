# 05: Design and Ticket breakdown

**Spec:** `../spec.md`: Stories 17 to 21 and 27; Tickets and Contracts; Skills

**What to build:** From the approved Spec, a technical design is written that the user can judge, and from the approved design the Tickets. Both are reviewed by Goldfish before the user reads them.

**Blocked by:** 03 (Approve documents so that only the user's confirmation counts), 04 (Interview, Spec and Goldfish review)

**Status:** done

- [x] `/factory:design` writes a design with modules, test seams, diagrams, a section on Contracts and a section on breaking changes
- [x] The design is run through the pinned `humanizer` after the Goldfish review, without changing what it decides or any name of a Contract
- [x] The risk review looks at the design for risks, wrong assumptions, and Breaking Changes and Default Changes that the section does not list. It asks for no Cases and does not report missing Tickets
- [x] The pinned `to-tickets` writes one repo for each Ticket and the lines that the script reads. What it writes is accepted by the script
- [x] The readiness review says of each Ticket whether it can be built without guessing, and whether everything in the Spec is built by a Ticket
- [x] Tried once by hand from a Spec to an accepted breakdown, and the result is described in the Ticket's comments
- [x] The pinned skills this Ticket adds pass the test that they name nothing the plugin does not have
- [x] The README describes the commands and rules this Ticket adds

## Comments

2026-12-27: Done. Tried by hand with real sessions, from an approved Spec (due dates for a small to-do program, 21 stories) to an approved breakdown. `/factory:design` wrote a design with four Contracts, one diagram and two Breaking Changes. The risk review had four findings, all settled in the table. `/factory:to-tickets` proposed two Tickets, asked about the split, and wrote them after the answer. The readiness review found that both can be built without guessing and that they cover every story. The script accepted both documents the first time. Each approval was asked by Claude Code, also as a part of a longer line, and committed only the files of its document. The clone was not touched.

Seen there: `docs/GLOSSARY.md` is never committed, because no approval covers it. The same holds for `docs/adr/`. Agents read both. For ticket 16, which has to carry on from the folder, or an earlier one that touches `approve`.

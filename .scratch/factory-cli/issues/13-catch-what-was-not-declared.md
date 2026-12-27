# 13: Catch undeclared use and undeclared breaking changes before a merge

**Spec:** `../spec.md`: Stories 54 and 61; Life of a Ticket; Blockers and Amendments

**What to build:** Two things can slip past what Tickets and the design declare: a Ticket that uses a Contract in question without saying so, and a change that breaks or surprises the users of a repo. Both are found before the merge.

**Blocked by:** 11 (Review each Ticket), 12 (Raise a Blocker, stop who is affected, answer and resume)

**Status:** done

- [x] While a Blocker that names something is open, a Ticket about to merge first gets an Impact check by a read-only agent, also one that started after the Blocker
- [x] "Not affected" lets it merge. "Affected" and "unclear" stop it with its work kept, and Hold what depends on it
- [x] A diff found not affected is not read again, and a changed one is. A Blocker that names nothing causes no check
- [x] Settling the Blocker frees the Tickets that only waited for the check
- [x] The Reviewer looks for Breaking Changes and Default Changes that the design does not list, and raises a Blocker for one
- [x] A change that the design lists raises none
- [x] The README describes the commands and rules this Ticket adds

## Comments

2026-12-27: Merged. Typecheck and all 765 tests pass; after them only one sentence of `agents/impact.md` was added, with the skills test run again. Tried with a real Orchestrator, Impact checks and Reviewers on Builds that a script had brought to that point, with a stand-in for Herdr and played Implementers: a Ticket that splits the price text in question without declaring it was found affected and Stopped; an unrelated one was found not affected and merged; the Reviewer raised a Blocker for a Default Change that neither the design nor the report named; and it raised none for a Breaking Change that the design lists. "Unclear", a changed diff and several Blockers were only tested through the command line.

# 13: Catch undeclared use and undeclared breaking changes before a merge

**Spec:** `../spec.md`: Stories 54 and 61; Life of a Ticket; Blockers and Amendments

**What to build:** Two things can slip past what Tickets and the design declare: a Ticket that uses a Contract in question without saying so, and a change that breaks or surprises the users of a repo. Both are found before the merge.

**Blocked by:** 11 (Review each Ticket), 12 (Raise a Blocker, stop who is affected, answer and resume)

**Status:** ready-for-agent

- [ ] While a Blocker that names something is open, a Ticket about to merge first gets an Impact check by a read-only agent, also one that started after the Blocker
- [ ] "Not affected" lets it merge. "Affected" and "unclear" stop it with its work kept, and Hold what depends on it
- [ ] A diff found not affected is not read again, and a changed one is. A Blocker that names nothing causes no check
- [ ] Settling the Blocker frees the Tickets that only waited for the check
- [ ] The Reviewer looks for Breaking Changes and Default Changes that the design does not list, and raises a Blocker for one
- [ ] A change that the design lists raises none
- [ ] The README describes the commands and rules this Ticket adds

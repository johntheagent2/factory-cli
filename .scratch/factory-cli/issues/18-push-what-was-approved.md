# 18: Push what was approved, with the PR text

**Spec:** `../spec.md`: Stories 71 to 73; Finish and landing

**What to build:** The last step: the script checks whether the main branch moved, pushes each approved diff to a branch, and the PR text is written. The user opens and merges the PRs.

**Blocked by:** 17 (Review and approve each repo's final diff)

**Status:** ready-for-agent

- [ ] Nothing is pushed until every changed repo is approved
- [ ] If the main branch moved, it is merged in and the checks run. The approval stands if the content of the diff is the same, and is asked for again if not
- [ ] A conflict with the main branch, or checks that fail after it, becomes a fix Ticket
- [ ] The user confirms the name of the branch. One that exists on the remote is refused. Nothing is forced, and the main branch is never pushed to
- [ ] A push that fails or is cut off can be run again
- [ ] The PR text follows the pinned `pr` and `humanizer` skills and the repo's own conventions, is saved with the Feature's documents, and says which PR comes first if there are several
- [ ] The user is told that the Feature folder can be deleted once the PRs are merged
- [ ] The README describes the commands and rules this Ticket adds

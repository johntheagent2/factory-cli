# 18: Push what was approved, with the PR text

**Spec:** `../spec.md`: Stories 71 to 73; Finish and landing

**What to build:** The last step: the script checks whether the main branch moved, pushes each approved diff to a branch, and the PR text is written. The user opens and merges the PRs.

**Blocked by:** 17 (Review and approve each repo's final diff)

**Status:** done

- [x] Nothing is pushed until every changed repo is approved
- [x] If the main branch moved, it is merged in and the checks run. The approval stands if the content of the diff is the same, and is asked for again if not
- [x] A conflict with the main branch, or checks that fail after it, becomes a fix Ticket
- [x] The user confirms the name of the branch. One that exists on the remote is refused. Nothing is forced, and the main branch is never pushed to
- [x] A push that fails or is cut off can be run again
- [x] The PR text follows the pinned `pr` and `humanizer` skills and the repo's own conventions, is saved with the Feature's documents, and says which PR comes first if there are several
- [x] The user is told that the Feature folder can be deleted once the PRs are merged
- [x] The README describes the commands and rules this Ticket adds

## Comments

2026-12-27: Merged, joined with ticket 16. Typecheck and all 850 tests pass on the merged code.

Tried with a real Orchestrator on two sample repos whose remotes were local folders, from the approved diffs on. It caught up with a main branch that had moved, proposed a branch name for each repo by that repo's own conventions, and asked for them. Its push was held back for the confirmation, so the trial made both pushes itself. It then wrote both PR texts, one by the repo's own template, each saying which PR comes first, and saved them. A conflict with the main branch, checks that fail after it, and a push that is cut off were tested only through the command line.

The command is `land-repo` and not `land`: the rule that asks the user would have matched every command with "land" in its text, such as a comment on a landing page.

A Feature folder made before this merge is refused as damaged, as its state lacks what the landing keeps. Whether the user has one was not checked. Start such a Feature anew with `init`.

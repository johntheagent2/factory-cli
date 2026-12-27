# 02: Set up a Feature with init

**Spec:** `../spec.md`: Stories 1 to 9 and 74; Shape; State; Feature folder

**What to build:** The user names a Feature and its repos, and gets a Feature folder that is ready to work in. This is the first path through the plugin: a skill that asks and confirms, the script that does the work, and the state file.

It also sets up the repo itself: the typecheck and test commands, and the test harness that every later Ticket uses, with temporary Feature folders and local bare repos as remotes.

**Blocked by:** None (can start immediately)

**Status:** done

- [x] `/factory:init` takes a name and repos given as a path or a URL, and clones each from its remote. The user's own checkouts are not changed
- [x] A repo without a remote, a name that cannot be used, and a folder that exists already are refused with the reason
- [x] If any repo fails, everything that was made is removed again and each repo that failed is named
- [x] The documents folder is a git repo of its own that ignores the clones, the worktrees and the state file. The code repos get no files
- [x] Each repo that may change has its integration branch, from the main branch its remote names as the default
- [x] The skill's agent proposes install, typecheck and test commands from what it reads in each repo. The user confirms them, says which repos may change, and whether a repo's commands need git's network access
- [x] The confirmed commands are run on the main branch. A failure, or a repo that may change without a test command, is recorded so that the Build cannot start, and init can be run again for the commands alone
- [x] Two commands at once do not lose each other's changes to the state, and a lock left by a dead process is taken over
- [x] The typecheck and test commands of this repo are in its `CLAUDE.md`
- [x] The README describes the commands and rules this Ticket adds

## Comments

2026-12-27: Done. `/factory:init` was also run once in a live session on a small repo: it proposed the commands and waited for the user. `prove` also fetches each repo and fast-forwards its main branch, so that a main branch fixed on the remote needs no new init. For ticket 06: `repo` and `prove` have to be refused once a Build has started.

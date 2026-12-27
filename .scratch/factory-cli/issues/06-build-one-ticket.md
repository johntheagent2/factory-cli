# 06: Build one Ticket from start to merge

**Spec:** `../spec.md`: Stories 31 to 34, 36, 45 to 47; Shape; Life of a Ticket; Agents and tabs

**What to build:** The first Build: `/factory:build` starts it, `next` opens a tab with an Implementer in a worktree of its own, the Implementer reports done, the script runs the checks itself, merges, and closes the tab. Failures only stop the Ticket and are shown. Deslop and review come later.

Only Herdr is faked in the tests. The stand-in made here serves all later Tickets.

**Blocked by:** 03 (Approve documents so that only the user's confirmation counts)

**Status:** done

- [x] `next` does everything that is due, ends, and says what is under way. Run again with nothing new, it changes nothing
- [x] The Build does not start without the three approvals, or while a repo's commands are not proven
- [x] The Implementer's tab is named after its Ticket, takes no focus, and starts with pointers to the approved Spec, design and Ticket
- [x] The Implementer's session has the plugin and the instructions of its repo, and nothing of the user's own setup
- [x] A report is written to the Ticket's report folder and handed over by its path. It includes the choices the Implementer made alone. A report with uncommitted work is refused
- [x] The Ticket is merged only after the script itself ran the repo's commands on the merged result and they passed
- [x] The tab is closed after the merge, unless it holds a terminal the script did not start
- [x] The status shows each Ticket's state and Step, its tab, what it waits for, and the choices made alone
- [x] The user's Orchestrator session does not start implementers in any other way
- [x] Tried once with a real Implementer on a tiny repo
- [x] The README describes the commands and rules this Ticket adds

## Comments

2026-12-27: Done. Tried with a real Orchestrator (`/factory:build`) and a real Implementer on a tiny repo with one Ticket. The tab was named after the Ticket and took no focus. The Implementer reported 41 seconds after its tab opened, and the script ran the checks, merged and closed the tab. The Orchestrator started no agent itself, although the user's own instructions tell sessions to hand work to implementers. The Implementer's transcript holds none of the user's instructions, hooks, plugins or MCP servers, and it followed the `CLAUDE.md` of the repo. Claude Code asked once whether to trust the clone.

Closing a tab ends the session with exit code 1, and Herdr tells the Orchestrator so. It took that rightly as no failure.

Left for later Tickets:

- 09: a repo whose commands leave files that git does not ignore passes its first check run, and a second one refuses the worktree as not committed.
- 14: approving a changed breakdown again during the Build does not read the Tickets again.
- 07: nothing stops an Implementer from running `next` or `build`, which would make its terminal the Orchestrator.

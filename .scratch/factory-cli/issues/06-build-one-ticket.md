# 06: Build one Ticket from start to merge

**Spec:** `../spec.md`: Stories 31 to 34, 36, 45 to 47; Shape; Life of a Ticket; Agents and tabs

**What to build:** The first Build: `/factory:build` starts it, `next` opens a tab with an Implementer in a worktree of its own, the Implementer reports done, the script runs the checks itself, merges, and closes the tab. Failures only stop the Ticket and are shown. Deslop and review come later.

Only Herdr is faked in the tests. The stand-in made here serves all later Tickets.

**Blocked by:** 03 (Approve documents so that only the user's confirmation counts)

**Status:** ready-for-agent

- [ ] `next` does everything that is due, ends, and says what is under way. Run again with nothing new, it changes nothing
- [ ] The Build does not start without the three approvals, or while a repo's commands are not proven
- [ ] The Implementer's tab is named after its Ticket, takes no focus, and starts with pointers to the approved Spec, design and Ticket
- [ ] The Implementer's session has the plugin and the instructions of its repo, and nothing of the user's own setup
- [ ] A report is written to the Ticket's report folder and handed over by its path. It includes the choices the Implementer made alone. A report with uncommitted work is refused
- [ ] The Ticket is merged only after the script itself ran the repo's commands on the merged result and they passed
- [ ] The tab is closed after the merge, unless it holds a terminal the script did not start
- [ ] The status shows each Ticket's state and Step, its tab, what it waits for, and the choices made alone
- [ ] The user's Orchestrator session does not start implementers in any other way
- [ ] Tried once with a real Implementer on a tiny repo
- [ ] The README describes the commands and rules this Ticket adds

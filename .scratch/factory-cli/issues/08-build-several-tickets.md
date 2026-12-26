# 08: Build several Tickets in order and in parallel

**Spec:** `../spec.md`: Stories 30 and 44; Life of a Ticket

**What to build:** Tickets start when what they depend on is merged, up to three at once, over one or several repos. Each repo's integration branch takes them one at a time and always works.

**Blocked by:** 06 (Build one Ticket from start to merge)

**Status:** ready-for-agent

- [ ] A Ticket starts only when every Ticket it depends on is merged, also one in another repo
- [ ] At most three Tickets are under way, each counted from build to merge. The next one starts as soon as a place is free
- [ ] Two Tickets of the same repo never merge at the same time. Tickets of different repos can
- [ ] If the integration branch moved since a Ticket's checks, they run again on the new merged result before it merges
- [ ] Two `next` at once neither start a Ticket twice nor merge one twice
- [ ] A conflict leaves the integration branch as it was, and the status says which Ticket has it
- [ ] The README describes the commands and rules this Ticket adds

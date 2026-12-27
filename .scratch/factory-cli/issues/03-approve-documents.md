# 03: Approve documents so that only the user's confirmation counts

**Spec:** `../spec.md`: Stories 10, 16, 22 to 26, 28, 29 and 79; Tickets and Contracts; Approvals; Hooks

**What to build:** When init is done, a tab opens in the Feature folder with the workflow's own settings. There the user approves the Spec, the design and the breakdown, each through a prompt of Claude Code that no agent can answer. The script reads the Tickets and Contracts strictly before it accepts a breakdown.

The Ticket reader and the Contract rules come from the factory. Their test cases are rewritten for the script's command line.

**Blocked by:** 01 (Try the six assumptions for real), 02 (Set up a Feature with init)

**Status:** done

- [x] After init a tab is open in the Feature folder, in which the "ask" rule covers every command that stands for a decision of the user
- [x] Approving commits exactly the document that was shown, and records that commit
- [x] The design cannot be approved before the Spec, nor the breakdown before the design
- [x] A changed document needs its approval again, and so do the later ones that rest on it. Putting it back restores them
- [x] A Ticket the script cannot read is refused with a message that says how to write it. So are a cycle, an unknown repo and a repo that is read-only
- [x] The breakdown is refused for a name that is neither a Contract of the design nor a story of the Spec, for a Contract that nobody provides and the design does not call existing, for one that two Tickets provide, and for one used without depending on its provider
- [x] One command shows what is approved, what has lapsed, and why
- [x] The README describes the commands and rules this Ticket adds

## Comments

2026-12-27: Done. Tried for real: `open` made a focused tab in the right space, and a session there that ran `factory.ts 'approve' spec <fingerprint>` in auto mode was stopped by Claude Code's question. Nothing was approved before the answer, and after it exactly `docs/spec.md` was committed. The command `repo` became `confirm-repo`, because the rule for a decision matches its name anywhere in the line, and `report` would have been asked about too.

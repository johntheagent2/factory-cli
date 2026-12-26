# 01: Try the six assumptions for real

**Spec:** `../spec.md`: Further Notes, To confirm early

**What to build:** The design rests on six assumptions about Herdr and Claude Code that their documentation does not settle. Each is tried once with throwaway scripts and real sessions, so that a wrong one changes the Spec and not finished code. The scripts are not kept as part of the product.

Use small prompts on a cheap model, because the sessions use the user's Claude plan. Touch only tabs and terminals this trial opened.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] Each of the six assumptions has a yes or a no with what was run and what was seen, in a research note in the repo
- [ ] The note says exactly how a session is started so that it gets a tab in the right space, takes no focus, outlives the session that started it, and still reports to it
- [ ] The note says how a stopped agent looks from outside, and what happens to a tool call that was running when it was interrupted
- [ ] The note says whether the "ask" rule prompts for a command alone, in a longer line, and through each of the two shells
- [ ] Also tried: a session id chosen at launch can be resumed with its context after its tab was closed
- [ ] Where the answer is no, the Spec is changed to what works. A change to something the user decided is put to the user first
- [ ] Every tab, terminal and folder of the trial is gone afterwards

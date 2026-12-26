# 20: Write the user guide

**Spec:** `../spec.md`: The whole Spec

**What to build:** A guide with which somebody new to this can take a Feature from setup to a pull request using that page alone. It is set out like the user guide of the existing factory: prerequisites, how to set it up, how to use it step by step, and what to do when something goes wrong. The README keeps the exact rules and limits, and the guide links to it.

Its examples come from the real run in Ticket 19.

**Blocked by:** 19 (Real run on two sample repos with a broken Contract)

**Status:** ready-for-agent

- [ ] Prerequisites: Windows, Herdr, Node, git, Claude Code, and repos with a remote and a test command
- [ ] How to install the plugin, and how to see that it works. It says that no other skills or plugins are needed
- [ ] Every step in order from `/factory:init` to the pull request, each with what to type, what appears, and what the user is asked to approve
- [ ] How to answer a Blocker, and what approving an Amendment does
- [ ] How to watch and steer a tab, pause the Build, and carry on after closing the Orchestrator
- [ ] When something goes wrong: a stuck tab, tests that fail on the main branch, a lapsed approval, a Ticket the script refuses
- [ ] What it does not do, including no security review, and that the hooks are not a security boundary
- [ ] Every command and message in it was compared with what the script really prints
- [ ] It is run through the pinned `humanizer`, and the README links to it

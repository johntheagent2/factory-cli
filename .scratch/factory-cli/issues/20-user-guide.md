# 20: Install the plugin for good, and write the user guide

**Spec:** `../spec.md`: The whole Spec

**What to build:** A guide with which somebody new to this can take a Feature from setup to a pull request using that page alone. It is set out like the user guide of the existing factory: prerequisites, how to set it up, how to use it step by step, and what to do when something goes wrong. The README keeps the exact rules and limits, and the guide links to it.

Its examples come from what the script really prints in a Build on two sample repos, played without agents. The guide says that the whole workflow has not yet been run once with real agents, as Ticket 19 is put off.

The plugin can also be installed once for the user, as the spec says. Until now it only loads with `--plugin-dir`, for one session at a time. For that this repo becomes a marketplace of its own, with a `.claude-plugin/marketplace.json`.

**Blocked by:** 18 (Push what was approved, with the PR text)

**Status:** ready-for-agent

- [ ] Prerequisites: Windows, Herdr, Node, git, Claude Code, and repos with a remote and a test command
- [ ] The plugin is installed from this repo with Claude Code's own plugin commands, and its skills are then there in every new session without `--plugin-dir`
- [ ] After `npm run update-skills` or another change in this repo, the guide's way of updating brings it into the installed plugin
- [ ] Installing, updating and removing were tried in a throwaway Claude configuration. The user's own is changed only by the user
- [ ] A session outside a Feature folder gets the plugin's skills, and none of its hooks and rules
- [ ] The agents' sessions, which the script starts with `--plugin-dir`, have the plugin once and not twice when it is also installed
- [ ] How to install the plugin, and how to see that it works. It says that no other skills or plugins are needed
- [ ] Every step in order from `/factory:init` to the pull request, each with what to type, what appears, and what the user is asked to approve
- [ ] How to answer a Blocker, and what approving an Amendment does
- [ ] How to watch and steer a tab, pause the Build, and carry on after closing the Orchestrator
- [ ] When something goes wrong: a stuck tab, tests that fail on the main branch, a lapsed approval, a Ticket the script refuses
- [ ] What it does not do, including no security review, and that the hooks are not a security boundary
- [ ] Every command and message in it was compared with what the script really prints
- [ ] It is run through the pinned `humanizer`, and the README links to it

## Comments

2026-12-27: Installing the plugin was added here with the user's agreement. No Ticket had it.

2026-12-27: The user wants this before Ticket 19, which they put off. So the examples no longer come from that run, and Ticket 19 corrects the guide where it shows it to be wrong.

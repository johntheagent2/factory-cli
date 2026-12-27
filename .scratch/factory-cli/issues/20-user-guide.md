# 20: Install the plugin for good, and write the user guide

**Spec:** `../spec.md`: The whole Spec

**What to build:** A guide with which somebody new to this can take a Feature from setup to a pull request using that page alone. It is set out like the user guide of the existing factory: prerequisites, how to set it up, how to use it step by step, and what to do when something goes wrong. The README keeps the exact rules and limits, and the guide links to it.

Its examples come from what the script really prints in a Build on two sample repos, played without agents. The guide says that the whole workflow has not yet been run once with real agents, as Ticket 19 is put off.

The plugin can also be installed once for the user, as the spec says. Until now it only loads with `--plugin-dir`, for one session at a time. For that this repo becomes a marketplace of its own, with a `.claude-plugin/marketplace.json`.

**Blocked by:** 18 (Push what was approved, with the PR text)

**Status:** done

- [x] Prerequisites: Windows, Herdr, Node, git, Claude Code, and repos with a remote and a test command
- [x] The plugin is installed from this repo with Claude Code's own plugin commands, and its skills are then there in every new session without `--plugin-dir`
- [x] After `npm run update-skills` or another change in this repo, the guide's way of updating brings it into the installed plugin
- [x] Installing, updating and removing were tried in a throwaway Claude configuration. The user's own is changed only by the user
- [x] A session outside a Feature folder gets the plugin's skills, and none of its hooks and rules
- [x] The agents' sessions, which the script starts with `--plugin-dir`, have the plugin once and not twice when it is also installed
- [x] How to install the plugin, and how to see that it works. It says that no other skills or plugins are needed
- [x] Every step in order from `/factory:init` to the pull request, each with what to type, what appears, and what the user is asked to approve
- [x] How to answer a Blocker, and what approving an Amendment does
- [x] How to watch and steer a tab, pause the Build, and carry on after closing the Orchestrator
- [x] When something goes wrong: a stuck tab, tests that fail on the main branch, a lapsed approval, a Ticket the script refuses
- [x] What it does not do, including no security review, and that the hooks are not a security boundary
- [x] Every command and message in it was compared with what the script really prints
- [x] It is run through the pinned `humanizer`, and the README links to it

## Comments

2026-12-27: Installing the plugin was added here with the user's agreement. No Ticket had it.

2026-12-27: The user wants this before Ticket 19, which they put off. So the examples no longer come from that run, and Ticket 19 corrects the guide where it shows it to be wrong.

2026-12-27: Merged. Typecheck and all 857 tests pass on the merged code.

Installing, a change in the folder and removing were tried in an empty configuration, and the user's own did not change. The plugin is read from this folder and not from a copy, so it has whatever branch is checked out here. `npm run update-skills` was not run for it, as it changes files in the same folder. Whether `/factory:` is offered in a signed-in session of an installed plugin was not tried, as only the user changes their configuration: the start of a session lists the skills.

No skill said how the Spec is approved. `/factory:goldfish spec` now brings it up. Tried with a real session: it settled the findings, brought two decisions to the user, and asked for the approval without giving it.

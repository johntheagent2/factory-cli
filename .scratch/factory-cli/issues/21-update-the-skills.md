# 21: Update the plugin's skills from their originals

**Spec:** `../spec.md`: Story 81; Skills

**What to build:** The plugin's skills are copies, so an improvement by their authors does not arrive by itself. One command, run in this repo, finds out which originals changed, shows the user the differences, and brings the updates in without losing what was changed here. It is for the upkeep of the plugin and not a part of a Build.

**Blocked by:** 04 (Interview, Spec and Goldfish review)

**Status:** done

- [x] The command names each pinned skill whose original has changed since its recorded version, looking at all of the skill's files, and changes nothing by that alone
- [x] For each one the user sees what changed in the original
- [x] An update takes the new original, puts the changes made here back on top, and records the new version
- [x] Where the two clash, that skill is left as it was, and the user is shown both sides
- [x] For the Goldfish reviews it only says that the original changed, and shows how
- [x] An original that was moved, deleted or put under another licence is reported, and that skill is left as it was
- [x] The tests of the plugin's skills run on the result, also the one that no skill names something the plugin does not have
- [x] Nothing is committed before the user approves, and declining leaves everything as it was
- [x] A skill can be updated alone
- [x] An update that fails halfway, or has no network, leaves everything as it was
- [x] The tests use local repos as originals and need no network
- [x] The README says how to update, that a Build under way should be finished first, and how the installed plugin gets the result

## Comments

2026-12-27: Done. `npm run update-skills -- --check` was run against GitHub: all seven originals are unchanged. For ticket 20: the repo has no `.claude-plugin/marketplace.json` yet, so installing the plugin once for the user is not built. Only `--plugin-dir` works.

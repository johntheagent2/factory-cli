# 04: Interview, Spec and Goldfish review

**Spec:** `../spec.md`: Stories 11 to 15; Skills

**What to build:** In the Feature folder the user is interviewed, a Spec is written, and two Goldfish that never saw the conversation review it. The plugin carries its own copies of the skills this takes.

**Blocked by:** 02 (Set up a Feature with init)

**Status:** done

- [x] The plugin has pinned copies of the skills for the interview, the domain documents, research and the Spec, and each calls the pinned copy of another and not the user's
- [x] A file lists each skill's source, version, licence and what was changed. The licences are included
- [x] The copies are taken from the versions that are current when this Ticket is built, not from the older ones in the existing factory
- [x] What is changed in a skill is kept apart from the untouched original, so that an update can put it back on top (Ticket 21). A test checks that the original and the changes together give the skill that is used
- [x] The copies start from the latest version of each original. An unchanged original of each is kept apart from what the plugin changes in it, so that Ticket 21 can put the changes back on top of a newer one. A test checks that original and changes together give the skill in use
- [x] The Spec, the glossary and the decisions end up in the documents folder of the Feature
- [x] `/factory:goldfish` on the Spec runs the comprehension and the zoom-out review, each in a fresh read-only subagent that gets the document and not the conversation
- [x] The user is shown each finding with whether it was taken up, and the reason where it was not
- [x] Tried once by hand on a small made-up Feature, and the result is described in the Ticket's comments
- [x] None of the pinned skills this Ticket adds names a skill, agent or command that the plugin does not have, such as the setup command of the skills' author. A test checks this for every skill in the plugin
- [x] The README describes the commands and rules this Ticket adds

## Comments

2026-12-27: Done. Tried by hand with "due dates" for a small to-do program, in a live session with Sonnet.

- The interview asked seven questions in one round, each with a recommended answer and based on what the code does. It used the plugin's own `grilling` and `domain-modeling`.
- The glossary went to `docs/GLOSSARY.md` of the Feature folder, although the session was working in the clone by then. The clone was not touched. No decision was worth recording, so writing to `docs/adr/` was not seen.
- `to-spec` asked about the test seam and then wrote `docs/spec.md`.
- `goldfish` started both reviews at once, on Opus, each with nothing but the four paths. They read their instructions from the plugin without a prompt. There were five findings. Three asked for a decision nobody had made and were put to the user. All five were in the table, one taken up in part with the reason.
- `research` was not needed, so it is untried. It saves its notes where "the repo" keeps them, and that must not be a clone.

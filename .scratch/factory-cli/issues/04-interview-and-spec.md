# 04: Interview, Spec and Goldfish review

**Spec:** `../spec.md`: Stories 11 to 15; Skills

**What to build:** In the Feature folder the user is interviewed, a Spec is written, and two Goldfish that never saw the conversation review it. The plugin carries its own copies of the skills this takes.

**Blocked by:** 02 (Set up a Feature with init)

**Status:** ready-for-agent

- [ ] The plugin has pinned copies of the skills for the interview, the domain documents, research and the Spec, and each calls the pinned copy of another and not the user's
- [ ] A file lists each skill's source, version, licence and what was changed. The licences are included
- [ ] The Spec, the glossary and the decisions end up in the documents folder of the Feature
- [ ] `/factory:goldfish` on the Spec runs the comprehension and the zoom-out review, each in a fresh read-only subagent that gets the document and not the conversation
- [ ] The user is shown each finding with whether it was taken up, and the reason where it was not
- [ ] Tried once by hand on a small made-up Feature, and the result is described in the Ticket's comments
- [ ] None of the pinned skills this Ticket adds names a skill, agent or command that the plugin does not have, such as the setup command of the skills' author. A test checks this for every skill in the plugin
- [ ] The README describes the commands and rules this Ticket adds

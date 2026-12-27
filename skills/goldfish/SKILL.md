---
name: goldfish
description: Have fresh agents that never saw the conversation review the Spec, the design or the Tickets of a Feature, then settle each of their findings with the user told. Use when one of them has been written and before the user approves it.
argument-hint: "[spec | design | breakdown]"
---

# Goldfish review

Document: $ARGUMENTS

## 1. Find the document

| Document | In the Feature folder | Written by |
|---|---|---|
| Spec | `docs/spec.md` | `/factory:to-spec` |
| design | `docs/design.md`, with its diagrams in `docs/design/` | `/factory:design` |
| breakdown | the Tickets, `docs/issues/*.md` | `/factory:to-tickets` |

When none is named, take the breakdown if there are Tickets, else the design if there is one, else the Spec. For any other document, say that there is no review for it, and stop. If the named one, or one it rests on (the design rests on the Spec, the breakdown on both), is missing, say which skill writes it, and stop.

Done when you have the full paths of the document and of those it rests on.

## 2. Start the reviews

| Document | Review | Instructions |
|---|---|---|
| Spec | Comprehension | `${CLAUDE_PLUGIN_ROOT}/skills/spec-comprehension/SKILL.md` |
| Spec | Zoom out | `${CLAUDE_PLUGIN_ROOT}/skills/spec-zoom-out/SKILL.md` |
| design | Risks | `${CLAUDE_PLUGIN_ROOT}/skills/design-risks/SKILL.md` |
| breakdown | Readiness | `${CLAUDE_PLUGIN_ROOT}/skills/breakdown-readiness/SKILL.md` |

Start one fresh subagent for each review of the document with `subagent_type: "factory:goldfish"`, all in the same message so that they run at the same time.

**A Goldfish is given nothing of the conversation.** Its message is these lines filled in with full paths, and not one word more: no summary, no intent, nothing that was decided, nothing to look out for. What the document does not say for itself is what the review is there to find.

For the Spec:

```
Your review instructions: <path from the table>
Document to review: <path of the Spec>
Glossary: <path of docs/GLOSSARY.md, or "none">
Decisions: <path of docs/adr, or "none">
Clones of the repos: <path of each clone>
```

For the design:

```
Your review instructions: <path from the table>
Document to review: <path of docs/design.md>
Spec: <path of the Spec>
Glossary: <path of docs/GLOSSARY.md, or "none">
Decisions: <path of docs/adr, or "none">
Clones of the repos: <path of each clone>
```

For the breakdown:

```
Your review instructions: <path from the table>
Documents to review: <path of each Ticket>
Spec: <path of the Spec>
Design: <path of docs/design.md>
Glossary: <path of docs/GLOSSARY.md, or "none">
Decisions: <path of docs/adr, or "none">
Clones of the repos: <path of each clone>
```

The clones are the folders in the Feature folder that are git clones of the repos. `docs/` and `worktrees/` are not.

Done when every review has answered. If one fails, start it again the same way. Do not do its review yourself.

## 3. Settle every finding

Number the findings of all reviews through. Take each one in turn: change the document, or leave it and write down why. Check a finding against the documents and the clones before you act on it. When it takes a decision that the user has not made, ask them.

A finding about the design or the Tickets may show that an earlier document is wrong or silent. Changing an approved one makes its approval lapse, so ask the user first.

Done when every number has a change or a reason.

## 4. Show the user

Show one table with a row for every finding, also the ones that say the same twice:

| # | Review | Finding | Taken up | Why not |
|---|---|---|---|---|

Say for a review that had no findings that it had none. For the readiness review, also say for each Ticket whether it can be built without guessing, as it stands after your changes.

This does not approve anything. Approving is the user's own step.

The design and the breakdown are brought to the user by `/factory:design` and `/factory:to-tickets`, so their review ends here. The approval of the Spec is brought up by no other skill, so after the table of a Spec, go on. Every call of the script here looks like this, run inside the Feature folder:

```
node "${CLAUDE_PLUGIN_ROOT}/src/factory.ts" <command> ...
```

Run `status`. When it says `Spec: approved`, say that the Spec is approved as it is, and ask for nothing. Otherwise run `show spec`. When it lists why an approval would be refused, put each right and run it again until it lists nothing.

Then tell the user where the Spec is, and that they approve it by telling you to. Run `approve spec <fingerprint>`, with the fingerprint that `show spec` printed last, only when the user says so; Claude Code then asks them to confirm. If the Spec changes afterwards, run `show spec` again first. Once it is approved, `/factory:design` is next.

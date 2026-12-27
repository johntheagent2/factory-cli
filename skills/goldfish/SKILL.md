---
name: goldfish
description: Have fresh agents that never saw the conversation review the Spec of a Feature, then settle each of their findings with the user told. Use when the Spec has been written and before the user approves it.
argument-hint: <document>
---

# Goldfish review

Document: $ARGUMENTS

## 1. Find the document

The Spec, `docs/spec.md` of the Feature folder, is the only document that has reviews so far. It is meant when none is named. For the design, the Tickets or any other document, say that there is no review for it yet, and stop.

If there is no Spec, say that `/factory:to-spec` writes one, and stop.

Done when you have the full path of the Spec.

## 2. Start the two reviews

| Review | Instructions |
|---|---|
| Comprehension | `${CLAUDE_PLUGIN_ROOT}/skills/spec-comprehension/SKILL.md` |
| Zoom out | `${CLAUDE_PLUGIN_ROOT}/skills/spec-zoom-out/SKILL.md` |

Start one fresh subagent for each review with `subagent_type: "factory:goldfish"`, both in the same message so that they run at the same time.

**A Goldfish is given nothing of the conversation.** Its message is these lines filled in with full paths, and not one word more: no summary, no intent, nothing that was decided, nothing to look out for. What the Spec does not say for itself is what the review is there to find.

```
Your review instructions: <path from the table>
Document to review: <path of the Spec>
Glossary: <path of docs/GLOSSARY.md, or "none">
Clones of the repos: <path of each clone>
```

The clones are the folders in the Feature folder that are git clones of the repos. `docs/` and `worktrees/` are not.

Done when both have answered. If one fails, start it again the same way. Do not do its review yourself.

## 3. Settle every finding

Number the findings of both reviews through. Take each one in turn: change the Spec, or leave it and write down why. Check a finding against the Spec and the clones before you act on it. When it takes a decision that the user has not made, ask them.

Done when every number has a change or a reason.

## 4. Show the user

Show one table with a row for every finding, also the ones that say the same twice:

| # | Review | Finding | Taken up | Why not |
|---|---|---|---|---|

Say for a review that had no findings that it had none.

This does not approve the Spec. Approving is the user's own step.

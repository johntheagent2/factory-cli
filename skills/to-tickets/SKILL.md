---
name: to-tickets
description: Break a plan, spec, or the current conversation into a set of tracer-bullet tickets, each declaring its blocking edges, written as one file for each ticket in the Feature folder's docs/issues/.
disable-model-invocation: true
---

# To Tickets

Break a plan, spec, or conversation into a set of **tickets**: tracer-bullet vertical slices, each declaring the tickets that **block** it.

The issue tracker should have been provided to you. If not, tell the user to run `/factory:init`, which makes a Feature folder that says where the Tickets go.

The script of the plugin checks the Tickets. Every call of it here is `node "${CLAUDE_PLUGIN_ROOT}/src/factory.ts" <command>`, run inside the Feature folder.

## Process

### 1. Gather context

Run `status`. Unless it says `design: approved`, say so and stop. Read `docs/spec.md` and `docs/design.md`: the tickets build what the Spec asks for, with the Contracts and test seams of the design.

Work from whatever is already in the conversation context. If the user passes a reference (a spec path, an issue number or URL) as an argument, fetch it and read its full body and comments.

### 2. Explore the codebase (optional)

If you have not already explored the codebase, do so to understand the current state of the code. Ticket titles and descriptions should use the project's domain glossary vocabulary, and respect ADRs in the area you're touching.

Look for opportunities to prefactor the code to make the implementation easier. "Make the change easy, then make the easy change."

### 3. Draft vertical slices

Break the work into **tracer bullet** tickets.

<vertical-slice-rules>

- Each slice cuts a narrow but COMPLETE path through every layer (schema, API, UI, tests): vertical, NOT a horizontal slice of one layer
- A completed slice is demoable or verifiable on its own
- Each slice is sized to fit in a single fresh context window
- Any prefactoring should be done first
- Each slice changes one repo. A slice that crosses repos is one ticket for each repo, joined by a Contract of the design and a blocking edge

</vertical-slice-rules>

Give each ticket its **blocking edges**: the other tickets that must complete before it can start. A ticket with no blockers can start immediately.

**Wide refactors are the exception to vertical slicing.** A **wide refactor** is one mechanical change (rename a column, retype a shared symbol) whose **blast radius** fans across the whole codebase, so a single edit breaks thousands of call sites at once and no vertical slice can land green. Don't force it into a tracer bullet; sequence it as **expand–contract**. First expand: add the new form beside the old so nothing breaks. Then migrate the call sites over in batches sized by blast radius (per package, per directory), each batch its own ticket blocked by the expand, keeping CI green batch to batch because the old form still exists. Finally contract: delete the old form once no caller remains, in a ticket blocked by every migrate batch. When even the batches can't stay green alone, keep the sequence but let them share an integration branch that all block a final integrate-and-verify ticket; green is promised only there.

### 4. Quiz the user

Present the proposed breakdown as a numbered list. For each ticket, show:

- **Title**: short descriptive name
- **Blocked by**: which other tickets (if any) must complete first
- **What it delivers**: the end-to-end behaviour this ticket makes work

Ask the user:

- Does the granularity feel right? (too coarse / too fine)
- Are the blocking edges correct: does each ticket only depend on tickets that genuinely gate it?
- Should any tickets be merged or split further?

Iterate until the user approves the breakdown.

### 5. Publish the tickets to the configured tracker

Write one file for each ticket to `docs/issues/<NN>-<slug>.md` in the Feature folder, numbered from `01` in dependency order (blockers first), never a single combined file. The slug is lowercase letters and digits separated by single hyphens.

The script reads these four lines of each file, each of them one line:

- **Repo:** the folder name of the one repo the ticket changes, which may not be a repo that is only for reading.
- **Blocked by:** the numbers of the tickets that gate this one, such as `01, 02`, or `None`.
- **Provides:** the Contracts this ticket builds, or `None`.
- **Uses:** the Contracts it needs from others or from the code as it is, or `None`.

A name in `Provides` or `Uses` is a `###` heading under `## Contracts` in `docs/design.md`, or a story of the Spec, written `Story 4`. Every Contract that is used is provided by exactly one ticket, unless the design says that it exists already, and a ticket that uses one is blocked, directly or through others, by the ticket that provides it. Start no other line of a file with one of these four labels.

Two tickets, the first in `docs/issues/01-greet.md`:

```markdown
# 01: Greet a visitor

**Repo:** web
**Blocked by:** None
**Provides:** Greeter, Story 1
**Uses:** None

**What to build:** the page greets the visitor by name.

- [ ] A visitor who gives the name Ada reads "Hello, Ada"
```

and the second in `docs/issues/02-say-goodbye.md`:

```markdown
# 02: Say goodbye with the time

**Repo:** web
**Blocked by:** 01
**Provides:** None
**Uses:** Greeter, Clock, Story 2

**What to build:** on leaving, the visitor reads a goodbye with the time of day.

- [ ] A visitor who leaves in the evening reads "Good evening, Ada"
```

In a ticket, avoid specific file paths or code snippets: they go stale fast, and the definitions are in the design. Exception: if a prototype produced a snippet that encodes a decision more precisely than prose can (state machine, reducer, schema, type shape), inline it and note briefly that it came from a prototype. Trim to the decision-rich parts, not a working demo, just the important bits.

Do NOT close or modify any parent issue.

Then run `show breakdown`. When it lists why an approval would be refused, put each right and run it again. Done when it lists nothing.

### 6. Have the breakdown reviewed

Use the Skill tool with "factory:goldfish".
Its argument is the word breakdown. When its findings are settled, run `show breakdown` again and put right what it refuses.

Then tell the user that the breakdown is ready to read, and that they approve it by telling you to. Run `approve breakdown <fingerprint>`, with the fingerprint that `show` printed last, only when the user says so; Claude Code then asks them to confirm. If a ticket changes afterwards, run `show breakdown` again first.

---
name: design
description: Write the technical design of a Feature from its approved Spec - modules, test seams, diagrams, Contracts and breaking changes - have it reviewed, and bring it to the user to approve.
disable-model-invocation: true
---

# Design a Feature

Write `docs/design.md`, the design that the user judges before any Ticket is written. You change no repo: the clones are only read.

Every call of the script here looks like this, run inside the Feature folder:

```
node "${CLAUDE_PLUGIN_ROOT}/src/factory.ts" <command> ...
```

## 1. Check that the Spec is approved

Run `status`. Go on only when it says `Spec: approved`. Otherwise say what it says of the Spec, and that the user approves the Spec first, and stop.

## 2. Read

Read `docs/spec.md`, `docs/GLOSSARY.md` and `docs/adr/` if they are there, and in each clone the code that the Spec touches.

Done when you can say for each story of the Spec which code changes for it.

## 3. Design

Use the Skill tool with "factory:codebase-design", and look for deep modules: much behaviour behind a small interface, tested through that interface.

- The test seams agreed in the Spec are the design's. Ask the user about seams only when the design needs others than those.
- Prefer a design that breaks nobody and changes nothing for those who changed nothing.
- A decision that the user has not made and that changes what they get is theirs: ask, with the answer you recommend and why. Find facts in the clones yourself.

## 4. Write docs/design.md

In this shape:

````markdown
# Design: greeting a visitor

## Modules

- **Greeting** (new, in `web`): turns a name into the text shown. The page calls it.
- **Clock** (in `web`, as it is): tells the time of day.

## Test seams

Greeting is tested through `greet`, with a clock that the test sets.

## Diagrams

- [How a greeting is made](design/greeting.html)

## Contracts

### Greeter

~~~ts
/** The text shown to the visitor. Never throws: an empty name is greeted as "you". */
greet(name: string, clock: Clock): string
~~~

### Clock

Exists in: web, src/clock.ts

~~~ts
interface Clock {
  hour(): number; // 0 to 23
}
~~~

## Breaking changes

### Default Change: the greeting names the time of day

- **Why it is needed:** the Spec asks for it in story 2.
- **How users adapt:** nothing to do. A test that expects the old text is updated.
````

The script and the later steps read it, so hold to these:

- **A Contract** is every interface, schema or shared type that one Ticket will build and others use. Each is a `### Name` heading under `## Contracts`, followed by its definition in a code block, complete enough that two Implementers working apart fit together: types, errors, order and whatever else a caller must know. No other `###` heading goes in that section.
- **One that the code has already**, and that no Ticket has to build, also has the line `Exists in: <repo>, <file>` under its heading. The file must hold the name as written. Leave the line out for every other Contract.
- **`## Breaking changes`** lists each Breaking Change (someone who already uses a repo must change their code, settings or data to keep working) and each Default Change (someone who already uses it, and changed nothing, gets a different result), with why it is needed and how users adapt.
- Both sections must be there. Write `None` in one that has nothing to list.

## 5. Draw the diagrams

Use the Skill tool with "factory:archify". Draw what the user needs to judge the approach, usually how the modules connect and the one flow that matters most. Fewer is better.

`archify` leaves candidates, receipts and check results beside what it makes, and every file under `docs/design/` is part of what the user approves. So work in `.archify/<name>/` of the Feature folder, with a file `.archify/.gitignore` that holds `*`. When a diagram has passed, copy exactly two files to `docs/design/`: the page, `<name>.html`, and its source, `<name>.<type>.json`. Link each page under `## Diagrams`. After a change to a diagram, copy both again.

Done when `docs/design/` holds those two files of each diagram and nothing else.

## 6. Review the risks

Use the Skill tool with "factory:goldfish".
Its argument is the word design. Settle its findings as it says. Redraw a diagram that a change has made wrong.

## 7. Make it read well

Use the Skill tool with "factory:humanizer".
Give it the prose of `docs/design.md`. It changes how the prose reads and nothing else. These stay exactly as they are: every decision, each Contract's name and definition, every `Exists in:` line, every code block, and the headings `## Contracts`, `## Breaking changes` and `### <Contract>`.

Done when you have compared the result with what was there and these are unchanged.

## 8. Bring it to the user

Run `show design`. When it lists why an approval would be refused, put each right and run it again until it lists nothing.

Then tell the user where the design and its diagrams are, what is in its section on breaking changes, and that they approve it by telling you to. Run `approve design <fingerprint>`, with the fingerprint that `show design` printed last, only when the user says so; Claude Code then asks them to confirm. If the design or a diagram changes afterwards, run `show design` again first.

Once it is approved, `/factory:to-tickets` writes the Tickets.

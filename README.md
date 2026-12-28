# factory

A Claude Code plugin that takes a change from an idea to reviewed code, in the terminal. You are interviewed and approve a Spec, a design and the Tickets. Several Claude sessions then build the Tickets in parallel, each in a tab you can watch and type into. At the end you read one diff for each repo, and the plugin pushes what you approve to a branch and writes the text for the pull request.

For how to use it, please refer to the [user guide](docs/user-guide.md). For how it works and why, please refer to the [detailed design](docs/detailed-design.md).

![Each stage of a Feature ends with something you approve: the repos, the Spec, the design, the Tickets, the final diffs. A Blocker interrupts the Build until you settle it.](docs/diagrams/feature-flow.svg)

## What it is for

Coding agents are fast, but they say "done" when it is not, build on designs that turn out wrong, and forget what was agreed. This plugin leaves the judgement to agents and gives the exact work to a script:

- The script runs your repo's own commands on every Ticket, whatever the agent says.
- The agent that writes the code is never the one that reviews it.
- When the design turns out wrong, the Tickets it affects stop at once, the others go on, and you decide.
- Nothing is pushed before you approve it, and nothing is ever pushed to your main branch.
- The state is in a file, so you can close the session and carry on in a new one.

## Quick start

You need Windows, [Herdr](docs/user-guide.md#prerequisites), Node.js 22.18 or later, git, and Claude Code 2.1.295 or later.

```powershell
claude plugin marketplace add <this folder>
claude plugin install factory@factory-cli
```

Then start `claude` in a Herdr terminal and type:

```
/factory:init <name> <repo>...
```

## Status

The script has automated tests, with Herdr faked and the agents played by the tests. The whole workflow has not yet been run from start to end with real agents, so make your first Feature a small one. See the [current limitations](docs/detailed-design.md#current-limitations).

## Working on the plugin

```
npm install
npm run typecheck
npm test
```

[Maintaining the plugin](docs/detailed-design.md#maintaining-the-plugin) covers the tests and how to update the copied skills. Their sources and licences are in [`upstream/`](upstream/sources.json).

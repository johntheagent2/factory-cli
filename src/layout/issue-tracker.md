# Issue tracker: Local Markdown

The Spec and the Tickets of this Feature are markdown files in the `docs/` of the Feature folder, never in the repos.

## Conventions

- The Spec is `docs/spec.md`.
- The design is `docs/design.md`.
- Tickets are one file each at `docs/issues/<NN>-<slug>.md`, numbered from `01`, never a single combined tickets file.
- A Ticket changes one repo and has these lines. A repo that is only for reading cannot be named.
  - `**Repo:**` the folder name of the repo it changes
  - `**Blocked by:**` the Tickets it depends on
  - `**Provides:**` the Contracts it provides
  - `**Uses:**` the Contracts it uses
- A Contract is a heading in the design's section on Contracts. A name in `Provides` or `Uses` is one of those or a numbered story of the Spec.
- Comments and conversation history append to the bottom of the file under a `## Comments` heading.

## When a skill says "publish to the issue tracker"

Create a new file under `docs/` (creating the directory if needed).

## When a skill says "fetch the relevant ticket"

Read the file at the referenced path.

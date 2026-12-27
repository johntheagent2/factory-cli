# Domain Docs

How the engineering skills should consume the domain documentation when exploring the code.

## Before exploring, read these

- **`docs/GLOSSARY.md`** and **`docs/adr/`** in the Feature folder: the terms and decisions of this Feature.
- Each repo's own `GLOSSARY.md` (or `GLOSSARY-MAP.md`) and `docs/adr/`, if it has them.

If any of these files don't exist, **proceed silently**. Don't flag their absence; don't suggest creating them upfront.

## Where to write

A term or decision that comes up while this Feature is planned goes in the Feature folder's `docs/GLOSSARY.md` or `docs/adr/`, not in a repo.

## Use the glossary's vocabulary

When your output names a domain concept, use the term as the glossary defines it.

## Flag ADR conflicts

If your output contradicts an existing ADR, surface it explicitly rather than silently overriding it.

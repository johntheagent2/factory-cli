## Agent skills

### Issue tracker

Specs and tickets are local markdown files under `.scratch/<feature-slug>/`. See `docs/agents/issue-tracker.md`.

### Domain docs

Single-context: `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.

## Decisions

`docs/decisions.md` holds what the user settled before the spec. Read it before planning or changing the workflow.

## Checks

- Typecheck: `npm run typecheck`
- One test file: `npx vitest run test/<name>.test.ts`
- All tests: `npm test`

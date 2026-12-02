---
name: add-migration
description: How to change the Postgres schema in this repo. Use when a table, column or index owned by the dispatcher needs to change.
---

# Add a migration

Migrations are forward only. The migrator refuses to run when a recorded migration was edited or
renumbered (`MIGRATION_HISTORY_MISMATCH`), so a shipped migration is never touched.

## Steps

1. Add `src/infrastructure/postgres/migrations/NNNN-short-name.ts` with the next version number.
   It exports a `Migration`: `version`, `name` and `statements(context)`. Use `0001-init.ts` as
   the model. Identifiers go through `qualified` and `quoteIdent` from `../sql.js`.
2. Append it to `MIGRATIONS` in `src/infrastructure/postgres/migrations/index.ts`.
   `PostgresDependencyCheck` reads the highest version from that list, so a process started
   against an older schema exits with code 3 instead of failing on its first query.
3. Update the row mapping and the adapter that reads the new shape. The in-memory adapter of the
   same port changes in the same piece of work.
4. Add the behaviour to the port's contract suite in `test/contracts`. Both adapters must pass it.

## Write it so a deploy can roll back the image

The previous image keeps running while the migration applies, and may come back if the release is
rolled back. So:

- Expand first. Add columns as nullable or with a default. Add tables and indexes.
- Contract later. Drop or tighten only in a later release, once no running image reads the old
  shape.
- Never rename in place. Add, copy, switch readers, then drop.

## The source table is not ours

The catalog table (`id`, provider, endpoint, body) belongs to someone else. Migrations do not
alter it. The only object created on it is the slot expression index, built `CONCURRENTLY` by
`ensureSlotIndex` after the versioned migrations release their lock.

## Verify

```sh
pnpm gate
pnpm stack:up
pnpm test:integration
pnpm stack:down
```

`test/integration/postgres-migrate.spec.ts` covers the migrator and
`test/integration/postgres-contracts.spec.ts` runs the contract suites against the new schema.

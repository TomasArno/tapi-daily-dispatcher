---
name: verify-change
description: Checks to run before calling a change done in this repo. Use after any edit under src/, tools/ or test/, and before reporting results or committing.
---

# Verify a change

A change is done when the checks below ran and their real output is in the report. A check that
was skipped is reported as skipped, with the reason.

## Always

1. `pnpm gate` runs lint, format check, typecheck, unit and contract tests, and the build. It must
   be green.
2. `pnpm simulate` must end with `RESULT ok: every invariant held`.

## Refactors

A refactor must leave the simulator output byte for byte the same. Save it before starting and
compare after:

```sh
pnpm -s simulate > /tmp/simulate-before.txt
# ...refactor...
pnpm -s simulate > /tmp/simulate-after.txt
diff /tmp/simulate-before.txt /tmp/simulate-after.txt
```

An extra `await` changes how the simulated workers interleave, so the figures move even when the
logic is the same. If the diff is not empty and the change was meant to be a refactor, the extra
suspension point is the first thing to look for.

A behaviour change may move the figures. Say so in the report and explain which figures moved.

## When adapters, migrations or entrypoints change

These need Docker:

```sh
pnpm stack:up
pnpm test:integration
pnpm test:e2e
pnpm stack:down
```

The contract suites in `test/contracts` run against the in-memory adapters in `pnpm test` and
against Postgres and ElasticMQ in `pnpm test:integration`. A port change is verified only when
both ran.

## Before reporting

- Read the diff once as a reviewer. Look for bare literals in logic, a `switch` without all cases,
  a `Date.now()` outside `src/infrastructure`, and a log line that could carry a record body or an
  API response.
- If `package.json` dependencies or scripts changed, say it in the report.
- Docs under `docs/` describe behaviour. If behaviour changed, the spec and the affected ADR
  change in the same piece of work.

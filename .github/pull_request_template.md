## What

<!-- One or two sentences: what changes. -->

## Why

<!-- The problem or requirement. Link the spec section, ADR or rule (I1–I6, R1–R58) it touches. -->

## How to verify

<!-- Commands and what they should print. -->

- [ ] `pnpm gate` is green
- [ ] `pnpm simulate` prints `RESULT ok: every invariant held` (and the same `calls` unless the change is meant to alter behaviour)
- [ ] `pnpm test:integration` and `pnpm test:e2e` pass if an adapter, the schema or a process changed

## Checklist

- [ ] A changed invariant, state, error or port is reflected in `docs/especificacion.md`
- [ ] A new decision has an ADR, or an existing ADR is updated
- [ ] No record body, API response or secret is logged; errors are logged with `describeError` (R57)
- [ ] New metrics are in the `METRIC` catalog with bounded tags (R56)
- [ ] `package.json` dependencies or scripts changed: said so above

# tapi-daily-dispatcher

Daily dispatcher: one API call per catalog record per business day, spread across the day,
never two in-flight calls to the same provider, with retry classification.

This repo is the answer to a take-home challenge from tapi. The original brief is below
(imported, in Spanish). Its evaluation criteria are a design deliverable: architecture diagram,
justification of decisions, development lifecycle and development plan. `docs/diseno.md` maps
each requirement and criterion to where it is answered.

@docs/enunciado.md

Read before changing anything:

- `docs/especificacion.md` — the spec. Invariants I1–I6, state machine, error table, use cases, ports.
- `docs/reglas-de-arquitectura.md` — rules R1–R58. Lint enforces R1–R3, R11, R17, R51; `test/unit/file-layout.spec.ts` enforces R52; types enforce R56.

## Commands

- `pnpm gate` — lint, format check, typecheck, unit tests, build. Must be green before you call anything done.
- `pnpm test` — unit + contract tests against in-memory adapters. No Docker needed.
- `pnpm stack:up` then `pnpm test:integration` — Postgres + ElasticMQ adapters.
- `pnpm test:e2e` — full flow.
- `pnpm simulate`, `pnpm feasibility` — deterministic simulator and capacity calculator.

## Rules that are easy to break

- Domain (`src/*/domain`) and application (`src/*/application`) import nothing from npm, Node or outer layers.
- Cross-slice imports go through the slice's `index.ts` only.
- Relative imports end in `.js`. Type-only imports use `import type`.
- No `Date.now()` / `Math.random()` outside `src/infrastructure`: use the `Clock` and `Random` ports.
- Expected failures are values (discriminated unions), not exceptions. Every `switch` on a union is exhaustive.
- Persist over the state you read: `ExecutionStore.save` is conditional on `version`.
- Never log record bodies or API responses.
- Log a caught error with `...describeError(error)` (R57), never `error.message` or `error.stack` raw. API answers come only from the `PROBLEMS` catalog; an unknown error answers `INTERNAL_ERROR` and its detail goes to the log.
- Metric names come from `METRIC` and tags from `METRIC_TAG` (R56). Do not emit what SQS already publishes (queue depth, message age, DLQ).
- No `vi.mock` on repo modules: use the in-memory adapters.
- One role per file (R52): types in `*.types.ts`, constants in `*.constants.ts`, Zod schemas in `*.schemas.ts`, pure helpers in `*.utils.ts`, each inside the module's `types/`, `constants/`, `schemas/` or `utils/` folder, which holds nothing else (project-wide constants in `src/shared/kernel/constants/`); other files hold only functions and classes. Ports keep their names. Barrels re-export moved names.
- Every function, method, class and port signature gets an English JSDoc summary that says what and why, not the name again (R51). No types in JSDoc tags.
- Declarative first (R53): `map`/`filter`/`reduce`, named predicates, lookup tables. Keep `for...of` when the order of `await`s is the point.
- No bare literals in logic (R54): discriminants, statuses, reasons, header names, media types, HTTP methods and status codes are UPPER_SNAKE `as const` objects in `*.constants.ts`, and types derive from them. No TypeScript `enum`.
- Thrown errors are `AppError` with an `ERROR_CODE` (R55): `ERROR_CATALOG` in `src/shared/kernel` gives the category and words the message. No `throw new Error('...')`. The ops API uses its own `PROBLEMS` catalog.
- Do not edit `package.json` dependencies or scripts without saying so in your report.
- Code, comments, commit messages in English. Docs under `docs/` in Spanish.
- Commits: Conventional Commits, no AI attribution, no co-author trailers. Do not commit unless asked.

## Looks like a bug, is not

- The planner never creates executions. An execution is born when a worker starts attempt 1.
- A `hold` stops every later message of that provider. That is the point: the provider is paused or busy.
- A parked execution keeps its attempt number. Its re-send carries `nextAttemptAt` in the dedup key so the FIFO window does not drop it.
- An interrupted attempt consumes an attempt; a parked one does not.
- A 401/403 is retryable at provider scope: it pauses the provider instead of failing every record.
- The retry pump enqueues before it marks. A duplicate is harmless; a lost retry is not.
- On redelivery the lease checked is the one of the provider the open attempt called, not the message's.
- An `expired` execution can have zero attempts. "Missing" in the day report means never planned or lost.
- `completionRate` is `null` when nothing was expected, never 1.

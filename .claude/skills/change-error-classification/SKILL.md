---
name: change-error-classification
description: How to add or change a row of the error classification table (which outcomes retry, at record or provider scope, and what they do to provider health). Use when a status code, timeout or network outcome needs different handling.
---

# Change the error classification

`classifyOutcome` in `src/dispatch/domain/classify-outcome.ts` is the only place that decides what
an outcome means. Adapters translate what happened into a `CallOutcome` and decide nothing.

## Questions to answer first

1. Does the outcome speak about the record or about the provider? A 429 or a 401 is about the
   provider: retrying the next record is insisting.
2. Can the call still be running on the other side? If the answer is "maybe" (a timeout, a gateway
   502 or 504), the provider needs a cooldown before the next call, or two calls overlap and I1
   breaks from the provider's point of view.
3. Is the outcome deterministic for this record? If asking again returns the same answer, it is
   not retryable.

## Files that change together

| What                   | Where                                                                                |
| ---------------------- | ------------------------------------------------------------------------------------ |
| The row                | `src/dispatch/domain/constants/classify-outcome.constants.ts`                        |
| The decision           | `src/dispatch/domain/classify-outcome.ts`                                            |
| Effect on the provider | `src/dispatch/domain/provider-health.ts`, only when a new kind of effect is needed   |
| One test per row       | `src/dispatch/domain/classify-outcome.spec.ts`                                       |
| The documented table   | `docs/especificacion.md` section 5, the "Error classification" table in `README.md`  |
| The reasoning          | `docs/adr/0006-clasificacion-de-errores-con-alcance.md` when the rule itself changes |

## Rules

- Status codes and outcome kinds come from the constants. No numeric literal in the decision.
- Every `switch` stays exhaustive. A new `CallOutcome` kind must fail the typecheck until it is
  handled.
- An unknown status retries. It never ends in `failed`.
- A new row gets its own test, named after the outcome.

## Verify

Run `pnpm gate` and `pnpm simulate`. The `chaos` preset mixes timeouts, 429, 401 and 5xx answers,
so a classification change usually moves its figures. Report which ones moved.

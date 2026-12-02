---
name: add-port-adapter
description: How to add a port or change one, with its in-memory adapter, its real adapter and the contract suite both must pass. Use when application code needs something new from the outside world.
---

# Add or change a port

Application code depends on ports. Every port has an in-memory adapter and a contract suite, and
the real adapter passes the same suite. That is what lets the unit tests and the simulator stand
in for Postgres and SQS.

## Steps

1. Declare the port in the slice that uses it, under `application/ports/`. Ports shared by every
   slice live in `src/shared/kernel`. The signature gets an English JSDoc that says what the
   operation guarantees: conditional writes, idempotency, ordering.
2. Expected failures are part of the return type as a discriminated union. A port does not throw
   for something the caller must handle, such as a lost optimistic write.
3. Write the contract in `test/contracts/<port>.contract.ts`: a function that receives a factory
   and registers the tests. Cover the guarantees from step 1, the concurrency case included.
4. Add the in-memory adapter under `src/infrastructure/in-memory` and run the contract against it
   from `test/contracts/in-memory.spec.ts`.
5. Add the real adapter under `src/infrastructure/postgres` or `src/infrastructure/sqs` and run
   the same contract from `test/integration/postgres-contracts.spec.ts` or
   `test/integration/sqs-contracts.spec.ts`.
6. Wire it in `src/entrypoints/composition`. Nothing else constructs adapters.
7. Export new public names from the slice's `index.ts`. Other slices import only from there.

## What the contract must pin down

- Writes over state that was read are conditional on `version`, and the loser gets a value back.
- Calling an operation twice with the same input leaves the same state (I6).
- Time comes from the `Clock` port. A contract never sleeps.

## Do not

- Use `vi.mock` on a repo module. Use the in-memory adapter.
- Let the in-memory adapter be more permissive than the real one. If SQS or Postgres rejects
  something, the in-memory adapter rejects it too, and the contract has the test.

## Verify

`pnpm gate`, then `pnpm stack:up`, `pnpm test:integration`, `pnpm stack:down`.

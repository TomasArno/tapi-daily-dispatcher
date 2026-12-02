---
name: check-invariants
description: Review a change to dispatch, planning, reconciliation or their adapters against invariants I1 to I6. Use before finishing any change that touches leases, the execution state machine, the queue, the planner mark or the day close.
---

# Check a change against the invariants

The invariants are defined in `docs/especificacion.md` section 3. Read them there before starting.
The work here is to try to break each one with a concrete sequence of events. A finding counts
only when the sequence can be written down.

## Sequences to try

For every invariant the change could touch, walk through these:

- **Redelivery.** The same message arrives again while the first delivery is still calling the
  API, after it finished, and after the worker died halfway.
- **Frozen worker.** The process stops between two awaits for longer than the lease, then resumes
  with its old view of the world.
- **Crash between two writes.** The call succeeded and the save did not happen. The save happened
  and the ack did not.
- **Two of everything.** Two planners on the same tick. Two workers on the same provider. The
  retry pump and a redelivery on the same execution.
- **Edges of the day.** A call that starts seconds before the close. A retry due after the close.
  A planner that starts at noon with no mark.
- **Catalog changes.** A record added after its slot, removed before its slot, or moved to another
  provider with an attempt open.
- **A provider that never answers.** Does the backlog of that provider delay any other provider?

## Things that look like bugs and are decisions

`CLAUDE.md` lists them under "Looks like a bug, is not". Check the list before reporting. If a
change makes one of them false, the list and the spec change too.

## Use the simulator

`pnpm simulate` runs the `chaos` preset with seed 1 and checks I1 to I6 on every step. Other
presets are in `tools/simulator/constants/scenario.constants.ts`:

```sh
pnpm simulate -- --preset crashes
pnpm simulate -- --preset duplicates
pnpm simulate -- --preset outage
pnpm simulate -- --preset hot-provider
pnpm simulate -- --preset known-limit-freeze
```

`known-limit-freeze` is expected to violate I1. It documents the limit of a lease without a
fencing token. If a change makes it pass, the scenario stopped testing what it claims.

A checker that cannot fail proves nothing. `tools/simulator/simulation.spec.ts` breaks one barrier
at a time and expects the matching invariant to go red. A new barrier gets the same treatment.

## Report

For each invariant: the sequences tried, whether they hold, and the test or preset that covers
them. A sequence that is not covered by any test is a gap, even when the code handles it.

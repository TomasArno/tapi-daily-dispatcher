import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { DispatchPolicy } from '../../src/dispatch/index.js';
import type { InvariantResult } from '../../tools/simulator/types/checkers.types.js';
import { runScenario } from '../../tools/simulator/run.js';
import type { ScenarioOutcome } from '../../tools/simulator/types/run.types.js';
import {
  DEFAULT_PROFILE,
  NO_FAULTS,
  NO_SABOTAGE,
} from '../../tools/simulator/constants/scenario.constants.js';
import { findPreset, scenarioJson } from '../../tools/simulator/scenario.js';
import type {
  Faults,
  InvariantId,
  OutcomeMix,
  Scenario,
  Skew,
} from '../../tools/simulator/types/scenario.types.js';

/**
 * I1–I6 over generated scenarios: small catalogs, random fault mixes, random seeds, random (valid)
 * policies. Every case is a full simulated business day of the real use cases. On failure the
 * message carries the scenario as JSON: `pnpm simulate -- --preset steady --scenario '<json>'`
 * (or `--scenario-file`) replays it exactly.
 */

/** Raise for a deeper search, e.g. SIM_PROPERTY_RUNS=500 pnpm test invariants-simulated. */
const RUNS = Number(process.env['SIM_PROPERTY_RUNS'] ?? 30);

const BASE = findPreset('steady');

if (BASE === undefined) throw new Error('steady preset missing');

const STEADY: Scenario = BASE;

const probability = (...values: number[]) => fc.constantFrom(...values);

const mixArb: fc.Arbitrary<OutcomeMix> = fc.record({
  success: fc.integer({ min: 50, max: 100 }),
  badRequest: fc.integer({ min: 0, max: 5 }),
  unauthorized: fc.integer({ min: 0, max: 2 }),
  throttled: fc.integer({ min: 0, max: 5 }),
  serverError: fc.integer({ min: 0, max: 15 }),
  unavailable: fc.integer({ min: 0, max: 5 }),
  hang: fc.integer({ min: 0, max: 3 }),
  networkError: fc.integer({ min: 0, max: 5 }),
});

const skewArb: fc.Arbitrary<Skew> = fc.oneof(
  fc.constant<Skew>({ kind: 'uniform' }),
  fc
    .double({ min: 0.5, max: 1.6, noNaN: true })
    .map((exponent): Skew => ({ kind: 'zipf', exponent })),
);

/** Valid policies only: timeout + 5 s ≤ lease ≤ visibility, timeout < downstream, stuckAfter ≥ lease. */
const policyArb: fc.Arbitrary<Partial<DispatchPolicy>> = fc
  .record({
    requestTimeoutMs: fc.constantFrom(10_000, 30_000),
    leaseExtra: fc.constantFrom(5_000, 15_000),
    visibilityExtra: fc.constantFrom(0, 60_000, 135_000),
    maxAttempts: fc.integer({ min: 1, max: 6 }),
    retryBaseDelayMs: fc.constantFrom(5_000, 30_000),
    breakerFailureThreshold: fc.integer({ min: 1, max: 5 }),
    maxHoldsPerMessage: fc.integer({ min: 1, max: 4 }),
  })
  .map(({ requestTimeoutMs, leaseExtra, visibilityExtra, ...rest }) => {
    const leaseTtlMs = requestTimeoutMs + leaseExtra;

    return {
      ...rest,
      requestTimeoutMs,
      downstreamMaxDurationMs: 2 * requestTimeoutMs,
      leaseTtlMs,
      queueVisibilityTimeoutMs: leaseTtlMs + visibilityExtra,
    };
  });

const windowArb = fc.record({
  day: fc.constant(0),
  startMinute: fc.integer({ min: 0, max: 1_400 }),
  durationMinutes: fc.integer({ min: 5, max: 240 }),
});

const faultsArb: fc.Arbitrary<Faults> = fc
  .record({
    crashBeforeCall: probability(0, 0, 0.05, 0.2),
    crashDuringCall: probability(0, 0, 0.05, 0.2),
    crashAfterAnswer: probability(0, 0, 0.05, 0.2),
    visibilityExpiry: probability(0, 0.1, 0.3),
    duplicateDelivery: probability(0, 0.1, 0.3),
    duplicateTicks: probability(0, 0.3),
    planners: fc.integer({ min: 1, max: 3 }),
    pumpTwice: fc.boolean(),
    plannerDown: fc.array(windowArb, { maxLength: 1 }),
    outages: fc.array(
      fc.record({
        day: fc.constant(0),
        provider: fc.integer({ min: 0, max: 3 }),
        startMinute: fc.integer({ min: 0, max: 1_400 }),
        durationMinutes: fc.integer({ min: 5, max: 240 }),
        mode: fc.constantFrom('unavailable' as const, 'network_error' as const, 'hang' as const),
      }),
      { maxLength: 2 },
    ),
    throttles: fc.array(
      fc.record({
        day: fc.constant(0),
        provider: fc.integer({ min: 0, max: 3 }),
        startMinute: fc.integer({ min: 0, max: 1_400 }),
        durationMinutes: fc.integer({ min: 5, max: 240 }),
        probability: probability(0.5, 1),
        retryAfterMs: fc.constantFrom(10_000, 120_000),
      }),
      { maxLength: 1 },
    ),
    deleteRecords: fc.array(
      fc.record({
        day: fc.constant(0),
        minute: fc.integer({ min: 0, max: 1_439 }),
        count: fc.integer({ min: 1, max: 5 }),
      }),
      { maxLength: 2 },
    ),
    moveRecords: fc.array(
      fc.record({
        day: fc.constant(0),
        minute: fc.integer({ min: 0, max: 1_439 }),
        count: fc.integer({ min: 1, max: 5 }),
      }),
      { maxLength: 2 },
    ),
    rolloverBacklog: fc.option(
      fc.record({
        minutesBeforeEnd: fc.integer({ min: 5, max: 120 }),
        minutesAfterStart: fc.constant(0),
      }),
      { nil: null },
    ),
    storeLatency: fc.option(
      fc.integer({ min: 1, max: 40 }).map((maxMs) => ({ minMs: 0, maxMs })),
      { nil: null },
    ),
  })
  .map((faults): Faults => ({ ...NO_FAULTS, ...faults }));

const scenarioArb: fc.Arbitrary<Scenario> = fc
  .record({
    seed: fc.integer({ min: 1, max: 2_000_000_000 }),
    records: fc.integer({ min: 10, max: 60 }),
    providers: fc.integer({ min: 1, max: 4 }),
    skew: skewArb,
    workers: fc.integer({ min: 1, max: 4 }),
    workerLanes: fc.integer({ min: 1, max: 5 }),
    plannerTickMs: fc.constantFrom(15_000, 30_000, 60_000),
    mix: mixArb,
    policy: policyArb,
    faults: faultsArb,
  })
  .map(({ mix, ...rest }): Scenario => ({
    ...STEADY,
    ...rest,
    name: 'generated',
    description: 'generated by invariants-simulated.spec.ts',
    profile: { ...DEFAULT_PROFILE, mix },
    sabotage: NO_SABOTAGE,
    expect: { violated: [], tolerated: [] },
  }));

function assertInvariants(outcome: ScenarioOutcome): void {
  const failed = outcome.invariants.filter(
    (invariant: InvariantResult) => invariant.status === 'fail',
  );

  if (failed.length === 0 && outcome.verdict.crashedTasks === 0) return;

  const details = failed
    .map(
      (invariant) => `${invariant.id} ${invariant.title}\n    ${invariant.samples.join('\n    ')}`,
    )
    .join('\n');

  throw new Error(
    `invariants violated (${failed.map((i) => i.id).join(', ') || 'a simulated process threw'})\n` +
      `${details}\n${outcome.result.taskFailures.map((f) => f.error).join('\n')}\n` +
      `replay: pnpm simulate -- --preset steady --scenario '${scenarioJson(outcome.scenario)}'`,
  );
}

const checked = (outcome: ScenarioOutcome, id: InvariantId): string =>
  outcome.invariants.find((invariant) => invariant.id === id)?.status ?? 'missing';

describe('I1–I6 over generated simulated days', () => {
  it('hold for random sizes, policies, outcome mixes and fault mixes', async () => {
    await fc.assert(
      fc.asyncProperty(scenarioArb, async (scenario) => {
        assertInvariants(await runScenario(scenario));
      }),
      { numRuns: RUNS, endOnFailure: true },
    );
  }, 600_000);

  it('duplicated messages and ticks never change the final state (I6, compared run)', async () => {
    const keyedMix = fc.record({
      success: fc.integer({ min: 60, max: 100 }),
      badRequest: fc.integer({ min: 0, max: 5 }),
      unauthorized: fc.constant(0),
      throttled: fc.integer({ min: 0, max: 5 }),
      serverError: fc.integer({ min: 0, max: 20 }),
      unavailable: fc.integer({ min: 0, max: 5 }),
      hang: fc.constant(0),
      networkError: fc.integer({ min: 0, max: 5 }),
    });
    const duplicationOnly = fc
      .record({
        base: scenarioArb,
        mix: keyedMix,
        visibilityExpiry: probability(0.1, 0.3),
        duplicateDelivery: probability(0.1, 0.3),
        duplicateTicks: probability(0, 0.5),
        planners: fc.integer({ min: 1, max: 3 }),
        pumpTwice: fc.boolean(),
      })
      .map(({ base, mix, ...duplication }): Scenario => ({
        ...base,
        profile: { ...base.profile, mix },
        faults: { ...NO_FAULTS, storeLatency: base.faults.storeLatency, ...duplication },
      }));

    await fc.assert(
      fc.asyncProperty(duplicationOnly, async (scenario) => {
        const outcome = await runScenario(scenario);

        expect(checked(outcome, 'I6')).not.toBe('not_applicable');
        assertInvariants(outcome);
      }),
      { numRuns: Math.max(1, Math.round(RUNS / 3)), endOnFailure: true },
    );
  }, 600_000);
});

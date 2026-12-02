import {
  checkI1,
  checkI2,
  checkI3,
  checkI4,
  checkI5,
  compareFinalStates,
  finalStates,
  notApplicable,
} from './checkers.js';
import { CHECK_STATUS } from './constants/checkers.constants.js';
import type { InvariantResult } from './types/checkers.types.js';
import { I6_TOLERANCE_MS } from './constants/run.constants.js';
import type { ScenarioOutcome, Verdict } from './types/run.types.js';
import { hasDuplication, timingDependentFaults, withoutDuplication } from './scenario.js';
import type { InvariantId, Scenario } from './types/scenario.types.js';
import { simulate } from './simulation.js';
import type { SimulationResult } from './types/simulation.types.js';

/**
 * Runs the six checkers over a simulation. I6 compares against the baseline run, or is reported
 * as not applicable with `i6Note` when there is none.
 */
export function checkInvariants(
  result: SimulationResult,
  baseline: SimulationResult | null,
  i6Note: string | null,
): InvariantResult[] {
  const { observations, calendar, policy, dates } = result;
  const { calls, saves, reconciles, latest } = observations;
  const i6 =
    baseline === null
      ? notApplicable('I6', i6Note ?? 'no duplication fault injected')
      : compareFinalStates(
          finalStates(baseline.observations.saves, baseline.observations.calls, baseline.calendar),
          finalStates(saves, calls, calendar),
          I6_TOLERANCE_MS,
        );

  return [
    checkI1(calls),
    checkI2(saves),
    checkI3(calls, saves, policy.maxAttempts),
    checkI4(calls, calendar),
    checkI5(dates, reconciles, saves, latest, policy.leaseTtlMs),
    i6,
  ];
}

/** Compares what failed with what the scenario expects to fail, and counts crashed tasks. */
export function judge(
  scenario: Scenario,
  invariants: readonly InvariantResult[],
  crashedTasks: number,
): Verdict {
  const failed = new Set(invariants.filter((i) => i.status === CHECK_STATUS.FAIL).map((i) => i.id));
  const allowed = new Set<InvariantId>([...scenario.expect.violated, ...scenario.expect.tolerated]);
  const unexpected = [...failed].filter((id) => !allowed.has(id));
  const notDemonstrated = scenario.expect.violated.filter((id) => !failed.has(id));

  return {
    ok: unexpected.length === 0 && notDemonstrated.length === 0 && crashedTasks === 0,
    unexpected,
    notDemonstrated,
    crashedTasks,
  };
}

/**
 * Simulates the scenario and checks I1–I6. When it duplicates messages or ticks, the same seed is
 * also run without duplication and the final states are compared (I6), unless timing-dependent
 * faults make that comparison meaningless, which the result says.
 */
export async function runScenario(scenario: Scenario): Promise<ScenarioOutcome> {
  const result = await simulate(scenario);
  const { baseline, note } = await baselineRun(scenario);
  const invariants = checkInvariants(result, baseline, note);
  const crashed =
    result.taskFailures.length + (baseline === null ? 0 : baseline.taskFailures.length);

  return { scenario, result, baseline, invariants, verdict: judge(scenario, invariants, crashed) };
}

/**
 * The same seed without duplication, for I6; none when the scenario duplicates nothing or when
 * timing-dependent faults make the comparison noise (then `note` says why).
 */
async function baselineRun(
  scenario: Scenario,
): Promise<{ baseline: SimulationResult | null; note: string | null }> {
  if (!hasDuplication(scenario.faults)) return { baseline: null, note: null };

  const noise = timingDependentFaults(scenario);

  if (noise.length > 0) {
    return {
      baseline: null,
      note: `not compared: timing-dependent faults (${noise.join(', ')}) would make it noise`,
    };
  }

  return { baseline: await simulate(withoutDuplication(scenario)), note: null };
}

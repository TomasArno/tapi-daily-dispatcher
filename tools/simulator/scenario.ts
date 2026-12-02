import { DISTRIBUTION_FIELDS, PRESETS } from './constants/scenario.constants.js';
import type { Faults, Scenario } from './types/scenario.types.js';
import { isDistributionKind, isPlainObject, isSkewKind } from './utils/scenario.utils.js';
import { SKEW_KIND } from '../../src/shared/kernel/index.js';

/**
 * Looks a preset up by its `--preset` name.
 *
 * @returns The preset, or `undefined` when no preset has that name.
 */
export function findPreset(name: string): Scenario | undefined {
  return PRESETS.find((candidate) => candidate.name === name);
}

/** True when the scenario re-sends or re-delivers anything: I6 needs a comparison run. */
export function hasDuplication(faults: Faults): boolean {
  return (
    faults.visibilityExpiry > 0 ||
    faults.duplicateDelivery > 0 ||
    faults.duplicateTicks > 0 ||
    faults.planners > 1 ||
    faults.pumpTwice
  );
}

/** The same scenario with every duplication fault switched off: the baseline run of I6. */
export function withoutDuplication(scenario: Scenario): Scenario {
  return {
    ...scenario,
    faults: {
      ...scenario.faults,
      visibilityExpiry: 0,
      duplicateDelivery: 0,
      duplicateTicks: 0,
      planners: 1,
      pumpTwice: false,
    },
  };
}

/**
 * Faults whose effect depends on *when* things happen. With them, a duplicated message shifts
 * timing and can legitimately change an outcome, so the I6 comparison would be noise.
 *
 * @returns One reason per kind of timing-dependent fault present; empty when none is.
 */
export function timingDependentFaults(scenario: Scenario): string[] {
  const f = scenario.faults;
  const { mix } = scenario.profile;
  const reasons: readonly [boolean, string][] = [
    [f.crashBeforeCall > 0 || f.crashDuringCall > 0 || f.crashAfterAnswer > 0, 'crashes'],
    [f.outages.length > 0 || f.rolloverBacklog !== null, 'outages'],
    [f.throttles.length > 0, 'throttle windows'],
    [f.plannerDown.length > 0, 'planner down'],
    [f.deleteRecords.length > 0 || f.moveRecords.length > 0, 'catalog changes'],
    [f.freeze !== null, 'freeze'],
    [mix.hang > 0 || mix.unauthorized > 0, 'hang / 401 answers (time-based pauses)'],
  ];

  return reasons.filter(([present]) => present).map(([, reason]) => reason);
}

/** A latency distribution read from JSON: known kind, non-negative numeric fields. */
function distributionProblem(dist: unknown): string | null {
  if (dist === undefined) return null;
  if (!isPlainObject(dist)) return 'must be an object';

  const kind = dist['kind'];
  const fields = isDistributionKind(kind) ? DISTRIBUTION_FIELDS[kind] : null;

  if (fields === null) return 'kind must be fixed, uniform or lognormal';

  const valid = fields.every((field) => {
    const value = dist[field];

    return typeof value === 'number' && value >= 0;
  });

  return valid ? null : `${String(kind)} needs non-negative ${fields.join(', ')}`;
}

/** The problem with an integer field that must be at least 1, as a list of zero or one. */
function positiveIntProblem(name: string, value: number): string[] {
  return Number.isInteger(value) && value >= 1 ? [] : [`${name} must be a positive integer`];
}

/** The problem with a probability field that must lie in [0, 1], as a list of zero or one. */
function probabilityProblem(name: string, value: number): string[] {
  return value >= 0 && value <= 1 ? [] : [`faults.${name} must be in [0, 1]`];
}

/**
 * Range checks over a scenario.
 *
 * @returns The problems found, in a stable order; empty when the scenario is usable.
 */
export function validateScenario(scenario: Scenario): string[] {
  const { faults, skew } = scenario;
  const positiveInts: readonly [string, number][] = [
    ['days', scenario.days],
    ['records', scenario.records],
    ['providers', scenario.providers],
    ['workers', scenario.workers],
    ['workerMaxMessages', scenario.workerMaxMessages],
    ['plannerTickMs', scenario.plannerTickMs],
    ['plannerPageSize', scenario.plannerPageSize],
    ['faults.planners', faults.planners],
  ];
  const distributions: readonly [string, unknown][] = [
    ['profile.stage1', scenario.profile.stage1],
    ['profile.stage2', scenario.profile.stage2],
    ...scenario.providerOverrides.flatMap((o): [string, unknown][] => [
      [`providerOverrides[${o.provider}].stage1`, o.profile.stage1],
      [`providerOverrides[${o.provider}].stage2`, o.profile.stage2],
    ]),
  ];
  const probabilities: readonly [string, number][] = [
    ['crashBeforeCall', faults.crashBeforeCall],
    ['crashDuringCall', faults.crashDuringCall],
    ['crashAfterAnswer', faults.crashAfterAnswer],
    ['visibilityExpiry', faults.visibilityExpiry],
    ['duplicateDelivery', faults.duplicateDelivery],
    ['duplicateTicks', faults.duplicateTicks],
  ];

  return [
    ...positiveInts.flatMap(([name, value]) => positiveIntProblem(name, value)),
    ...(Number.isInteger(scenario.seed) ? [] : ['seed must be an integer']),
    ...(scenario.providers > scenario.records ? ['providers must be ≤ records'] : []),
    ...(/^\d{4}-\d{2}-\d{2}$/.test(scenario.startDate) ? [] : ['startDate must be YYYY-MM-DD']),
    ...(scenario.latencySpread < 1 ? ['latencySpread must be ≥ 1'] : []),
    ...(skew.kind === SKEW_KIND.ZIPF && !(skew.exponent >= 0) ? ['skew.exponent must be ≥ 0'] : []),
    ...distributions.flatMap(([name, dist]) => {
      const problem = distributionProblem(dist);

      return problem === null ? [] : [`${name}: ${problem}`];
    }),
    ...(!isSkewKind(skew.kind) ? ['skew.kind must be uniform or zipf'] : []),
    ...probabilities.flatMap(([name, value]) => probabilityProblem(name, value)),
  ];
}

/**
 * Deep-merges a JSON override onto a scenario. Every key must exist in the base with the same
 * JSON type (objects merge, arrays and scalars replace; `null` fields accept an object), which
 * is what makes the final cast sound. Returns the problems instead when the shape is wrong.
 */
export function mergeScenario(
  base: Scenario,
  override: unknown,
): { ok: true; scenario: Scenario } | { ok: false; problems: string[] } {
  const problems: string[] = [];

  /** Merges `patch` onto `target`, recording shape problems under the dotted `path`. */
  const merge = (target: unknown, patch: unknown, path: string): unknown => {
    if (patch === undefined) return target;

    // A different variant of a tagged union (latency distribution, skew) replaces the object.
    if (
      isPlainObject(target) &&
      isPlainObject(patch) &&
      'kind' in patch &&
      patch['kind'] !== target['kind']
    ) {
      return patch;
    }

    if (isPlainObject(target) && isPlainObject(patch)) {
      const out: Record<string, unknown> = { ...target };

      for (const [key, value] of Object.entries(patch)) {
        if (!(key in target)) {
          problems.push(`unknown field ${path}${key}`);
          continue;
        }

        out[key] = merge(target[key], value, `${path}${key}.`);
      }

      return out;
    }

    if (target === null || patch === null) return patch;

    // Partial records (policy) accept new keys of known type.
    if (Array.isArray(target) !== Array.isArray(patch) || typeof target !== typeof patch) {
      problems.push(`field ${path.slice(0, -1)} has the wrong type`);

      return target;
    }

    return patch;
  };

  const policyOverride = isPlainObject(override) ? override['policy'] : undefined;
  const rest = isPlainObject(override) ? { ...override, policy: undefined } : override;

  if (!isPlainObject(rest)) return { ok: false, problems: ['scenario override must be an object'] };

  const merged = merge(base, rest, '');

  if (!isPlainObject(merged))
    return { ok: false, problems: ['scenario override must be an object'] };

  const policy: Record<string, unknown> = { ...base.policy };

  if (policyOverride !== undefined) {
    if (!isPlainObject(policyOverride)) problems.push('policy must be an object');
    else
      for (const [key, value] of Object.entries(policyOverride)) {
        if (typeof value !== 'number') problems.push(`policy.${key} must be a number`);
        else policy[key] = value;
      }
  }

  if (problems.length > 0) return { ok: false, problems };

  // The cast is safe because `merged` and `policy` were checked above (isPlainObject, number-typed policy fields);
  // validateScenario below checks the full shape before the scenario is used.
  const scenario = { ...merged, policy } as Scenario;
  const invalid = validateScenario(scenario);

  return invalid.length > 0 ? { ok: false, problems: invalid } : { ok: true, scenario };
}

/** The scenario as JSON, for `--scenario` replay. */
export function scenarioJson(scenario: Scenario): string {
  return JSON.stringify(scenario);
}

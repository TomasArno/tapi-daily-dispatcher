import type { InvariantId } from '../types/scenario.types.js';

/** One-line statement of each invariant, as printed in the report. */
export const TITLES: Record<InvariantId, string> = {
  I1: 'no two in-flight calls to one provider (API side)',
  I2: 'one execution per (record, date), one terminal result, never reopened',
  I3: 'attempts consecutive, each after the previous ended, ≤ maxAttempts',
  I4: 'no call starts at or after the deadline of its date',
  I5: 'every record terminal or reported by ReconcileDay',
  I6: 'duplicated messages / ticks do not change the final state',
};

/** How many violations a checker keeps as readable samples. */
export const MAX_SAMPLES = 5;

export const CHECK_STATUS = {
  PASS: 'pass',
  FAIL: 'fail',
  NOT_APPLICABLE: 'not_applicable',
} as const;

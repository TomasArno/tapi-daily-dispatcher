import type { CapacityOptions } from '../types/capacity.types.js';

/** How a provider's load compares with its single lane. */
export const CAPACITY_VERDICT = {
  FITS: 'fits',
  TIGHT: 'tight',
  DOES_NOT_FIT: 'does_not_fit',
} as const;

export const SECONDS_PER_DAY = 86_400;

/** z-score of the 95th percentile of a normal distribution. */
export const Z95 = 1.6448536269514722;

/**
 * Time a provider's lane stays busy per call beyond the API itself. The lane is taken from the
 * moment a worker receives the message until it deletes it: lease acquire, execution and health
 * reads, the save that starts the attempt, then the result and health saves, the lease release and
 * the delete. That is seven or eight round trips to Postgres and SQS in the same region, at 10 to
 * 15 ms each.
 */
export const DEFAULT_OVERHEAD_MS = 100;

/** Model defaults: 70% utilisation target, 100 ms of overhead per call, one call per record. */
export const DEFAULT_OPTIONS: CapacityOptions = {
  utilisationTarget: 0.7,
  overheadMs: DEFAULT_OVERHEAD_MS,
  callsPerRecord: 1,
  daySeconds: SECONDS_PER_DAY,
};

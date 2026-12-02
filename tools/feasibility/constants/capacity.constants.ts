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

/** Model defaults: 70% utilisation target, no overhead, one call per record. */
export const DEFAULT_OPTIONS: CapacityOptions = {
  utilisationTarget: 0.7,
  overheadMs: 0,
  callsPerRecord: 1,
  daySeconds: SECONDS_PER_DAY,
};

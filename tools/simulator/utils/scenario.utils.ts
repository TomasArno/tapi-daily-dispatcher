import type { LatencyDistribution } from '../types/rng.types.js';
import { DISTRIBUTION_KIND } from '../constants/rng.constants.js';
import type { Skew } from '../types/scenario.types.js';
import { SKEW_KIND } from '../../../src/shared/kernel/index.js';

/** Narrows parsed JSON to a non-array object so its keys can be walked safely. */
export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** True when the value names one of the latency distribution shapes. */
export function isDistributionKind(value: unknown): value is LatencyDistribution['kind'] {
  return Object.values<unknown>(DISTRIBUTION_KIND).includes(value);
}

/** True when the value names one of the ways records are spread over providers. */
export function isSkewKind(value: unknown): value is Skew['kind'] {
  return Object.values<unknown>(SKEW_KIND).includes(value);
}

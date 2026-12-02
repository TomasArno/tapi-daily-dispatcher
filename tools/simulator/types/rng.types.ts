import type { DISTRIBUTION_KIND } from '../constants/rng.constants.js';

/** How long one stage of an API call takes, as a distribution over milliseconds. */
export type LatencyDistribution =
  | { readonly kind: typeof DISTRIBUTION_KIND.FIXED; readonly ms: number }
  | {
      readonly kind: typeof DISTRIBUTION_KIND.UNIFORM;
      readonly minMs: number;
      readonly maxMs: number;
    }
  | {
      readonly kind: typeof DISTRIBUTION_KIND.LOGNORMAL;
      readonly medianMs: number;
      readonly sigma: number;
    };

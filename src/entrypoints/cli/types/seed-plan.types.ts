import type { SKEW_KIND } from '../../../shared/kernel/index.js';

/** How rows are spread over providers: evenly, or with Zipf weight 1/r^s on rank r. */
export type Skew =
  | { readonly kind: typeof SKEW_KIND.UNIFORM }
  | { readonly kind: typeof SKEW_KIND.ZIPF; readonly s: number };

/** One row of the source table `queries`. */
export interface SeedRow {
  readonly id: number;
  readonly provider: string;
  readonly endpoint: string;
  readonly body: string;
}

/** What to generate: how many rows, over which providers, with which weights. */
export interface SeedPlan {
  readonly records: number;
  readonly providers: readonly string[];
  readonly weights: readonly number[];
  readonly seed: number;
  /** First id to use; ids are consecutive from here. */
  readonly firstId?: number;
}

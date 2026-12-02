import type { CAPACITY_VERDICT } from '../constants/capacity.constants.js';
import type { SKEW_KIND } from '../../../src/shared/kernel/index.js';

/** Records of one provider and how long its calls take. */
export interface ProviderLoad {
  readonly provider: string;
  readonly records: number;
  readonly p50LatencyMs: number;
  /** Equal to p50 (or absent) means no spread, so the mean is the p50. */
  readonly p95LatencyMs: number;
}

/** The knobs of the capacity model. */
export interface CapacityOptions {
  /** Share of the day a provider may be busy and still count as fitting (default 0.7). */
  readonly utilisationTarget: number;
  /** Fixed cost per call outside the API (queue receive, DB reads and writes), in ms. */
  readonly overheadMs: number;
  /** Calls per record per day: 1 plus the expected retries (default 1). */
  readonly callsPerRecord: number;
  /** Length of the business day, in seconds. */
  readonly daySeconds: number;
}

/** How a provider's load compares with its single lane. */
export type Verdict = (typeof CAPACITY_VERDICT)[keyof typeof CAPACITY_VERDICT];

/** The capacity figures of one provider. */
export interface ProviderAssessment {
  readonly provider: string;
  readonly records: number;
  readonly meanLatencyMs: number;
  /** Seconds of the day the provider's single lane is busy. */
  readonly requiredSeconds: number;
  /** requiredSeconds / day. Above 1 the day's calls cannot all happen. */
  readonly utilisation: number;
  /** fits ≤ target < tight ≤ 1 < does_not_fit. */
  readonly verdict: Verdict;
  /** Smallest per-provider concurrency that brings utilisation down to the target. */
  readonly minConcurrency: number;
  /** Records this provider can take at concurrency 1 within the target. */
  readonly capacityRecords: number;
}

/** The capacity figures of every provider plus their totals. */
export interface Assessment {
  readonly options: CapacityOptions;
  readonly providers: readonly ProviderAssessment[];
  readonly totals: {
    readonly providers: number;
    readonly records: number;
    readonly requiredSeconds: number;
    /** Calls per second averaged over the day. */
    readonly averageRps: number;
    /** Every provider busy at once with one call each, which is Σ 1 / mean call time. */
    readonly peakRps: number;
    readonly fits: number;
    readonly tight: number;
    readonly doesNotFit: number;
    readonly maxUtilisation: number;
    /** Σ of the minimum concurrency of every provider (what the system would have to run). */
    readonly totalMinConcurrency: number;
  };
}

/** How the records of a generated catalog are spread across providers. */
export type Skew =
  | { readonly kind: typeof SKEW_KIND.UNIFORM }
  | { readonly kind: typeof SKEW_KIND.ZIPF; readonly exponent: number };

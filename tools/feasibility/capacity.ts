import { CAPACITY_VERDICT, DEFAULT_OPTIONS, Z95 } from './constants/capacity.constants.js';
import type {
  Assessment,
  CapacityOptions,
  ProviderAssessment,
  ProviderLoad,
  Skew,
  Verdict,
} from './types/capacity.types.js';
import { SKEW_KIND } from '../../src/shared/kernel/index.js';

/**
 * Capacity of the constraint that actually limits this system, which is one in-flight call per provider.
 * A provider with K records and mean call time L seconds is busy K × L seconds a day, which must
 * fit in 86 400 s, with head room (the utilisation target) for retries, jitter, pauses and the
 * per-message overhead of queue and database round trips.
 */

/**
 * Mean of a lognormal distribution from its median and 95th percentile. Latency is right-skewed,
 * and the mean (not the median) is what fills the day.
 */
export function meanLatencyMs(p50: number, p95: number): number {
  if (!(p50 > 0)) return Math.max(0, p50);
  if (!(p95 > p50)) return p50;

  const sigma = Math.log(p95 / p50) / Z95;

  return p50 * Math.exp((sigma * sigma) / 2);
}

/** Classifies a utilisation against the target as fits, tight (still under 1) or does not fit. */
export function verdictOf(utilisation: number, target: number): Verdict {
  if (utilisation <= target) return CAPACITY_VERDICT.FITS;
  if (utilisation <= 1) return CAPACITY_VERDICT.TIGHT;

  return CAPACITY_VERDICT.DOES_NOT_FIT;
}

/** Computes how long one provider's single lane is busy in the day and what that implies. */
export function assessProvider(load: ProviderLoad, options: CapacityOptions): ProviderAssessment {
  const meanMs = meanLatencyMs(load.p50LatencyMs, load.p95LatencyMs);
  const perCallSeconds = (meanMs + options.overheadMs) / 1000;
  const requiredSeconds = load.records * options.callsPerRecord * perCallSeconds;
  const utilisation = requiredSeconds / options.daySeconds;
  const budget = options.daySeconds * options.utilisationTarget;

  return {
    provider: load.provider,
    records: load.records,
    meanLatencyMs: meanMs,
    requiredSeconds,
    utilisation,
    verdict: verdictOf(utilisation, options.utilisationTarget),
    minConcurrency: Math.max(1, Math.ceil(requiredSeconds / budget - 1e-9)),
    capacityRecords:
      perCallSeconds === 0
        ? Number.POSITIVE_INFINITY
        : Math.floor(budget / (perCallSeconds * options.callsPerRecord) + 1e-9),
  };
}

/** Assesses every provider, most loaded first (ties by name), and adds up the totals. */
export function assess(
  loads: readonly ProviderLoad[],
  options: CapacityOptions = DEFAULT_OPTIONS,
): Assessment {
  const providers = loads
    .map((load) => assessProvider(load, options))
    .sort((a, b) => b.utilisation - a.utilisation || (a.provider < b.provider ? -1 : 1));
  /** How many providers got this verdict. */
  const count = (verdict: Verdict): number => providers.filter((p) => p.verdict === verdict).length;
  const records = providers.reduce((sum, p) => sum + p.records, 0);

  return {
    options,
    providers,
    totals: {
      providers: providers.length,
      records,
      requiredSeconds: providers.reduce((sum, p) => sum + p.requiredSeconds, 0),
      averageRps: (records * options.callsPerRecord) / options.daySeconds,
      peakRps: providers.reduce((sum, p) => {
        const perCallMs = p.meanLatencyMs + options.overheadMs;

        return p.records === 0 || perCallMs <= 0 ? sum : sum + 1000 / perCallMs;
      }, 0),
      fits: count(CAPACITY_VERDICT.FITS),
      tight: count(CAPACITY_VERDICT.TIGHT),
      doesNotFit: count(CAPACITY_VERDICT.DOES_NOT_FIT),
      maxUtilisation: providers.reduce((max, p) => Math.max(max, p.utilisation), 0),
      totalMinConcurrency: providers.reduce((sum, p) => sum + p.minConcurrency, 0),
    },
  };
}

/** The same providers with N times the records (rounded). */
export function scaleLoads(loads: readonly ProviderLoad[], factor: number): ProviderLoad[] {
  return loads.map((load) => ({ ...load, records: Math.round(load.records * factor) }));
}

/** Reads `uniform` or `zipf:<exponent>`; returns null when the text is neither. */
export function parseSkew(raw: string): Skew | null {
  if (raw === SKEW_KIND.UNIFORM) return { kind: SKEW_KIND.UNIFORM };

  const match = /^zipf:(\d+(?:\.\d+)?)$/.exec(raw);

  return match?.[1] === undefined ? null : { kind: SKEW_KIND.ZIPF, exponent: Number(match[1]) };
}

/**
 * Splits `records` across `providers` by the skew (largest remainder, so the counts are exact);
 * provider 1 is the largest.
 */
export function generateLoads(input: {
  readonly records: number;
  readonly providers: number;
  readonly skew: Skew;
  readonly p50LatencyMs: number;
  readonly p95LatencyMs: number;
}): ProviderLoad[] {
  const weights = Array.from({ length: input.providers }, (_, i) =>
    input.skew.kind === SKEW_KIND.ZIPF ? 1 / (i + 1) ** input.skew.exponent : 1,
  );
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const exact = weights.map((weight) => (weight / total) * input.records);
  const floors = exact.map(Math.floor);
  const left = input.records - floors.reduce((sum, count) => sum + count, 0);
  const byLargestRemainder = exact
    .map((value, index) => ({ index, remainder: value - Math.floor(value) }))
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  const extra = new Set(byLargestRemainder.slice(0, Math.max(0, left)).map(({ index }) => index));
  const width = String(input.providers).length;

  return floors.map((floor, index) => ({
    provider: `provider-${String(index + 1).padStart(width, '0')}`,
    records: floor + (extra.has(index) ? 1 : 0),
    p50LatencyMs: input.p50LatencyMs,
    p95LatencyMs: input.p95LatencyMs,
  }));
}

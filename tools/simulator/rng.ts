import { SeededRandom } from '../../src/infrastructure/in-memory/index.js';
import { DISTRIBUTION_KIND } from './constants/rng.constants.js';
import type { LatencyDistribution } from './types/rng.types.js';

/**
 * Returns the same number for the same (seed, key), however many other draws happened before. API outcomes and keyed faults use it, so two runs of one seed that
 * differ only in duplicated messages see the same answers for the same (execution, attempt).
 * The I6 comparison depends on it.
 */
export function hash32(seed: number, ...parts: readonly (string | number)[]): number {
  let hash = 0x811c9dc5 ^ (seed >>> 0);
  const text = parts.join('\u0001');

  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }

  // murmur3 finaliser. It spreads FNV's weak low bits.
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85ebca6b);
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0xc2b2ae35);
  hash ^= hash >>> 16;

  return hash >>> 0;
}

/** Uniform in [0, 1) for the key. */
export function hash01(seed: number, ...parts: readonly (string | number)[]): number {
  return hash32(seed, ...parts) / 4_294_967_296;
}

/** An independent sequential stream per purpose, derived from the scenario seed. */
export function streamOf(seed: number, purpose: string): SeededRandom {
  return new SeededRandom(hash32(seed, 'stream', purpose));
}

/** Inverse-transform / Box–Muller sampling from two uniforms in [0, 1). */
export function sampleLatency(dist: LatencyDistribution, u1: number, u2: number): number {
  switch (dist.kind) {
    case DISTRIBUTION_KIND.FIXED:
      return dist.ms;
    case DISTRIBUTION_KIND.UNIFORM:
      return Math.round(dist.minMs + u1 * (dist.maxMs - dist.minMs));

    case DISTRIBUTION_KIND.LOGNORMAL: {
      const normal = Math.sqrt(-2 * Math.log(1 - u1)) * Math.cos(2 * Math.PI * u2);

      return Math.round(dist.medianMs * Math.exp(dist.sigma * normal));
    }
  }
}

/** Index picked by `u` from non-negative weights (falls back to the last index). */
export function pickWeighted(weights: readonly number[], u: number): number {
  const total = weights.reduce((sum, weight) => sum + Math.max(0, weight), 0);

  if (total <= 0) return 0;

  let threshold = u * total;

  for (let i = 0; i < weights.length; i++) {
    threshold -= Math.max(0, weights[i] ?? 0);
    if (threshold < 0) return i;
  }

  return weights.length - 1;
}

/**
 * Splits `total` into `buckets` integer shares proportional to `weights` (largest remainder), so
 * the per-provider record counts are exact and deterministic.
 */
export function apportion(total: number, weights: readonly number[]): number[] {
  const sum = weights.reduce((acc, weight) => acc + weight, 0);

  if (sum <= 0 || weights.length === 0) return weights.map(() => 0);

  const exact = weights.map((weight) => (weight / sum) * total);
  const shares = exact.map(Math.floor);
  let left = total - shares.reduce((acc, share) => acc + share, 0);
  const order = exact
    .map((value, index) => ({ index, remainder: value - Math.floor(value) }))
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index);

  for (const { index } of order) {
    if (left <= 0) break;

    shares[index] = (shares[index] ?? 0) + 1;
    left -= 1;
  }

  return shares;
}

/** Zipf weights 1 / rank^exponent for ranks 1..count. A few providers get most of the records. */
export function zipfWeights(count: number, exponent: number): number[] {
  return Array.from({ length: count }, (_, i) => 1 / (i + 1) ** exponent);
}

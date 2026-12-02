import { describe, expect, it } from 'vitest';
import type { RetryPolicyConfig } from './types/retry-policy.types.js';
import { nextAttemptAt, retryDelayMs } from './retry-policy.js';

const config: RetryPolicyConfig = {
  retryBaseDelayMs: 1_000,
  retryMinDelayMs: 100,
  retryMaxDelayMs: 10_000,
};
const ALMOST_ONE = 0.999_999;

describe('RetryPolicy', () => {
  it('draws the delay uniformly below base × 2^(attempt−1) (full jitter)', () => {
    expect(retryDelayMs(config, 1, 0.5)).toBe(500);
    expect(retryDelayMs(config, 2, 0.5)).toBe(1_000);
    expect(retryDelayMs(config, 3, 0.5)).toBe(2_000);
  });

  it('never exceeds the exponential ceiling for the attempt', () => {
    expect(retryDelayMs(config, 1, ALMOST_ONE)).toBeLessThan(1_000);
    expect(retryDelayMs(config, 3, ALMOST_ONE)).toBeLessThan(4_000);
  });

  it('caps the ceiling at retryMaxDelayMs', () => {
    expect(retryDelayMs(config, 20, ALMOST_ONE)).toBeLessThan(10_000);
    expect(retryDelayMs(config, 20, 0.5)).toBe(5_000);
  });

  it('applies the retryMinDelayMs floor', () => {
    expect(retryDelayMs(config, 1, 0)).toBe(100);
    expect(retryDelayMs(config, 1, 0.05)).toBe(100);
  });

  it('schedules the next attempt at now + delay', () => {
    expect(
      nextAttemptAt(config, { attempt: 1, now: 50_000, providerBlockedUntil: null }, 0.5),
    ).toBe(50_500);
  });

  it('never schedules before the provider pause ends', () => {
    expect(
      nextAttemptAt(config, { attempt: 1, now: 50_000, providerBlockedUntil: 80_000 }, 0.5),
    ).toBe(80_000);
  });

  it('ignores a provider pause that already ended', () => {
    expect(
      nextAttemptAt(config, { attempt: 1, now: 50_000, providerBlockedUntil: 10_000 }, 0.5),
    ).toBe(50_500);
  });
});

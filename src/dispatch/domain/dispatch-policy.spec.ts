import { describe, expect, it } from 'vitest';
import { DEFAULT_DISPATCH_POLICY } from './constants/dispatch-policy.constants.js';
import { validateDispatchPolicy } from './dispatch-policy.js';

describe('validateDispatchPolicy', () => {
  it('accepts the documented defaults', () => {
    expect(validateDispatchPolicy(DEFAULT_DISPATCH_POLICY)).toEqual({
      ok: true,
      value: DEFAULT_DISPATCH_POLICY,
    });
  });

  it('rejects a lease shorter than the request timeout plus the margin (R22)', () => {
    const result = validateDispatchPolicy({
      ...DEFAULT_DISPATCH_POLICY,
      requestTimeoutMs: 30_000,
      leaseTtlMs: 34_999,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.join()).toMatch(/leaseTtlMs/);
  });

  it('rejects a visibility timeout shorter than the lease (R22)', () => {
    const result = validateDispatchPolicy({
      ...DEFAULT_DISPATCH_POLICY,
      leaseTtlMs: 45_000,
      queueVisibilityTimeoutMs: 44_999,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.join()).toMatch(/queueVisibilityTimeoutMs/);
  });

  it('accepts a visibility timeout equal to the lease', () => {
    const result = validateDispatchPolicy({
      ...DEFAULT_DISPATCH_POLICY,
      leaseTtlMs: 45_000,
      queueVisibilityTimeoutMs: 45_000,
    });

    expect(result.ok).toBe(true);
  });

  it.each([30_000, 29_999])('rejects a downstream duration of %i with a 30 s timeout', (ms) => {
    const result = validateDispatchPolicy({
      ...DEFAULT_DISPATCH_POLICY,
      requestTimeoutMs: 30_000,
      downstreamMaxDurationMs: ms,
    });

    expect(result).toEqual({
      ok: false,
      error: ['downstreamMaxDurationMs must be > requestTimeoutMs'],
    });
  });

  it('rejects declaring an attempt stuck before its lease could have expired', () => {
    const result = validateDispatchPolicy({ ...DEFAULT_DISPATCH_POLICY, stuckAfterMs: 1_000 });

    expect(result.ok).toBe(false);
  });

  it('rejects inconsistent retry and breaker bounds and non-positive values', () => {
    const result = validateDispatchPolicy({
      ...DEFAULT_DISPATCH_POLICY,
      retryMinDelayMs: 10,
      retryMaxDelayMs: 5,
      breakerBaseOpenMs: 10,
      breakerMaxOpenMs: 5,
      maxAttempts: 0,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.length).toBeGreaterThanOrEqual(3);
  });
});

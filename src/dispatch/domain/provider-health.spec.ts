import { describe, expect, it } from 'vitest';
import { toProviderId } from '../../shared/kernel/index.js';
import type { HealthPolicy, ProviderHealth } from './types/provider-health.types.js';
import {
  applyCallEffect,
  applyInterruptedCall,
  initialProviderHealth,
  interruptedCallEnd,
  isProviderPaused,
} from './provider-health.js';

const policy: HealthPolicy = {
  breakerFailureThreshold: 3,
  breakerBaseOpenMs: 1_000,
  breakerMaxOpenMs: 10_000,
  throttleBasePauseMs: 2_000,
  throttleMaxPauseMs: 20_000,
  downstreamMaxDurationMs: 30_000,
};
const provider = toProviderId('acme');
const fresh = initialProviderHealth(provider);
const failure = { kind: 'record_failure', cooldown: false } as const;
const at = (now: number, callStartedAt = now) => ({ now, callStartedAt });

function fail(health: ProviderHealth, times: number, now: number): ProviderHealth {
  let current = health;

  for (let i = 0; i < times; i++) current = applyCallEffect(current, failure, at(now), policy);

  return current;
}

describe('ProviderHealth breaker', () => {
  it('starts closed and unpaused at version 0', () => {
    expect(fresh).toEqual({
      provider,
      consecutiveFailures: 0,
      trips: 0,
      blockedUntil: null,
      blockReason: null,
      version: 0,
    });
    expect(isProviderPaused(fresh, 0)).toBe(false);
  });

  it('stays closed below the failure threshold', () => {
    const health = fail(fresh, 2, 100);

    expect(health.consecutiveFailures).toBe(2);
    expect(isProviderPaused(health, 100)).toBe(false);
  });

  it('opens at the threshold for breakerBaseOpenMs and counts a trip', () => {
    const health = fail(fresh, 3, 100);

    expect(health).toMatchObject({ trips: 1, blockedUntil: 1_100, blockReason: 'breaker' });
    expect(isProviderPaused(health, 1_099)).toBe(true);
    expect(isProviderPaused(health, 1_100)).toBe(false);
  });

  it('reopens after a single failure while half open, with exponential open time', () => {
    const opened = fail(fresh, 3, 100);
    const reopened = applyCallEffect(opened, failure, at(2_000), policy);

    expect(reopened).toMatchObject({
      trips: 2,
      blockedUntil: 2_000 + 2_000,
      blockReason: 'breaker',
    });
    const again = applyCallEffect(reopened, failure, at(5_000), policy);

    expect(again).toMatchObject({ trips: 3, blockedUntil: 5_000 + 4_000 });
  });

  it('caps the open time at breakerMaxOpenMs', () => {
    const health: ProviderHealth = { ...fresh, trips: 10, consecutiveFailures: 1 };

    expect(applyCallEffect(health, failure, at(0), policy).blockedUntil).toBe(10_000);
  });

  it('closes on success, resetting failures, trips and the pause', () => {
    const opened = fail(fresh, 3, 100);
    const closed = applyCallEffect(opened, { kind: 'reset' }, at(5_000), policy);

    expect(closed).toMatchObject({
      consecutiveFailures: 0,
      trips: 0,
      blockedUntil: null,
      blockReason: null,
    });
  });

  it('leaves the state untouched for outcomes with no provider effect', () => {
    const opened = fail(fresh, 3, 100);

    expect(applyCallEffect(opened, { kind: 'none' }, at(200), policy)).toEqual(opened);
  });
});

describe('ProviderHealth throttling', () => {
  it('pauses for Retry-After, counting a trip', () => {
    const health = applyCallEffect(
      fresh,
      { kind: 'provider_pause', retryAfterMs: 7_000 },
      at(1_000),
      policy,
    );

    expect(health).toMatchObject({ trips: 1, blockedUntil: 8_000, blockReason: 'throttled' });
  });

  it('caps Retry-After at throttleMaxPauseMs', () => {
    const health = applyCallEffect(
      fresh,
      { kind: 'provider_pause', retryAfterMs: 3_600_000 },
      at(0),
      policy,
    );

    expect(health.blockedUntil).toBe(20_000);
  });

  it('without Retry-After pauses for throttleBasePauseMs × 2^trips, capped', () => {
    const pause = { kind: 'provider_pause', retryAfterMs: null } as const;
    const first = applyCallEffect(fresh, pause, at(0), policy);

    expect(first.blockedUntil).toBe(2_000);
    const second = applyCallEffect(first, pause, at(2_000), policy);

    expect(second.blockedUntil).toBe(2_000 + 4_000);
    const capped = applyCallEffect({ ...fresh, trips: 8 }, pause, at(0), policy);

    expect(capped.blockedUntil).toBe(20_000);
  });

  it('does not count provider-scope failures towards the breaker', () => {
    const health = applyCallEffect(
      fresh,
      { kind: 'provider_pause', retryAfterMs: null },
      at(0),
      policy,
    );

    expect(health.consecutiveFailures).toBe(0);
  });
});

describe('ProviderHealth timeout cooldown', () => {
  it('cools the provider down until callStartedAt + downstreamMaxDurationMs', () => {
    const health = applyCallEffect(
      fresh,
      { kind: 'record_failure', cooldown: true },
      { now: 20_000, callStartedAt: 10_000 },
      policy,
    );

    expect(health).toMatchObject({
      consecutiveFailures: 1,
      blockedUntil: 40_000,
      blockReason: 'timeout_cooldown',
    });
    expect(isProviderPaused(health, 39_999)).toBe(true);
    expect(isProviderPaused(health, 40_000)).toBe(false);
  });

  it('keeps the longer of breaker opening and cooldown', () => {
    const almost = fail(fresh, 2, 0);
    const health = applyCallEffect(
      almost,
      { kind: 'record_failure', cooldown: true },
      { now: 1_000, callStartedAt: 900 },
      policy,
    );

    expect(health).toMatchObject({
      trips: 1,
      blockedUntil: 30_900,
      blockReason: 'timeout_cooldown',
    });
  });

  it('never shortens an existing longer pause', () => {
    const paused: ProviderHealth = { ...fresh, blockedUntil: 100_000, blockReason: 'throttled' };
    const health = applyCallEffect(
      paused,
      { kind: 'record_failure', cooldown: true },
      { now: 1_000, callStartedAt: 900 },
      policy,
    );

    expect(health).toMatchObject({ blockedUntil: 100_000, blockReason: 'throttled' });
  });
});

describe('ProviderHealth interrupted call', () => {
  const interrupted = {
    requestTimeoutMs: 30_000,
    leaseTtlMs: 45_000,
    downstreamMaxDurationMs: 60_000,
  };

  it('bounds the call by the last moment it could leave plus the downstream duration', () => {
    expect(interruptedCallEnd(1_000, interrupted)).toBe(1_000 + 15_000 + 60_000);
  });

  it('rests the provider until that bound without counting a failure', () => {
    const health = applyInterruptedCall(fresh, 1_000, 46_000, interrupted);

    expect(health).toMatchObject({
      blockedUntil: 76_000,
      blockReason: 'timeout_cooldown',
      consecutiveFailures: 0,
      trips: 0,
    });
  });

  it('changes nothing once the bound has passed', () => {
    expect(applyInterruptedCall(fresh, 1_000, 76_000, interrupted)).toBe(fresh);
  });

  it('never shortens a longer pause', () => {
    const paused: ProviderHealth = { ...fresh, blockedUntil: 500_000, blockReason: 'throttled' };

    expect(applyInterruptedCall(paused, 1_000, 46_000, interrupted)).toMatchObject({
      blockedUntil: 500_000,
      blockReason: 'throttled',
    });
  });
});

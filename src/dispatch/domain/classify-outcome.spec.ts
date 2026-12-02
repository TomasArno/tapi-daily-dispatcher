import { describe, expect, it } from 'vitest';
import type { CallOutcome } from './types/call-outcome.types.js';
import { classifyOutcome } from './classify-outcome.js';

const http = (status: number, retryAfterMs?: number): CallOutcome =>
  retryAfterMs === undefined
    ? { kind: 'http', status, body: '', durationMs: 10 }
    : { kind: 'http', status, body: '', durationMs: 10, retryAfterMs };

describe('classifyOutcome (one test per row of spec §5)', () => {
  it.each([200, 201, 204, 299])('2xx (%i) is success and resets the provider', (status) => {
    expect(classifyOutcome(http(status))).toEqual({
      verdict: 'success',
      scope: 'record',
      healthEffect: { kind: 'reset' },
    });
  });

  it.each([301, 302, 304])('3xx (%i) is non_retryable with no provider effect', (status) => {
    expect(classifyOutcome(http(status))).toEqual({
      verdict: 'non_retryable',
      scope: 'record',
      healthEffect: { kind: 'none' },
    });
  });

  it.each([400, 404, 405, 409, 410, 413, 415, 422, 418, 451])(
    '4xx (%i) is non_retryable and resets failures because the API answered',
    (status) => {
      expect(classifyOutcome(http(status))).toEqual({
        verdict: 'non_retryable',
        scope: 'record',
        healthEffect: { kind: 'reset' },
      });
    },
  );

  it.each([401, 403])(
    '%i is retryable at provider scope and pauses the provider (credentials)',
    (status) => {
      expect(classifyOutcome(http(status, 9_000))).toEqual({
        verdict: 'retryable',
        scope: 'provider',
        healthEffect: { kind: 'provider_pause', retryAfterMs: null },
      });
    },
  );

  it.each([408, 425])('%i is retryable at record scope and counts for the breaker', (status) => {
    expect(classifyOutcome(http(status))).toEqual({
      verdict: 'retryable',
      scope: 'record',
      healthEffect: { kind: 'record_failure', cooldown: false },
    });
  });

  it('429 is retryable at provider scope and pauses honouring Retry-After', () => {
    expect(classifyOutcome(http(429, 12_000))).toEqual({
      verdict: 'retryable',
      scope: 'provider',
      healthEffect: { kind: 'provider_pause', retryAfterMs: 12_000 },
    });
    expect(classifyOutcome(http(429)).healthEffect).toEqual({
      kind: 'provider_pause',
      retryAfterMs: null,
    });
  });

  it.each([500, 501, 599])(
    '%i is retryable at record scope and counts for the breaker',
    (status) => {
      expect(classifyOutcome(http(status))).toEqual({
        verdict: 'retryable',
        scope: 'record',
        healthEffect: { kind: 'record_failure', cooldown: false },
      });
    },
  );

  it.each([502, 504])('%i from a gateway also cools the provider down', (status) => {
    expect(classifyOutcome(http(status, 9_000))).toEqual({
      verdict: 'retryable',
      scope: 'record',
      healthEffect: { kind: 'record_failure', cooldown: true },
    });
  });

  it('503 is retryable at provider scope and pauses honouring Retry-After', () => {
    expect(classifyOutcome(http(503, 5_000))).toEqual({
      verdict: 'retryable',
      scope: 'provider',
      healthEffect: { kind: 'provider_pause', retryAfterMs: 5_000 },
    });
  });

  it('timeout is retryable, counts for the breaker and cools the provider down', () => {
    expect(classifyOutcome({ kind: 'timeout', durationMs: 30_000 })).toEqual({
      verdict: 'retryable',
      scope: 'record',
      healthEffect: { kind: 'record_failure', cooldown: true },
    });
  });

  it('network_error is retryable and counts for the breaker', () => {
    expect(classifyOutcome({ kind: 'network_error', durationMs: 3, reason: 'ECONNRESET' })).toEqual(
      {
        verdict: 'retryable',
        scope: 'record',
        healthEffect: { kind: 'record_failure', cooldown: false },
      },
    );
  });

  it('invalid_request is non_retryable with no provider effect', () => {
    expect(classifyOutcome({ kind: 'invalid_request', reason: 'foreign origin' })).toEqual({
      verdict: 'non_retryable',
      scope: 'record',
      healthEffect: { kind: 'none' },
    });
  });

  it('invalid_response is non_retryable and counts as an answer from the provider', () => {
    expect(
      classifyOutcome({ kind: 'invalid_response', durationMs: 12, reason: 'response_too_large' }),
    ).toEqual({
      verdict: 'non_retryable',
      scope: 'record',
      healthEffect: { kind: 'reset' },
    });
  });

  it.each([100, 199, 600, 0])(
    'a status outside the table (%i) is treated as a retryable record failure',
    (status) => {
      expect(classifyOutcome(http(status))).toEqual({
        verdict: 'retryable',
        scope: 'record',
        healthEffect: { kind: 'record_failure', cooldown: false },
      });
    },
  );
});

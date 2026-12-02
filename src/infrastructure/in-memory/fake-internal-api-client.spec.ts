import { describe, expect, it } from 'vitest';
import type { ApiCallRequest } from '../../dispatch/index.js';
import {
  executionIdOf,
  toBusinessDate,
  toProviderId,
  toRecordId,
} from '../../shared/kernel/index.js';
import { FakeClock } from './fake-clock.js';
import { FakeInternalApiClient } from './fake-internal-api-client.js';

const request = (recordId: string, provider: string): ApiCallRequest => ({
  endpoint: '/x',
  body: '{}',
  idempotencyKey: executionIdOf(toRecordId(recordId), toBusinessDate('2026-11-30')),
  provider: toProviderId(provider),
  attempt: 1,
  timeoutMs: 1_000,
});

describe('FakeInternalApiClient', () => {
  it('detects two concurrent calls to the same provider', async () => {
    const client = new FakeInternalApiClient({ clock: new FakeClock(0) });

    await Promise.all([client.call(request('a', 'acme')), client.call(request('b', 'acme'))]);
    expect(client.overlappingCalls()).toHaveLength(1);
  });

  it('does not flag concurrent calls to different providers or sequential calls', async () => {
    const client = new FakeInternalApiClient({ clock: new FakeClock(0) });

    await Promise.all([client.call(request('a', 'acme')), client.call(request('b', 'globex'))]);
    await client.call(request('c', 'acme'));
    expect(client.overlappingCalls()).toEqual([]);
  });

  it('serves scripts per execution, then per provider, then the default', async () => {
    const clock = new FakeClock(0);
    const client = new FakeInternalApiClient({ clock, advance: (ms) => clock.advance(ms) });

    client.scriptForExecution('a:2026-11-30', {
      outcome: { kind: 'http', status: 500, body: '', durationMs: 5 },
      latencyMs: 5,
    });
    client.scriptForProvider('acme', { outcome: { kind: 'timeout', durationMs: 9 } });

    expect(await client.call(request('a', 'acme'))).toMatchObject({ status: 500 });
    expect(await client.call(request('a', 'acme'))).toMatchObject({ kind: 'timeout' });
    expect(await client.call(request('a', 'acme'))).toMatchObject({ status: 200 });
    expect(client.calls[0]).toMatchObject({ startedAt: 0, endedAt: 5 });
  });

  it('rethrows a scripted exception after recording the call', async () => {
    const client = new FakeInternalApiClient({ clock: new FakeClock(0) });

    client.scriptForProvider('acme', { throws: new Error('boom') });
    await expect(client.call(request('a', 'acme'))).rejects.toThrow('boom');
    expect(client.calls[0]?.endedAt).toBe(0);
  });
});

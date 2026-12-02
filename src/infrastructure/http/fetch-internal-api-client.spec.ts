import { describe, expect, it } from 'vitest';
import { FakeClock } from '../in-memory/index.js';
import {
  executionIdOf,
  toBusinessDate,
  toProviderId,
  toRecordId,
} from '../../shared/kernel/index.js';
import { FetchInternalApiClient } from './fetch-internal-api-client.js';

/** Captures what would go on the wire; Headers applies the same rules as a real fetch. */
function capturing() {
  const sent: { headers: Headers; body: string }[] = [];

  const fakeFetch: typeof fetch = (_input, init) => {
    const headers = new Headers(init?.headers);

    sent.push({ headers, body: typeof init?.body === 'string' ? init.body : '' });

    return Promise.resolve(new Response('{}', { status: 200 }));
  };

  const client = new FetchInternalApiClient({
    baseUrl: 'http://api.internal',
    clock: new FakeClock(0),
    fetch: fakeFetch,
  });

  return { client, sent };
}

const request = (provider: string, body = '{}') => ({
  endpoint: '/v1/q',
  body,
  idempotencyKey: executionIdOf(toRecordId('rec-1'), toBusinessDate('2026-11-30')),
  provider: toProviderId(provider),
  attempt: 1,
  timeoutMs: 1_000,
});

describe('FetchInternalApiClient', () => {
  it('sends a plain provider name as it is, spaces included', async () => {
    const { client, sent } = capturing();
    const outcome = await client.call(request('Mercado Pago'));

    expect(outcome.kind).toBe('http');
    expect(sent[0]?.headers.get('x-provider')).toBe('Mercado Pago');
  });

  it('percent-encodes a provider name a header cannot carry instead of failing the call', async () => {
    const { client, sent } = capturing();
    const outcome = await client.call(request('支付宝'));

    expect(outcome.kind).toBe('http');
    expect(sent[0]?.headers.get('x-provider')).toBe(encodeURIComponent('支付宝'));
    await client.call(request('Pagó Fácil'));
    expect(sent[1]?.headers.get('x-provider')).toBe(encodeURIComponent('Pagó Fácil'));
  });

  it('sends the record body byte for byte', async () => {
    const { client, sent } = capturing();
    const body = '{"big": 12345678901234567890, "price": 1.10}';

    await client.call(request('acme', body));
    expect(sent[0]?.body).toBe(body);
  });
});

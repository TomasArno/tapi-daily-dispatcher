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

const request = (provider: string, body = '{}', recordId = 'rec-1') => ({
  endpoint: '/v1/q',
  body,
  idempotencyKey: executionIdOf(toRecordId(recordId), toBusinessDate('2026-11-30')),
  provider: toProviderId(provider),
  attempt: 1,
  timeoutMs: 1_000,
});

describe('FetchInternalApiClient', () => {
  it('sends a plain provider name in its canonical form, spaces included', async () => {
    const { client, sent } = capturing();
    const outcome = await client.call(request('Mercado Pago'));

    expect(outcome.kind).toBe('http');
    expect(sent[0]?.headers.get('x-provider')).toBe('mercado pago');
  });

  it('percent-encodes a provider name a header cannot carry instead of failing the call', async () => {
    const { client, sent } = capturing();
    const outcome = await client.call(request('支付宝'));

    expect(outcome.kind).toBe('http');
    expect(sent[0]?.headers.get('x-provider')).toBe(encodeURIComponent('支付宝'));
    await client.call(request('Pagó Fácil'));
    expect(sent[1]?.headers.get('x-provider')).toBe(encodeURIComponent('pagó fácil'));
  });

  it('percent-encodes a record id a header cannot carry in both id headers', async () => {
    const { client, sent } = capturing();
    const outcome = await client.call(request('acme', '{}', 'factura-ñ-支付'));
    const expected = encodeURIComponent('factura-ñ-支付:2026-11-30');

    expect(outcome.kind).toBe('http');
    expect(sent[0]?.headers.get('idempotency-key')).toBe(expected);
    expect(sent[0]?.headers.get('x-correlation-id')).toBe(expected);
  });

  it('sends a plain execution id as it is', async () => {
    const { client, sent } = capturing();

    await client.call(request('acme'));
    expect(sent[0]?.headers.get('idempotency-key')).toBe('rec-1:2026-11-30');
  });

  it('reports headers that cannot be built as an invalid request, without sending', async () => {
    const { client, sent } = capturing();
    // No value the domain hands over breaks a header any more, so the guard is reached by force.
    const outcome = await client.call({
      ...request('acme'),
      attempt: '1\r\nx-injected: 1' as unknown as number,
    });

    expect(outcome).toEqual({ kind: 'invalid_request', reason: 'invalid request headers' });
    expect(sent).toHaveLength(0);
  });

  it('resolves the endpoint under the path of the base URL', async () => {
    const urls: string[] = [];
    const client = new FetchInternalApiClient({
      baseUrl: 'https://gateway.example/prod/',
      clock: new FakeClock(0),
      fetch: (input) => {
        urls.push(new Request(input).url);

        return Promise.resolve(new Response('{}', { status: 200 }));
      },
    });

    await client.call(request('acme'));
    expect(urls).toEqual(['https://gateway.example/prod/v1/q']);
    expect(await client.call({ ...request('acme'), endpoint: '/a/%2e%2e/admin' })).toEqual({
      kind: 'invalid_request',
      reason: 'encoded dot, slash or backslash in the endpoint path',
    });
  });

  it('sends the record body byte for byte', async () => {
    const { client, sent } = capturing();
    const body = '{"big": 12345678901234567890, "price": 1.10}';

    await client.call(request('acme', body));
    expect(sent[0]?.body).toBe(body);
  });
});

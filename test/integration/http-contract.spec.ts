import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { createServer } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import type { ApiCallRequest } from '../../src/dispatch/index.js';
import { FetchInternalApiClient } from '../../src/infrastructure/http/index.js';
import { SystemClock } from '../../src/infrastructure/system/index.js';
import {
  executionIdOf,
  toBusinessDate,
  toProviderId,
  toRecordId,
} from '../../src/shared/kernel/index.js';
import type { ScriptedResponse } from '../contracts/internal-api-client.contract.js';
import { internalApiClientContract } from '../contracts/internal-api-client.contract.js';

interface Seen {
  readonly headers: IncomingMessage['headers'];
  readonly body: string;
  readonly url: string | undefined;
}

/** A throwaway server whose next answer per provider is scripted by the test. */
async function startServer(): Promise<{
  server: Server;
  baseUrl: string;
  scripts: Map<string, ScriptedResponse>;
  seen: Seen[];
  hung: ServerResponse[];
}> {
  const scripts = new Map<string, ScriptedResponse>();
  const seen: Seen[] = [];
  const hung: ServerResponse[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];

    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      seen.push({ headers: req.headers, body: Buffer.concat(chunks).toString(), url: req.url });
      const provider = String(req.headers['x-provider']);
      const script = scripts.get(provider) ?? { kind: 'status', status: 200, body: '' };

      switch (script.kind) {
        case 'hang':
          hung.push(res);

          return;
        case 'drop':
          req.socket.destroy();

          return;
        case 'status':
          res.writeHead(script.status, {
            'content-type': 'application/json',
            ...(script.retryAfterSeconds === undefined
              ? {}
              : { 'retry-after': String(script.retryAfterSeconds) }),
          });
          res.end(script.body);

          return;
      }
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();

  if (address === null || typeof address === 'string') throw new Error('no port');

  const { port } = address;

  return { server, baseUrl: `http://127.0.0.1:${port}`, scripts, seen, hung };
}

async function stop(server: Server, hung: ServerResponse[]): Promise<void> {
  for (const res of hung) res.destroy();
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

const request = (overrides: Partial<ApiCallRequest> = {}): ApiCallRequest => ({
  endpoint: '/v1/q',
  body: '{}',
  idempotencyKey: executionIdOf(toRecordId('a'), toBusinessDate('2026-11-30')),
  provider: toProviderId('acme'),
  attempt: 1,
  timeoutMs: 1_000,
  ...overrides,
});

describe('fetch internal api client', () => {
  internalApiClientContract(async () => {
    const { server, baseUrl, scripts, hung } = await startServer();

    return {
      client: new FetchInternalApiClient({ baseUrl, clock: new SystemClock() }),
      respond: (provider, response) => {
        scripts.set(provider, response);

        return Promise.resolve();
      },
      validEndpoint: '/v1/q',
      foreignEndpoint: 'https://elsewhere.example/v1/q',
      timeoutMs: 300,
      dispose: () => stop(server, hung),
    };
  });

  describe('wire behaviour', () => {
    let cleanup: (() => Promise<void>) | undefined;

    afterEach(async () => {
      await cleanup?.();
      cleanup = undefined;
    });

    it('posts the JSON body with the idempotency, provider, attempt and correlation headers', async () => {
      const { server, baseUrl, seen, hung } = await startServer();

      cleanup = () => stop(server, hung);
      const client = new FetchInternalApiClient({ baseUrl, clock: new SystemClock() });

      await client.call(
        request({
          endpoint: '/v1/q?x=1',
          body: '{"q":1}',
          idempotencyKey: executionIdOf(toRecordId('rec-1'), toBusinessDate('2026-11-30')),
          attempt: 3,
        }),
      );
      expect(seen).toHaveLength(1);
      expect(seen[0]?.body).toBe('{"q":1}');
      expect(seen[0]?.url).toBe('/v1/q?x=1');
      expect(seen[0]?.headers).toMatchObject({
        'content-type': 'application/json',
        'idempotency-key': 'rec-1:2026-11-30',
        'x-provider': 'acme',
        'x-attempt': '3',
        'x-correlation-id': 'rec-1:2026-11-30',
      });
    });

    it('does not follow a redirect to another origin and reports the 3xx', async () => {
      const { server, baseUrl, hung } = await startServer();

      cleanup = () => stop(server, hung);
      server.removeAllListeners('request');
      server.on('request', (_req, res) => {
        res.writeHead(302, { location: 'http://127.0.0.1:1/elsewhere' });
        res.end();
      });
      const client = new FetchInternalApiClient({ baseUrl, clock: new SystemClock() });
      const outcome = await client.call(request());

      expect(outcome).toMatchObject({ kind: 'http', status: 302 });
    });

    it('fails a success whose body exceeds the cap instead of storing a truncated one', async () => {
      const { server, baseUrl, scripts, hung } = await startServer();

      cleanup = () => stop(server, hung);
      scripts.set('acme', { kind: 'status', status: 200, body: 'x'.repeat(10_000) });
      const client = new FetchInternalApiClient({
        baseUrl,
        clock: new SystemClock(),
        maxResponseBytes: 1_000,
      });
      const outcome = await client.call(request());

      expect(outcome).toMatchObject({ kind: 'invalid_response', reason: 'response_too_large' });
    });

    it('truncates an oversized error body but keeps its status', async () => {
      const { server, baseUrl, scripts, hung } = await startServer();

      cleanup = () => stop(server, hung);
      scripts.set('acme', { kind: 'status', status: 500, body: 'x'.repeat(10_000) });
      const client = new FetchInternalApiClient({
        baseUrl,
        clock: new SystemClock(),
        maxResponseBytes: 1_000,
      });
      const outcome = await client.call(request());

      expect(outcome.kind).toBe('http');

      if (outcome.kind === 'http') {
        expect(outcome.status).toBe(500);
        expect(outcome.body.length).toBe(1_000);
      }
    });
  });
});

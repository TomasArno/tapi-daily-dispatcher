import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CALL_OUTCOME_KIND } from '../../src/dispatch/index.js';
import type { ApiCallRequest } from '../../src/dispatch/index.js';
import { HTTP_STATUS } from '../../src/shared/kernel/index.js';
import { ACME, ID, SCRIPTED_RESPONSE_KIND } from './constants/internal-api-client.constants.js';
import type { InternalApiClientHarness } from './types/internal-api-client.types.js';

export type {
  InternalApiClientHarness,
  ScriptedResponse,
} from './types/internal-api-client.types.js';

/** Semantics of spec §8 for InternalApiClient: translate, never classify, never throw. */
export function internalApiClientContract(
  makeHarness: () => Promise<InternalApiClientHarness>,
): void {
  describe('InternalApiClient contract', () => {
    let h: InternalApiClientHarness;
    /** A valid request to the test endpoint, with fields overridable per test. */
    const request = (overrides: Partial<ApiCallRequest> = {}): ApiCallRequest => ({
      endpoint: h.validEndpoint,
      body: '{"q":1}',
      idempotencyKey: ID,
      provider: ACME,
      attempt: 1,
      timeoutMs: h.timeoutMs,
      ...overrides,
    });

    beforeEach(async () => {
      h = await makeHarness();
    });
    afterEach(async () => {
      await h.dispose();
    });

    it('returns a 2xx as an http outcome with its body', async () => {
      await h.respond('acme', {
        kind: SCRIPTED_RESPONSE_KIND.STATUS,
        status: HTTP_STATUS.OK,
        body: '{"ok":true}',
      });
      const outcome = await h.client.call(request());

      expect(outcome).toMatchObject({ kind: 'http', status: 200, body: '{"ok":true}' });
      if (outcome.kind === CALL_OUTCOME_KIND.HTTP)
        expect(outcome.durationMs).toBeGreaterThanOrEqual(0);
    });

    it('returns error statuses as http outcomes without classifying them', async () => {
      await h.respond('acme', {
        kind: SCRIPTED_RESPONSE_KIND.STATUS,
        status: HTTP_STATUS.NOT_FOUND,
        body: 'missing',
      });
      expect(await h.client.call(request())).toMatchObject({ kind: 'http', status: 404 });
    });

    it('translates Retry-After seconds into retryAfterMs', async () => {
      await h.respond('acme', {
        kind: SCRIPTED_RESPONSE_KIND.STATUS,
        status: HTTP_STATUS.SERVICE_UNAVAILABLE,
        body: '',
        retryAfterSeconds: 2,
      });
      expect(await h.client.call(request())).toMatchObject({
        kind: 'http',
        status: 503,
        retryAfterMs: 2_000,
      });
    });

    it('returns timeout when the API does not answer within timeoutMs', async () => {
      await h.respond('acme', { kind: SCRIPTED_RESPONSE_KIND.HANG });
      expect(await h.client.call(request())).toMatchObject({ kind: 'timeout' });
    });

    it('returns network_error when the connection fails', async () => {
      await h.respond('acme', { kind: SCRIPTED_RESPONSE_KIND.DROP });
      expect(await h.client.call(request())).toMatchObject({ kind: 'network_error' });
    });

    it('rejects an endpoint outside the allowed origin as invalid_request', async () => {
      const outcome = await h.client.call(request({ endpoint: h.foreignEndpoint }));

      expect(outcome.kind).toBe('invalid_request');
    });
  });
}

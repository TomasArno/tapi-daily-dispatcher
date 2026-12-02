import type { ApiCallRequest, CallOutcome, InternalApiClient } from '../../dispatch/index.js';
import { CALL_OUTCOME_KIND } from '../../dispatch/index.js';
import type { Clock, Result } from '../../shared/kernel/index.js';
import { AppError, ERROR_CODE, err, isSuccessStatus, ok } from '../../shared/kernel/index.js';
import {
  BASE_URL_SETTING,
  CALL_FAILURE_REASON,
  DEFAULT_MAX_RESPONSE_BYTES,
} from './constants/fetch-internal-api-client.constants.js';
import type { FetchInternalApiClientOptions } from './types/fetch-internal-api-client.types.js';
import { internalApiHeaders, isHttpUrl } from './utils/http-headers.utils.js';
import { HTTP_HEADER, HTTP_METHOD } from './constants/http.constants.js';
import { readCapped } from './read-capped.js';
import { resolveEndpoint } from './resolve-endpoint.js';
import { parseRetryAfter } from './retry-after.js';

/**
 * Translates one HTTP exchange into a CallOutcome and nothing more (R5). Classification belongs
 * to classifyOutcome. Expected failures are values and only programming errors throw.
 */
export class FetchInternalApiClient implements InternalApiClient {
  private readonly baseUrl: URL;
  private readonly clock: Clock;
  private readonly maxResponseBytes: number;
  private readonly fetchImpl: typeof fetch;

  constructor(options: FetchInternalApiClientOptions) {
    const base = new URL(options.baseUrl);

    if (!isHttpUrl(base)) {
      throw new AppError(ERROR_CODE.INVALID_BASE_URL_PROTOCOL, { setting: BASE_URL_SETTING });
    }

    this.baseUrl = base;
    this.clock = options.clock;
    this.maxResponseBytes = options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
    this.fetchImpl = options.fetch ?? fetch;
  }

  /** Performs the call and reports its outcome as a value; never throws for network or HTTP failures. */
  async call(request: ApiCallRequest): Promise<CallOutcome> {
    const target = resolveEndpoint(request.endpoint, this.baseUrl);

    if (!target.ok) return { kind: CALL_OUTCOME_KIND.INVALID_REQUEST, reason: target.error };

    const headers = headersOf(request);

    if (!headers.ok) return { kind: CALL_OUTCOME_KIND.INVALID_REQUEST, reason: headers.error };

    const startedAt = this.clock.now();
    const signal = AbortSignal.timeout(request.timeoutMs);
    /** Milliseconds since the call started; never negative if the clock is adjusted. */
    const elapsed = (): number => Math.max(0, this.clock.now() - startedAt);

    try {
      const response = await this.fetchImpl(target.value, {
        method: HTTP_METHOD.POST,
        headers: headers.value,
        body: request.body,
        // A redirect could lead anywhere; a 3xx is reported as it is.
        redirect: 'manual',
        signal,
      });
      const body = await readCapped(response, this.maxResponseBytes);

      if (body.truncated && isSuccessStatus(response.status)) {
        // Storing a cut-off success would be silent data loss, and retrying returns the same
        // oversized answer: report it as an unusable response and let the domain fail the record.
        return {
          kind: CALL_OUTCOME_KIND.INVALID_RESPONSE,
          durationMs: elapsed(),
          reason: CALL_FAILURE_REASON.RESPONSE_TOO_LARGE,
        };
      }

      const retryAfterMs = parseRetryAfter(
        response.headers.get(HTTP_HEADER.RETRY_AFTER),
        this.clock.now(),
      );

      return {
        kind: CALL_OUTCOME_KIND.HTTP,
        status: response.status,
        body: body.text,
        durationMs: elapsed(),
        ...(retryAfterMs === undefined ? {} : { retryAfterMs }),
      };
    } catch (error) {
      if (signal.aborted) return { kind: CALL_OUTCOME_KIND.TIMEOUT, durationMs: elapsed() };

      return {
        kind: CALL_OUTCOME_KIND.NETWORK_ERROR,
        durationMs: elapsed(),
        reason: describeFailure(error),
      };
    }
  }
}

/**
 * Builds the headers before anything is sent. `fetch` throws a `TypeError` for a value a header
 * cannot carry, and inside the call that would read as a network failure of the provider: retried
 * and counted by its breaker. Built here it is a request that can never be sent.
 */
function headersOf(request: ApiCallRequest): Result<Headers, string> {
  try {
    return ok(new Headers(internalApiHeaders(request)));
  } catch {
    return err(CALL_FAILURE_REASON.INVALID_HEADERS);
  }
}

/** The `code` a Node network error carries on its cause (ECONNREFUSED...), when it has one. */
function causeCodeOf(error: Error): string | null {
  const cause: unknown = error.cause;

  if (typeof cause !== 'object' || cause === null || !('code' in cause)) return null;

  return typeof cause.code === 'string' ? cause.code : null;
}

/** A short, safe reason: error codes and names only, never URLs or bodies. */
function describeFailure(error: unknown): string {
  if (!(error instanceof Error)) return CALL_FAILURE_REASON.UNKNOWN;

  return causeCodeOf(error) ?? error.name;
}

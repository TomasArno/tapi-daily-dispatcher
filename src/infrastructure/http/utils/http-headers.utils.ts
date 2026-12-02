import type { ApiCallRequest } from '../../../dispatch/index.js';
import { VISIBLE_ASCII } from '../constants/fetch-internal-api-client.constants.js';
import { HTTP_HEADER, HTTP_PROTOCOLS, MEDIA_TYPE } from '../constants/http.constants.js';

/**
 * Header values are bytes: fetch refuses characters above U+00FF and sends U+0080..U+00FF as
 * Latin-1, which the receiver may read differently. A value outside visible ASCII ("Pagó Fácil")
 * is therefore sent percent-encoded (UTF-8), the same way every time.
 */
export function headerSafe(value: string): string {
  return VISIBLE_ASCII.test(value) ? value : encodeURIComponent(value);
}

/** Headers of a JSON request that expects a JSON answer. */
export function jsonHeaders(): Record<string, string> {
  return { [HTTP_HEADER.CONTENT_TYPE]: MEDIA_TYPE.JSON, [HTTP_HEADER.ACCEPT]: MEDIA_TYPE.JSON };
}

/**
 * Headers of one call to the internal API: JSON both ways, the execution id as idempotency key
 * and correlation id, and the provider and attempt so the API can log and rate-limit by them.
 * The execution id carries the record id, which comes from the source table like the provider
 * does, so it goes through `headerSafe` too.
 */
export function internalApiHeaders(request: ApiCallRequest): Record<string, string> {
  const executionId = headerSafe(request.idempotencyKey);

  return {
    ...jsonHeaders(),
    [HTTP_HEADER.IDEMPOTENCY_KEY]: executionId,
    [HTTP_HEADER.PROVIDER]: headerSafe(request.provider),
    [HTTP_HEADER.ATTEMPT]: String(request.attempt),
    [HTTP_HEADER.CORRELATION_ID]: executionId,
  };
}

/** True when the URL's protocol is one an HTTP client may call (http or https). */
export function isHttpUrl(url: URL): boolean {
  return HTTP_PROTOCOLS.has(url.protocol);
}

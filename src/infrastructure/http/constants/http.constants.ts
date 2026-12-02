/** Header names the service sends or reads, lower-case as Node and fetch normalise them. */
export const HTTP_HEADER = {
  ACCEPT: 'accept',
  AUTHORIZATION: 'authorization',
  CONTENT_TYPE: 'content-type',
  CORRELATION_ID: 'x-correlation-id',
  IDEMPOTENCY_KEY: 'idempotency-key',
  PROVIDER: 'x-provider',
  ATTEMPT: 'x-attempt',
  RETRY_AFTER: 'retry-after',
  WWW_AUTHENTICATE: 'www-authenticate',
} as const;

export const MEDIA_TYPE = {
  JSON: 'application/json',
  PROBLEM_JSON: 'application/problem+json',
} as const;

export const HTTP_METHOD = {
  GET: 'GET',
  POST: 'POST',
} as const;

/** URL protocols an HTTP client may call; anything else is refused. */
export const HTTP_PROTOCOLS: ReadonlySet<string> = new Set(['http:', 'https:']);

/** The authentication scheme of the ops API, as announced in `WWW-Authenticate`. */
export const BEARER_SCHEME = 'Bearer';

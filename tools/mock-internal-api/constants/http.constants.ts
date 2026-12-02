/** Header names the mock API reads or sends, lower-case as Node normalises them. */
export const MOCK_HEADER = {
  PROVIDER: 'x-provider',
  IDEMPOTENCY_KEY: 'idempotency-key',
  RETRY_AFTER: 'retry-after',
} as const;

/**
 * The HTTP statuses the mock API answers with. Kept apart from the service's own constants because
 * the mock is built and shipped on its own (see `tsconfig.tools.json`) and cannot import `src/`.
 */
export const MOCK_STATUS = {
  OK: 200,
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  TOO_MANY_REQUESTS: 429,
  INTERNAL_SERVER_ERROR: 500,
  SERVICE_UNAVAILABLE: 503,
  GATEWAY_TIMEOUT: 504,
} as const;

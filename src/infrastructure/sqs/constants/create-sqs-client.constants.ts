/** Opening a connection to SQS takes milliseconds; longer means the endpoint is not there. */
export const SQS_CONNECTION_TIMEOUT_MS = 5_000;
/**
 * Per request. A receive long-polls for up to 20 s, so the timeout must sit well above that or
 * every idle long poll would be cut and retried (R22).
 */
export const SQS_REQUEST_TIMEOUT_MS = 30_000;
/** First try plus two retries (the SDK's backoff applies), then the error reaches the caller. */
export const SQS_MAX_ATTEMPTS = 3;

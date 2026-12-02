/** How one call to the internal API ended (discriminant of `CallOutcome`). */
export const CALL_OUTCOME_KIND = {
  /** Any HTTP answer, whatever the status. */
  HTTP: 'http',
  TIMEOUT: 'timeout',
  NETWORK_ERROR: 'network_error',
  /** The request could not be built (bad endpoint); nothing was sent. */
  INVALID_REQUEST: 'invalid_request',
  /** The API answered with something that cannot be stored. */
  INVALID_RESPONSE: 'invalid_response',
} as const;

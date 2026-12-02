/** Texts of the `error` field in the bodies the mock API answers with. */
export const MOCK_ERROR = {
  MISSING_PROVIDER_HEADER: 'missing X-Provider header',
  INVALID_PROFILES: 'invalid profiles',
  PROBABILITIES_TOO_HIGH: 'probabilities of one profile add up to more than 1',
  UPSTREAM_TIMED_OUT: 'upstream timed out',
  BAD_REQUEST: 'bad request',
  UNAUTHORIZED: 'unauthorized',
  TOO_MANY_REQUESTS: 'too many requests',
  INTERNAL_ERROR: 'internal error',
  UNAVAILABLE: 'unavailable',
} as const;

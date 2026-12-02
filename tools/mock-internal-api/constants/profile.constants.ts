import { MOCK_STATUS } from './http.constants.js';
import type { Outcome, Profile } from '../types/profile.types.js';

/** The outcome of a call that never answers in time (everything else is an HTTP status). */
export const HANG_OUTCOME = 'hang';

/** A healthy provider: 10 to 50 ms per call in total and no failures. */
export const DEFAULT_PROFILE: Profile = {
  stage1Ms: [5, 25],
  stage2Ms: [5, 25],
  p400: 0,
  p401: 0,
  p429: 0,
  p500: 0,
  p503: 0,
  pHang: 0,
  hangMs: 30_000,
  retryAfterSeconds: 1,
};

/**
 * The probabilities of a profile and the outcome each one stands for, in the order they are
 * drawn. The order is part of the seeded behaviour: changing it changes every replay.
 */
export const OUTCOME_ORDER = [
  ['p400', MOCK_STATUS.BAD_REQUEST],
  ['p401', MOCK_STATUS.UNAUTHORIZED],
  ['p429', MOCK_STATUS.TOO_MANY_REQUESTS],
  ['p500', MOCK_STATUS.INTERNAL_SERVER_ERROR],
  ['p503', MOCK_STATUS.SERVICE_UNAVAILABLE],
  ['pHang', HANG_OUTCOME],
] as const satisfies readonly (readonly [keyof Profile, Outcome])[];

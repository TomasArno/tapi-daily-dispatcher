import type { z } from 'zod';
import type { MOCK_STATUS } from '../constants/http.constants.js';
import type { HANG_OUTCOME } from '../constants/profile.constants.js';
import type { profilePatchSchema } from '../schemas/profile.schemas.js';

/**
 * How one provider behaves. The API "runs two lambdas" (spec §12), so a call takes two sequential
 * stages, each with its own latency range; the probabilities are drawn once per call, in the
 * order listed, and whatever is left is a 200.
 */
export interface Profile {
  readonly stage1Ms: readonly [number, number];
  readonly stage2Ms: readonly [number, number];
  readonly p400: number;
  readonly p401: number;
  readonly p429: number;
  readonly p500: number;
  readonly p503: number;
  /** The call never answers in time. It keeps working, and counts as in flight, for `hangMs`. */
  readonly pHang: number;
  readonly hangMs: number;
  /** Value of the Retry-After header on 429 and 503, in seconds. */
  readonly retryAfterSeconds: number;
}

/** A partial, validated change to a profile, as sent to `POST /__admin/profiles`. */
export type ProfilePatch = z.infer<typeof profilePatchSchema>;

/** What a simulated call ends with: an HTTP status, or `hang` when it never answers in time. */
export type Outcome =
  | typeof MOCK_STATUS.BAD_REQUEST
  | typeof MOCK_STATUS.UNAUTHORIZED
  | typeof MOCK_STATUS.TOO_MANY_REQUESTS
  | typeof MOCK_STATUS.INTERNAL_SERVER_ERROR
  | typeof MOCK_STATUS.SERVICE_UNAVAILABLE
  | typeof HANG_OUTCOME
  | typeof MOCK_STATUS.OK;

import type { CALL_OUTCOME_KIND } from '../constants/call-outcome.constants.js';

/** What one call to the internal API produced. Adapters translate and never classify. */
export type CallOutcome =
  | {
      readonly kind: typeof CALL_OUTCOME_KIND.HTTP;
      readonly status: number;
      readonly body: string;
      readonly retryAfterMs?: number;
      readonly durationMs: number;
    }
  | { readonly kind: typeof CALL_OUTCOME_KIND.TIMEOUT; readonly durationMs: number }
  | {
      readonly kind: typeof CALL_OUTCOME_KIND.NETWORK_ERROR;
      readonly durationMs: number;
      readonly reason: string;
    }
  | { readonly kind: typeof CALL_OUTCOME_KIND.INVALID_REQUEST; readonly reason: string }
  /** The API answered, but with something that cannot be stored (e.g. over the size cap). */
  | {
      readonly kind: typeof CALL_OUTCOME_KIND.INVALID_RESPONSE;
      readonly durationMs: number;
      readonly reason: string;
    };

/** The discriminant of a `CallOutcome`, as recorded on an attempt. */
export type CallOutcomeKind = CallOutcome['kind'];

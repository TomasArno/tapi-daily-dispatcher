import { HTTP_STATUS_CLASS, isStatusInClass } from '../../shared/kernel/index.js';
import { CALL_OUTCOME_KIND } from './constants/call-outcome.constants.js';
import type { CallOutcome } from './types/call-outcome.types.js';
import {
  ANSWERED_NON_RETRYABLE,
  AUTH_FAILURE_STATUSES,
  BACKOFF_STATUSES,
  GATEWAY_FAILURE_STATUSES,
  NON_RETRYABLE_NO_EFFECT,
  RECORD_FAILURE,
  RETRYABLE_CLIENT_STATUSES,
  SUCCESS,
  UNKNOWN_RESULT_FAILURE,
} from './constants/classify-outcome.constants.js';
import type { OutcomeClass } from './types/classify-outcome.types.js';
import { HEALTH_EFFECT_KIND, OUTCOME_SCOPE, VERDICT } from './constants/outcome-class.constants.js';

/** Retryable outcome that pauses the whole provider, for `retryAfterMs` or its default backoff. */
function providerPause(retryAfterMs: number | null): OutcomeClass {
  return {
    verdict: VERDICT.RETRYABLE,
    scope: OUTCOME_SCOPE.PROVIDER,
    healthEffect: { kind: HEALTH_EFFECT_KIND.PROVIDER_PAUSE, retryAfterMs },
  };
}

/** The single error-classification table (R16). Spec §5 documents every row. */
export function classifyOutcome(outcome: CallOutcome): OutcomeClass {
  switch (outcome.kind) {
    case CALL_OUTCOME_KIND.TIMEOUT:
      return UNKNOWN_RESULT_FAILURE;
    case CALL_OUTCOME_KIND.NETWORK_ERROR:
      return RECORD_FAILURE;
    case CALL_OUTCOME_KIND.INVALID_REQUEST:
      return NON_RETRYABLE_NO_EFFECT;
    case CALL_OUTCOME_KIND.INVALID_RESPONSE:
      // Deterministic for this record: asking again returns the same unusable answer.
      return ANSWERED_NON_RETRYABLE;
    case CALL_OUTCOME_KIND.HTTP:
      return classifyStatus(outcome.status, outcome.retryAfterMs ?? null);
  }
}

/** The HTTP status rows of the classification table, in the order the spec lists them. */
function classifyStatus(status: number, retryAfterMs: number | null): OutcomeClass {
  if (isStatusInClass(status, HTTP_STATUS_CLASS.SUCCESS)) return SUCCESS;
  if (isStatusInClass(status, HTTP_STATUS_CLASS.REDIRECTION)) return NON_RETRYABLE_NO_EFFECT;
  // Credentials or configuration: burning the whole table as `failed` would be worse.
  if (AUTH_FAILURE_STATUSES.has(status)) return providerPause(null);
  if (RETRYABLE_CLIENT_STATUSES.has(status)) return RECORD_FAILURE;
  if (BACKOFF_STATUSES.has(status)) return providerPause(retryAfterMs);
  // The gateway answered for a lambda that may still be working on the request.
  if (GATEWAY_FAILURE_STATUSES.has(status)) return UNKNOWN_RESULT_FAILURE;
  if (isStatusInClass(status, HTTP_STATUS_CLASS.CLIENT_ERROR)) return ANSWERED_NON_RETRYABLE;

  // Other 5xx and anything outside the table: retrying is the safe default, never `failed`.
  return RECORD_FAILURE;
}

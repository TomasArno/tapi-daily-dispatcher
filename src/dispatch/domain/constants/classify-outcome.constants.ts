import { HTTP_STATUS } from '../../../shared/kernel/index.js';
import type { OutcomeClass } from '../types/classify-outcome.types.js';
import { HEALTH_EFFECT_KIND, OUTCOME_SCOPE, VERDICT } from './outcome-class.constants.js';

/** A 2xx answer. The record is done and the provider is healthy. */
export const SUCCESS: OutcomeClass = {
  verdict: VERDICT.SUCCESS,
  scope: OUTCOME_SCOPE.RECORD,
  healthEffect: { kind: HEALTH_EFFECT_KIND.RESET },
};

/** The API answered and said no for good (4xx, unusable body). The provider itself is fine. */
export const ANSWERED_NON_RETRYABLE: OutcomeClass = {
  verdict: VERDICT.NON_RETRYABLE,
  scope: OUTCOME_SCOPE.RECORD,
  healthEffect: { kind: HEALTH_EFFECT_KIND.RESET },
};

/** A failure on our side of the call that says nothing about the provider's health. */
export const NON_RETRYABLE_NO_EFFECT: OutcomeClass = {
  verdict: VERDICT.NON_RETRYABLE,
  scope: OUTCOME_SCOPE.RECORD,
  healthEffect: { kind: HEALTH_EFFECT_KIND.NONE },
};

/** A transient failure of this record's call that counts toward the circuit breaker. */
export const RECORD_FAILURE: OutcomeClass = {
  verdict: VERDICT.RETRYABLE,
  scope: OUTCOME_SCOPE.RECORD,
  healthEffect: { kind: HEALTH_EFFECT_KIND.RECORD_FAILURE, cooldown: false },
};

/**
 * A call whose result is unknown: our timeout, or a gateway that gave up first (502, 504). The
 * API's lambdas may still be running, so the provider also rests until they surely stopped.
 */
export const UNKNOWN_RESULT_FAILURE: OutcomeClass = {
  ...RECORD_FAILURE,
  healthEffect: { kind: HEALTH_EFFECT_KIND.RECORD_FAILURE, cooldown: true },
};

/** Credentials or configuration (401, 403). Pauses the provider instead of failing every record. */
export const AUTH_FAILURE_STATUSES: ReadonlySet<number> = new Set([
  HTTP_STATUS.UNAUTHORIZED,
  HTTP_STATUS.FORBIDDEN,
]);

/** 4xx answers that are transient for this record (408, 425). */
export const RETRYABLE_CLIENT_STATUSES: ReadonlySet<number> = new Set([
  HTTP_STATUS.REQUEST_TIMEOUT,
  HTTP_STATUS.TOO_EARLY,
]);

/**
 * Answers written by a gateway in front of the API (502, 504). An API Gateway cuts the request
 * before our own timeout does and the lambda behind it keeps running.
 */
export const GATEWAY_FAILURE_STATUSES: ReadonlySet<number> = new Set([
  HTTP_STATUS.BAD_GATEWAY,
  HTTP_STATUS.GATEWAY_TIMEOUT,
]);

/** Answers that ask the whole provider to back off, honouring Retry-After (429, 503). */
export const BACKOFF_STATUSES: ReadonlySet<number> = new Set([
  HTTP_STATUS.TOO_MANY_REQUESTS,
  HTTP_STATUS.SERVICE_UNAVAILABLE,
]);

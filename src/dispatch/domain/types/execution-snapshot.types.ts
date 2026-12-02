import type { BusinessDate, ProviderId, RecordId } from '../../../shared/kernel/index.js';
import type { Verdict } from './classify-outcome.types.js';
import type {
  ATTEMPT_OUTCOME_KIND,
  RESULT_BODY_KIND,
} from '../constants/execution-snapshot.constants.js';
import type { ExecutionStatus } from './execution-status.types.js';

/** How an attempt ended: a call outcome, or `interrupted` when the call was cut off. */
export type AttemptOutcomeKind = (typeof ATTEMPT_OUTCOME_KIND)[keyof typeof ATTEMPT_OUTCOME_KIND];

/** One try at calling the API; open until `finishedAt` is set. */
export interface AttemptRecord {
  readonly number: number;
  readonly startedAt: number;
  readonly finishedAt: number | null;
  readonly outcome: AttemptOutcomeKind | null;
  readonly verdict: Verdict | null;
  readonly httpStatus: number | null;
  readonly durationMs: number | null;
}

/** Large bodies live in PayloadStore; the execution keeps only the reference. */
export type ResultBody =
  | { readonly kind: typeof RESULT_BODY_KIND.INLINE; readonly text: string }
  | {
      readonly kind: typeof RESULT_BODY_KIND.STORED;
      readonly ref: string;
      readonly sizeBytes: number;
    };

/** The final HTTP answer kept for a succeeded or failed execution. */
export interface ExecutionResult {
  readonly httpStatus: number;
  readonly body: ResultBody;
}

/** Persistence shape of the aggregate. `version` is the version it was read at (0 = new). */
export interface ExecutionSnapshot {
  readonly recordId: RecordId;
  readonly businessDate: BusinessDate;
  readonly provider: ProviderId;
  readonly status: ExecutionStatus;
  readonly attemptsStarted: number;
  readonly attempts: readonly AttemptRecord[];
  readonly nextAttemptAt: number | null;
  readonly retryEnqueuedAt: number | null;
  readonly result: ExecutionResult | null;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly version: number;
}

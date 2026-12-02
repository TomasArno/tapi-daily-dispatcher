import type { BusinessDate, ProviderId, RecordId } from '../../../shared/kernel/index.js';
import type { EXECUTION_COMMAND } from '../constants/execution.constants.js';
import type { CallOutcomeKind } from './call-outcome.types.js';
import type { Verdict } from './classify-outcome.types.js';
import type {
  AttemptRecord,
  ExecutionResult,
  ExecutionSnapshot,
} from './execution-snapshot.types.js';

/** Name of a command of the `Execution` aggregate, as reported in transition errors. */
export type ExecutionCommand = (typeof EXECUTION_COMMAND)[keyof typeof EXECUTION_COMMAND];

/** What finishing an attempt records: how the call ended and how it was classified. */
export interface AttemptCompletion {
  readonly attempt: number;
  readonly finishedAt: number;
  readonly outcome: CallOutcomeKind;
  readonly verdict: Verdict;
  readonly httpStatus: number | null;
  readonly durationMs: number | null;
  /** Kept only when the attempt ends the execution as succeeded or failed. */
  readonly result: ExecutionResult | null;
}

/** What a retryable ending needs to decide between retry_scheduled, exhausted and expired. */
export interface RetrySchedule {
  readonly maxAttempts: number;
  readonly deadline: number;
  readonly nextAttemptAt: number;
}

/** What starting the next attempt needs: its number, the instant, the limit and the provider. */
export interface StartAttempt {
  readonly attempt: number;
  readonly now: number;
  readonly maxAttempts: number;
  /** The provider this attempt calls; differs from the stored one after a re-route. */
  readonly provider: ProviderId;
}

/** The business key of an execution plus the provider it currently targets. */
export interface Identity {
  readonly recordId: RecordId;
  readonly businessDate: BusinessDate;
  readonly provider: ProviderId;
}

/** The snapshot with its fields made writable: the aggregate mutates it only from its methods. */
export type State = { -readonly [K in keyof ExecutionSnapshot]: ExecutionSnapshot[K] } & {
  attempts: AttemptRecord[];
};

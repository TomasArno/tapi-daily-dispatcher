import type { ExecutionSnapshot, ExecutionStatus } from '../../../src/dispatch/index.js';
import type { DayReport } from '../../../src/reconciliation/index.js';
import type {
  BusinessDate,
  ExecutionId,
  ProviderId,
  RecordId,
} from '../../../src/shared/kernel/index.js';

/** One call as the internal API saw it. `serverEnd` is when its lambdas stopped working. */
export interface ApiCall {
  readonly seq: number;
  readonly provider: ProviderId;
  readonly executionId: ExecutionId;
  readonly businessDate: BusinessDate;
  readonly attempt: number;
  readonly worker: string;
  readonly start: number;
  readonly serverEnd: number;
  /** When the client stopped waiting (answer, timeout or crash); null if it never did. */
  clientEnd: number | null;
  readonly outcome: string;
}

/** One successful save, with the state the observer had seen before it. */
export interface SaveEvent {
  readonly at: number;
  readonly id: ExecutionId;
  /** The previous saved state, as the observer recorded it (not as the store reports it). */
  readonly previous: ExecutionSnapshot | null;
  /** The version the writer read the aggregate at (0 = creating it). */
  readonly readVersion: number;
  readonly next: ExecutionSnapshot;
}

/** What the observer saw right after ReconcileDay finished for one date (input of I5). */
export interface ReconcileObservation {
  readonly date: BusinessDate;
  readonly at: number;
  readonly report: DayReport;
  /** Catalog at reconciliation time. */
  readonly catalog: readonly RecordId[];
  /** Status of every execution of the date, from the observer's own log. */
  readonly statuses: ReadonlyMap<RecordId, ExecutionStatus>;
}

import type { ExecutionStatus } from '../../../src/dispatch/index.js';
import type { InvariantResult } from './checkers.types.js';

/** One business day as the report shows it. */
export interface DaySummary {
  readonly date: string;
  readonly catalogRecords: number;
  readonly executions: number;
  readonly byStatus: Record<ExecutionStatus, number>;
  /** Records the planner never reached. */
  readonly missing: number;
  /** Records planned that have no execution. */
  readonly unprocessed: number;
  readonly expiredByReconcile: number;
  readonly completionRate: number;
}

/** One provider's load and queue lag over the whole run. */
export interface ProviderSummary {
  readonly provider: string;
  readonly records: number;
  readonly calls: number;
  readonly callsPerHour: number;
  /** Share of the simulated time the API was working for this provider. */
  readonly utilisation: number;
  readonly meanCallMs: number;
  /** From the record's slot to its first attempt starting. */
  readonly maxFirstAttemptLagMs: number;
  readonly p95FirstAttemptLagMs: number;
  /** From a retry's nextAttemptAt to it starting. */
  readonly maxRetryLagMs: number;
}

/** The full report of one scenario run; printed as text or as JSON. */
export interface Report {
  readonly scenario: {
    readonly name: string;
    readonly description: string;
    readonly seed: number;
    readonly days: number;
    readonly records: number;
    readonly providers: number;
    readonly workers: number;
    readonly plannerTickMs: number;
    readonly skew: string;
    readonly expectedViolations: readonly string[];
  };
  readonly verdict: {
    readonly ok: boolean;
    readonly unexpected: readonly string[];
    readonly notDemonstrated: readonly string[];
    readonly crashedTasks: number;
  };
  readonly days: readonly DaySummary[];
  readonly providers: readonly ProviderSummary[];
  readonly totals: {
    readonly calls: number;
    readonly peakCallsPerMinute: number;
    readonly averageCallsPerSecond: number;
    readonly attemptsHistogram: Record<string, number>;
    readonly outcomes: Record<string, number>;
  };
  readonly invariants: readonly InvariantResult[];
  readonly faultsInjected: Record<string, number>;
  readonly system: {
    readonly deadLetters: number;
    readonly messagesLeftInQueue: number;
    readonly staleSaves: number;
    readonly dispositions: Record<string, number>;
    readonly warningsAndErrors: Record<string, number>;
    readonly samples: readonly string[];
    readonly crashedTasks: readonly string[];
    readonly timersFired: number;
  };
}

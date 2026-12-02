import type {
  DrainInbox,
  ExecutionInbox,
  GetExecution,
  GetProviderHealth,
  PauseProvider,
  ProcessExecution,
  PumpDueRetries,
  RecoverStuckExecutions,
  ResumeProvider,
} from '../../../dispatch/index.js';
import type { PlanDueSlots } from '../../../planning/index.js';
import type { ReconcileDay, SummarizeDay } from '../../../reconciliation/index.js';
import type {
  BusinessCalendar,
  Clock,
  DependencyCheck,
  Logger,
  Metrics,
  Random,
} from '../../../shared/kernel/index.js';

/** Overrides for tests, dev databases that do not use the production schemas, and Lambda pools. */
export interface ComposeOptions {
  readonly schema?: string;
  /** Replaces the process's default pool size (the Lambda entries pass LAMBDA_POOL_SIZE). */
  readonly poolSize?: number;
  readonly sourceSchema?: string;
  readonly logger?: Logger;
  readonly metrics?: Metrics;
}

/** An app that holds resources (connection pools, SQS clients) and releases them on `close`. */
export interface Closeable {
  /** Closes the pools and clients the app opened; call once, after the work has stopped. */
  close(): Promise<void>;
}

/** What a long-running process reports at start-up and waits for before it starts working. */
export interface StartupInfo {
  readonly clock: Clock;
  /** Connections this process may open; part of the connection budget in docs/diseno.md §11. */
  readonly poolSize: number;
  /** Checked before the process starts working; the ops API also reports them as readiness. */
  readonly dependencies: readonly DependencyCheck[];
}

/** The shared runtime services every process is built on. */
export interface Runtime {
  readonly clock: Clock;
  readonly random: Random;
  readonly logger: Logger;
  readonly metrics: Metrics;
  readonly calendar: BusinessCalendar;
}

/** What the planner process, the `plan` CLI and the Lambda planner need. */
export interface PlannerApp extends Closeable, StartupInfo {
  readonly logger: Logger;
  readonly planDueSlots: PlanDueSlots;
  readonly pumpDueRetries: PumpDueRetries;
  readonly recoverStuck: RecoverStuckExecutions;
  readonly reconcileDay: ReconcileDay;
}

/** What the worker process and the Lambda worker need. */
export interface WorkerApp extends Closeable, StartupInfo {
  readonly logger: Logger;
  readonly metrics: Metrics;
  readonly drainInbox: DrainInbox;
  readonly processExecution: ProcessExecution;
  readonly inbox: ExecutionInbox;
}

/** What the ops API process needs. */
export interface OpsApp extends Closeable, StartupInfo {
  readonly logger: Logger;
  readonly getExecution: GetExecution;
  readonly getProviderHealth: GetProviderHealth;
  readonly pauseProvider: PauseProvider;
  readonly resumeProvider: ResumeProvider;
  readonly reconcileDay: ReconcileDay;
  readonly summarizeDay: SummarizeDay;
}

/** What the `reconcile` CLI and the Lambda reconcile handler need. */
export interface ReconcileApp extends Closeable {
  readonly logger: Logger;
  readonly clock: Clock;
  readonly calendar: BusinessCalendar;
  readonly reconcileDay: ReconcileDay;
}

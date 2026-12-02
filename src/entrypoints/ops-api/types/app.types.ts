import type {
  GetExecution,
  GetProviderHealth,
  PauseProvider,
  ResumeProvider,
} from '../../../dispatch/index.js';
import type { ReconcileDay, SummarizeDay } from '../../../reconciliation/index.js';
import type {
  Clock,
  DependencyCheck,
  DependencyStatusName,
  Logger,
} from '../../../shared/kernel/index.js';
import type { READINESS_STATUS } from '../constants/app.constants.js';

/** What the ops API needs: the use cases it exposes, the clock and the dependency checks. */
export interface OpsApiDeps {
  readonly clock: Clock;
  readonly logger: Logger;
  /** Which build is running; /health/live reports it. */
  readonly build: { readonly version: string; readonly commit: string };
  /** Unset = closed: every route except the health checks answers 503 (OPS_API_DISABLED). */
  readonly apiKey?: string | undefined;
  readonly getExecution: Pick<GetExecution, 'execute'>;
  readonly getProviderHealth: Pick<GetProviderHealth, 'execute'>;
  readonly pauseProvider: Pick<PauseProvider, 'execute'>;
  readonly resumeProvider: Pick<ResumeProvider, 'execute'>;
  /** POST .../reconcile: the full job (expires open executions, scans the catalog). */
  readonly reconcileDay: Pick<ReconcileDay, 'execute'>;
  /** GET reports: read-only counts, cheap enough to poll. */
  readonly summarizeDay: Pick<SummarizeDay, 'execute'>;
  /** What /health/ready checks; the same checks gate start-up. */
  readonly dependencies: readonly DependencyCheck[];
  /** Longest a readiness probe may take before it counts as down; defaults to 2 s. */
  readonly readinessTimeoutMs?: number;
  /** How long a readiness answer is reused; defaults to 1 s, 0 turns the cache off. */
  readonly readinessCacheMs?: number;
}

/** Overall readiness, as the constant names it. */
export type ReadinessStatus = (typeof READINESS_STATUS)[keyof typeof READINESS_STATUS];

/**
 * The readiness answer: overall status and, per dependency, up or down and how long it took. Why
 * a dependency is down stays in the logs: this route needs no token, so it says no more than a
 * load balancer needs.
 */
export interface ReadinessReport {
  readonly status: ReadinessStatus;
  readonly checks: Readonly<
    Record<string, { readonly status: DependencyStatusName; readonly latencyMs: number }>
  >;
}

import type { Clock, DependencyStatus, Logger } from '../../../shared/kernel/index.js';
import type { STARTUP_FAILURE, STARTUP_OUTCOME } from '../constants/startup.constants.js';

/** One dependency check that ran: its name, what it found and how long it took. */
export interface CheckedDependency {
  readonly name: string;
  readonly result: DependencyStatus;
  readonly latencyMs: number;
}

/** Why start-up gave up, as the constant names it. */
export type StartupFailure = (typeof STARTUP_FAILURE)[keyof typeof STARTUP_FAILURE];

/** How a start-up wait ended: ready, given up (and why), or stopped by a signal. */
export type StartupOutcome =
  | { readonly kind: typeof STARTUP_OUTCOME.READY; readonly attempts: number }
  | {
      readonly kind: typeof STARTUP_OUTCOME.FAILED;
      readonly reason: StartupFailure;
      readonly down: readonly CheckedDependency[];
    }
  | { readonly kind: typeof STARTUP_OUTCOME.ABORTED };

/** Pacing and collaborators of a start-up wait; tests pass a fake clock and an instant sleep. */
export interface StartupOptions {
  readonly deadlineMs: number;
  readonly checkTimeoutMs: number;
  readonly backoff: { readonly baseMs: number; readonly maxMs: number };
  readonly clock: Clock;
  readonly logger: Logger;
  /** Waits between attempts; resolves early when the signal aborts. */
  readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>;
}

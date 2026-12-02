/**
 * How long a process waits for its dependencies before giving up, and how it paces the retries.
 * The deadline stays under the orchestrator's start period (60 s on ECS, see docs/diseno.md §11),
 * so a process that cannot start exits on its own with a clear log instead of being killed by a
 * failed health check with none.
 */
export const STARTUP = {
  DEADLINE_MS: 30_000,
  /** One check may take this long before it counts as unreachable. */
  CHECK_TIMEOUT_MS: 5_000,
  BACKOFF: { baseMs: 500, maxMs: 5_000 },
} as const;

/** How a start-up wait ended. */
export const STARTUP_OUTCOME = {
  READY: 'ready',
  FAILED: 'failed',
  /** A stop signal arrived while waiting. A normal shutdown. */
  ABORTED: 'aborted',
} as const;

/** Why start-up gave up. */
export const STARTUP_FAILURE = {
  PERMANENT: 'permanent',
  DEADLINE: 'deadline',
} as const;

/** Exit code when start-up gives up; the same as the CLIs' failure code. */
export const EXIT_STARTUP_FAILED = 3;

export const EXIT_STOPPED = 0;

/** Separates the `name:problem` pairs of the down dependencies in one log field. */
export const DOWN_LIST_SEPARATOR = ',';

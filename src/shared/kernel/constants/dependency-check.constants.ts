/** Whether a dependency answered a health check as the process needs it. */
export const DEPENDENCY_STATUS = { UP: 'up', DOWN: 'down' } as const;

/**
 * Why a dependency is down. Each check says whether the problem is permanent: waiting will not fix
 * a missing queue or a schema behind the code, so start-up gives up at once instead of retrying.
 */
export const DEPENDENCY_PROBLEM = {
  /** No answer in time, refused or reset. Usually transient (a failover, a slow start). */
  UNREACHABLE: 'unreachable',
  /** The server answered but refused these credentials or this database. */
  ACCESS_DENIED: 'access_denied',
  SCHEMA_BEHIND: 'schema_behind',
  QUEUE_NOT_FOUND: 'queue_not_found',
  /** The configured queue exists but is not FIFO, so per-provider ordering cannot hold. */
  QUEUE_NOT_FIFO: 'queue_not_fifo',
} as const;

/** Names of the dependencies, as logs and the readiness answer show them. */
export const DEPENDENCY_NAME = { DATABASE: 'database', QUEUE: 'queue' } as const;

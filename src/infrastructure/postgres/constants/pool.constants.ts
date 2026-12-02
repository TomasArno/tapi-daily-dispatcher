/** Defaults of the connection pool; every value is bounded (R22). */
export const POOL_DEFAULT = {
  MAX: 10,
  STATEMENT_TIMEOUT_MS: 15_000,
  LOCK_TIMEOUT_MS: 5_000,
  IDLE_IN_TRANSACTION_SESSION_TIMEOUT_MS: 30_000,
  /** Waiting for a free client or a new connection; past it the query fails instead of queueing. */
  CONNECTION_TIMEOUT_MS: 10_000,
  /** An idle client is closed after this, so a quiet process holds no connections. */
  IDLE_TIMEOUT_MS: 30_000,
  /**
   * A client is replaced after this long, busy or not. After an RDS failover or a DNS change the
   * old connections drain within this window instead of living as long as the process.
   */
  MAX_LIFETIME_SECONDS: 1_800,
  /**
   * Client-side bound on top of the server's statement_timeout: when the server never answers (a
   * network partition) the query still fails. A little above the statement timeout so the server's
   * error, which names the cause, normally wins.
   */
  QUERY_TIMEOUT_MARGIN_MS: 5_000,
} as const;

/** Prefix of `application_name`, so `pg_stat_activity` shows which process holds each session. */
export const APPLICATION_NAME_PREFIX = 'tapi-dispatcher';

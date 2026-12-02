/** Connection string, pool size and timeouts in milliseconds; each timeout has a bounded default. */
export interface PoolOptions {
  readonly connectionString: string;
  /** Which process opens the pool (`worker`, `planner`); shown in `pg_stat_activity`. */
  readonly applicationName?: string;
  readonly max?: number;
  readonly statementTimeoutMs?: number;
  readonly lockTimeoutMs?: number;
  readonly idleInTransactionSessionTimeoutMs?: number;
  /**
   * Client-side limit per query. Defaults to the statement timeout plus a margin; `null` turns it
   * off for sessions that lift the statement timeout on purpose (the migrator's index build).
   */
  readonly queryTimeoutMs?: number | null;
  /** Called for errors on idle clients (a dropped connection); without it they are swallowed. */
  readonly onError?: (error: Error) => void;
}

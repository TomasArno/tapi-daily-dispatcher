import pg from 'pg';
import { APPLICATION_NAME_PREFIX, POOL_DEFAULT } from './constants/pool.constants.js';
import type { PoolOptions } from './types/pool.types.js';

/**
 * Timeouts are sent as startup options so every connection has them from its first statement,
 * so no I/O is unbounded (R22). The migrator lifts them for its own session. TCP keep-alive detects a
 * peer that vanished without closing (a failover, a NAT dropping the flow) on idle clients too.
 */
export function createPool(options: PoolOptions): pg.Pool {
  const statement = options.statementTimeoutMs ?? POOL_DEFAULT.STATEMENT_TIMEOUT_MS;
  const lock = options.lockTimeoutMs ?? POOL_DEFAULT.LOCK_TIMEOUT_MS;
  const idleTx =
    options.idleInTransactionSessionTimeoutMs ??
    POOL_DEFAULT.IDLE_IN_TRANSACTION_SESSION_TIMEOUT_MS;
  const queryTimeout =
    options.queryTimeoutMs === undefined
      ? statement + POOL_DEFAULT.QUERY_TIMEOUT_MARGIN_MS
      : options.queryTimeoutMs;
  const pool = new pg.Pool({
    connectionString: options.connectionString,
    application_name: applicationNameOf(options.applicationName),
    max: options.max ?? POOL_DEFAULT.MAX,
    connectionTimeoutMillis: POOL_DEFAULT.CONNECTION_TIMEOUT_MS,
    idleTimeoutMillis: POOL_DEFAULT.IDLE_TIMEOUT_MS,
    maxLifetimeSeconds: POOL_DEFAULT.MAX_LIFETIME_SECONDS,
    keepAlive: true,
    ...(queryTimeout === null ? {} : { query_timeout: queryTimeout }),
    options: [
      `-c statement_timeout=${Math.trunc(statement)}`,
      `-c lock_timeout=${Math.trunc(lock)}`,
      `-c idle_in_transaction_session_timeout=${Math.trunc(idleTx)}`,
    ].join(' '),
  });

  pool.on('error', (error) => options.onError?.(error));

  return pool;
}

/** `tapi-dispatcher:worker`, or the bare prefix when the caller did not say who it is. */
function applicationNameOf(process: string | undefined): string {
  return process === undefined ? APPLICATION_NAME_PREFIX : `${APPLICATION_NAME_PREFIX}:${process}`;
}

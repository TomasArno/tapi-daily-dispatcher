/** Executions read per page when the reconciliation scans the catalog. */
export const RECONCILE_PAGE_SIZE = 500;

/** How many ids of missing records a day report lists. */
export const MISSING_SAMPLE_SIZE = 20;

/** Executions handled per pass by the retry pump and the stuck-execution recovery. */
export const MAINTENANCE_BATCH_SIZE = 500;

/** Pool size of the planner and the ops API, which run one statement at a time. */
export const DEFAULT_POOL_SIZE = 5;

/** Pool size of the reconcile CLI and Lambda, which scan the catalog and the executions without parallelism. */
export const RECONCILE_POOL_SIZE = 3;

/** Upper bound of the worker pool, whatever concurrency and batch size are configured. */
export const MAX_WORKER_POOL_SIZE = 30;

/**
 * Pool sizes of the Lambda entries, far below those of the long-running processes. Lambda scales by adding
 * instances, each with its own pool, so a Fargate-sized pool would multiply into hundreds of
 * connections. The worker handler runs message groups in parallel, but each statement is short and
 * no connection is held across the internal API call, so a few connections serve a batch. In AWS
 * the functions connect through RDS Proxy, which multiplexes these onto a bounded set.
 */
export const LAMBDA_POOL_SIZE = { WORKER: 3, SCHEDULED: 2 } as const;

/** Service name of the ops API in logs and in `pg_stat_activity`. */
export const OPS_API_SERVICE = 'ops-api';

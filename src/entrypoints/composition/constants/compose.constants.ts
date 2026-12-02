/** Executions read per page when the reconciliation scans the catalog. */
export const RECONCILE_PAGE_SIZE = 500;

/** How many ids of missing records a day report lists. */
export const MISSING_SAMPLE_SIZE = 20;

/** Executions handled per pass by the retry pump and the stuck-execution recovery. */
export const MAINTENANCE_BATCH_SIZE = 500;

/** Pool size of the planner, which runs one statement at a time. */
export const DEFAULT_POOL_SIZE = 5;

/** Pool size of the reconcile CLI and Lambda, which scan the catalog and the executions without parallelism. */
export const RECONCILE_POOL_SIZE = 3;

/** Upper bound of the worker pool, whatever concurrency is configured. */
export const MAX_WORKER_POOL_SIZE = 30;

/**
 * Pool sizes of the Lambda entries, far below those of the long-running processes. Lambda scales by adding
 * instances, each with its own pool, so a Fargate-sized pool would multiply into hundreds of
 * connections. The worker handler runs message groups in parallel, but each statement is short and
 * no connection is held across the internal API call, so a few connections serve a batch. The
 * scheduled functions run one instance at a time and connect directly. A worker moved to Lambda
 * would scale out and need RDS Proxy in front of the database.
 */
export const LAMBDA_POOL_SIZE = { WORKER: 3, SCHEDULED: 2 } as const;

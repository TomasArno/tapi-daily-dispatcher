/** SQS FIFO queues the demo deletes so a rerun gets a fresh five-minute deduplication window. */
export const DEMO_QUEUES = ['dispatch.fifo', 'dispatch-dlq.fifo'];

/** Wipes the dispatcher's state so a rerun starts from a clean day. */
export const RESET_STATE_SQL =
  'TRUNCATE dispatcher.executions, dispatcher.planner_state, dispatcher.provider_leases, dispatcher.provider_health, dispatcher.payloads';

/** The personality the demo gives four providers: failure rates and a long hang. */
export const PROVIDER_PERSONALITIES = {
  providers: {
    'provider-02': { p400: 0.15 },
    'provider-03': { p500: 0.15 },
    'provider-04': { p429: 0.15, retryAfterSeconds: 2 },
    'provider-05': { pHang: 0.15, hangMs: 3500 },
  },
};

export const POLL_INTERVAL_MS = 3_000;

/** Services that must be healthy before the catalog is seeded. */
export const BASE_SERVICES = ['postgres', 'elasticmq', 'mock-api'];

/** Services started once the catalog is seeded. */
export const DAY_SERVICES = ['planner', 'worker'];

export const MOCK_TABLE_HEADER = 'provider      calls  maxInFlight  violations  byStatus';

/** How the demo's connection is named in `pg_stat_activity`. */
export const DEMO_APPLICATION_NAME = 'demo';

/** Connections the demo opens: SummarizeDay runs its two aggregate queries in parallel. */
export const DEMO_POOL_SIZE = 2;

/** The compose stack leaves BUSINESS_DAY_START_OFFSET_MINUTES at its default: days start at 00:00 UTC. */
export const STACK_DAY_START_OFFSET_MINUTES = 0;

/** Entrypoint of the planner CLI inside the `cli` service. */
export const CLI_PLAN = 'dist/entrypoints/cli/plan.js';

/** Entrypoint of the reconcile CLI inside the `cli` service. */
export const CLI_RECONCILE = 'dist/entrypoints/cli/reconcile.js';

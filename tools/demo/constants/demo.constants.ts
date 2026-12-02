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
export const DAY_SERVICES = ['ops-api', 'planner', 'worker'];

export const MOCK_TABLE_HEADER = 'provider      calls  maxInFlight  violations  byStatus';

/** How the ops API is named in the error raised when it answers with an unexpected status. */
export const OPS_API_LABEL = 'ops API';

/** Entrypoint of the planner CLI inside the `cli` service. */
export const CLI_PLAN = 'dist/entrypoints/cli/plan.js';

/** Entrypoint of the reconcile CLI inside the `cli` service. */
export const CLI_RECONCILE = 'dist/entrypoints/cli/reconcile.js';

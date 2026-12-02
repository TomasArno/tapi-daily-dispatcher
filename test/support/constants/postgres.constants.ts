/** Connection string of the local Postgres; CI and the stack set DATABASE_URL to override it. */
export const DATABASE_URL =
  process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/dispatcher';

/** Tables `reset` empties in each test schema, including the test's own copy of the source `queries`. */
export const OWN_TABLES = [
  'executions',
  'provider_leases',
  'provider_health',
  'planner_state',
  'payloads',
  'queries',
];

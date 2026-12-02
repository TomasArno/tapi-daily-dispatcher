import type { Section } from '../types/env.types.js';

/**
 * Digits only (optionally negative), surrounding whitespace ignored. `z.coerce.number()` would
 * accept "0x10" and "1e1" and turn a blank value into 0.
 */
export const INTEGER = /^-?\d+$/;

/**
 * SQS long-polls in whole seconds, at most 20. Below one second a receive on an empty queue
 * returns at once and the worker loop spins.
 */
export const MIN_WORKER_WAIT_MS = 1_000;
export const MAX_WORKER_WAIT_MS = 20_000;

/** Names of the configuration sections; each is a key of `SectionConfigs`. */
export const SECTION = {
  DATABASE: 'database',
  SQS: 'sqs',
  INTERNAL_API: 'internalApi',
  PLANNER: 'planner',
  WORKER: 'worker',
  OPS: 'ops',
} as const;

/** Zod issue code of a missing or mistyped value. */
export const ZOD_INVALID_TYPE = 'invalid_type';

export const NODE_ERROR_CODE = {
  NOT_FOUND: 'ENOENT',
} as const;

/** Which sections each process needs. */
export const PROFILES = {
  planner: [SECTION.DATABASE, SECTION.SQS, SECTION.PLANNER],
  worker: [SECTION.DATABASE, SECTION.SQS, SECTION.INTERNAL_API, SECTION.WORKER],
  'ops-api': [SECTION.DATABASE, SECTION.OPS],
  migrate: [SECTION.DATABASE, SECTION.SQS],
  seed: [SECTION.DATABASE],
  reconcile: [SECTION.DATABASE],
  plan: [SECTION.DATABASE, SECTION.SQS, SECTION.PLANNER],
  'lambda-planner': [SECTION.DATABASE, SECTION.SQS, SECTION.PLANNER],
  'lambda-worker': [SECTION.DATABASE, SECTION.SQS, SECTION.INTERNAL_API, SECTION.WORKER],
  'lambda-reconcile': [SECTION.DATABASE],
} as const satisfies Record<string, readonly Section[]>;

/** Variable and value that mark a production build; the production guards apply only there. */
export const NODE_ENV_KEY = 'NODE_ENV';
export const PRODUCTION_ENV = 'production';

/**
 * The production image also runs the local Docker demo, against Postgres without TLS and
 * ElasticMQ. `DEPLOYMENT_ENV=local` says so explicitly and lifts the production guards; anything
 * else, unset included, keeps them, so forgetting a variable in AWS cannot switch them off.
 */
export const DEPLOYMENT_ENV_KEY = 'DEPLOYMENT_ENV';
export const LOCAL_DEPLOYMENT = 'local';

/**
 * Processes that only ever run in AWS. The Lambda runtime does not set `NODE_ENV`, so for these
 * the production guards apply whatever it says.
 */
export const AWS_ONLY_PROCESSES: ReadonlySet<string> = new Set([
  'lambda-planner',
  'lambda-worker',
  'lambda-reconcile',
]);

/** Ops API keys shipped in compose files and demo tooling; never acceptable in production. */
export const KNOWN_DEMO_OPS_API_KEYS: readonly string[] = ['demo-ops-key-0123456789'];

/** Query parameter of a Postgres URL that sets the TLS mode, and the modes that enforce TLS. */
export const SSL_MODE_PARAM = 'sslmode';
export const TLS_ENFORCING_SSL_MODES: readonly string[] = ['require', 'verify-ca', 'verify-full'];

/** Build identity when the image did not stamp one: running from source, tests. */
export const BUILD_DEFAULT = { VERSION: 'dev', COMMIT: 'unknown' } as const;

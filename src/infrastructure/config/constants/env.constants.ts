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

/**
 * Lanes of a worker process by default and at most. Each lane keeps one long poll open and the
 * SDK's HTTP handler has 50 sockets, which also serve the acks and holds.
 */
export const DEFAULT_WORKER_CONCURRENCY = 16;
export const MAX_WORKER_CONCURRENCY = 40;

/** Names of the configuration sections; each is a key of `SectionConfigs`. */
export const SECTION = {
  DATABASE: 'database',
  SQS: 'sqs',
  INTERNAL_API: 'internalApi',
  PLANNER: 'planner',
  WORKER: 'worker',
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

/** Query parameter of a Postgres URL that sets the TLS mode, and the modes that enforce TLS. */
export const SSL_MODE_PARAM = 'sslmode';
export const TLS_ENFORCING_SSL_MODES: readonly string[] = ['require', 'verify-ca', 'verify-full'];

/**
 * With this parameter node-postgres reads `sslmode=require` the way libpq does: the connection is
 * encrypted and the server certificate is not verified.
 */
export const LIBPQ_COMPAT_PARAM = 'uselibpqcompat';
export const LIBPQ_COMPAT_ON = 'true';

/** The only scheme the internal API may be called with in production. */
export const HTTPS_PROTOCOL = 'https:';

/** What each production guard says. They name the variable and never echo its value. */
export const PRODUCTION_PROBLEM = {
  DATABASE_WITHOUT_TLS:
    'DATABASE_URL: must set sslmode=require, verify-ca or verify-full in production',
  DATABASE_LIBPQ_COMPAT:
    'DATABASE_URL: must not set uselibpqcompat=true in production (the server certificate would not be verified)',
  SQS_ENDPOINT_SET:
    'SQS_ENDPOINT: must be unset in production (the AWS SDK resolves the real endpoint)',
  INTERNAL_API_NOT_HTTPS: 'INTERNAL_API_BASE_URL: must be https in production',
} as const;

/** Build identity when the image did not stamp one: running from source, tests. */
export const BUILD_DEFAULT = { VERSION: 'dev', COMMIT: 'unknown' } as const;

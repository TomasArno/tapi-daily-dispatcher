import { z } from 'zod';
import { DEFAULT_DISPATCH_POLICY } from '../../../dispatch/index.js';
import { PINO_LOG_LEVEL } from '../../observability/index.js';
import {
  BUILD_DEFAULT,
  MAX_WORKER_WAIT_MS,
  MIN_WORKER_WAIT_MS,
} from '../constants/env.constants.js';
import { int } from '../utils/env.utils.js';

/**
 * Environment variables of spec §11. Defaults for the dispatch policy come from
 * DEFAULT_DISPATCH_POLICY so the numbers live in one place.
 */
const url = z.url();

export const baseSchema = z.object({
  LOG_LEVEL: z.enum(PINO_LOG_LEVEL).default(PINO_LOG_LEVEL.INFO),
  // Stamped into the image at build time (Dockerfile build args); unset when running from source.
  APP_VERSION: z.string().min(1).default(BUILD_DEFAULT.VERSION),
  GIT_SHA: z.string().min(1).default(BUILD_DEFAULT.COMMIT),
  BUSINESS_DAY_START_OFFSET_MINUTES: int(0, -1439, 1439),
  REQUEST_TIMEOUT_MS: int(DEFAULT_DISPATCH_POLICY.requestTimeoutMs, 1),
  DOWNSTREAM_MAX_DURATION_MS: int(DEFAULT_DISPATCH_POLICY.downstreamMaxDurationMs),
  LEASE_TTL_MS: int(DEFAULT_DISPATCH_POLICY.leaseTtlMs, 1),
  QUEUE_VISIBILITY_TIMEOUT_MS: int(DEFAULT_DISPATCH_POLICY.queueVisibilityTimeoutMs, 1),
  MAX_ATTEMPTS: int(DEFAULT_DISPATCH_POLICY.maxAttempts, 1),
  RETRY_BASE_DELAY_MS: int(DEFAULT_DISPATCH_POLICY.retryBaseDelayMs, 1),
  RETRY_MIN_DELAY_MS: int(DEFAULT_DISPATCH_POLICY.retryMinDelayMs),
  RETRY_MAX_DELAY_MS: int(DEFAULT_DISPATCH_POLICY.retryMaxDelayMs),
  BREAKER_FAILURE_THRESHOLD: int(DEFAULT_DISPATCH_POLICY.breakerFailureThreshold, 1),
  BREAKER_BASE_OPEN_MS: int(DEFAULT_DISPATCH_POLICY.breakerBaseOpenMs),
  BREAKER_MAX_OPEN_MS: int(DEFAULT_DISPATCH_POLICY.breakerMaxOpenMs),
  THROTTLE_BASE_PAUSE_MS: int(DEFAULT_DISPATCH_POLICY.throttleBasePauseMs),
  THROTTLE_MAX_PAUSE_MS: int(DEFAULT_DISPATCH_POLICY.throttleMaxPauseMs),
  MAX_HOLDS_PER_MESSAGE: int(DEFAULT_DISPATCH_POLICY.maxHoldsPerMessage, 1),
  MAX_HOLD_MS: int(DEFAULT_DISPATCH_POLICY.maxHoldMs),
  LEASE_CONFLICT_HOLD_MS: int(DEFAULT_DISPATCH_POLICY.leaseConflictHoldMs),
  STALE_HOLD_MS: int(DEFAULT_DISPATCH_POLICY.staleHoldMs),
  REQUEUE_GRACE_MS: int(DEFAULT_DISPATCH_POLICY.requeueGraceMs),
  STUCK_AFTER_MS: int(DEFAULT_DISPATCH_POLICY.stuckAfterMs),
  MAX_INLINE_RESPONSE_BYTES: int(DEFAULT_DISPATCH_POLICY.maxInlineResponseBytes),
});

export const sectionSchemas = {
  database: z.object({ DATABASE_URL: z.string().min(1) }),
  sqs: z.object({
    SQS_REGION: z.string().min(1),
    SQS_QUEUE_URL: url,
    // Unset on AWS (the default endpoint is used); set for ElasticMQ.
    SQS_ENDPOINT: url.optional(),
  }),
  internalApi: z.object({ INTERNAL_API_BASE_URL: url }),
  planner: z.object({
    PLANNER_TICK_MS: int(15_000, 1),
    PLANNER_MAX_RUN_MS: int(50_000, 1),
    PLANNER_PAGE_SIZE: int(500, 1),
  }),
  worker: z.object({
    WORKER_CONCURRENCY: int(4, 1),
    WORKER_MAX_MESSAGES: int(10, 1, 10),
    WORKER_WAIT_MS: int(10_000, MIN_WORKER_WAIT_MS, MAX_WORKER_WAIT_MS),
  }),
  ops: z.object({
    // Closed by default: without a key every route except /health answers 503.
    OPS_API_KEY: z.string().min(16, 'must be at least 16 characters').optional(),
    OPS_API_PORT: int(8080, 1, 65_535),
  }),
} as const;

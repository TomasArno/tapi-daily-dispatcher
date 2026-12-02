import { HTTP_STATUS } from '../../../shared/kernel/index.js';
import { MEDIA_TYPE } from '../../../infrastructure/http/index.js';
import type { ProblemCode } from '../types/problem.types.js';
import { PROBLEM_CODE } from './problem.constants.js';

/** Correlation ids a caller may supply in `x-correlation-id`; anything else is replaced. */
export const CORRELATION_ID = /^[A-Za-z0-9._-]{1,64}$/;

/** Media type of every error body (RFC 7807). */
export const PROBLEM_JSON = `${MEDIA_TYPE.PROBLEM_JSON}; charset=utf-8`;

/** Largest request body accepted, in bytes. The only body is a small pause request. */
export const BODY_LIMIT_BYTES = 4_096;

/** Longest a readiness probe may take before it counts as down, in milliseconds. */
export const DEFAULT_READINESS_TIMEOUT_MS = 2_000;

/**
 * How long a readiness answer is reused. Load balancers, the container check and people all poll
 * readiness; within this window they share one round of probes instead of each opening its own
 * query, so a burst of checks cannot load a database that is already struggling.
 */
export const DEFAULT_READINESS_CACHE_MS = 1_000;

/** Fastify client errors that have their own problem code; any other 4xx is a malformed request. */
export const STATUS_PROBLEMS: Readonly<Record<number, ProblemCode>> = {
  [HTTP_STATUS.PAYLOAD_TOO_LARGE]: PROBLEM_CODE.PAYLOAD_TOO_LARGE,
  [HTTP_STATUS.UNSUPPORTED_MEDIA_TYPE]: PROBLEM_CODE.UNSUPPORTED_REQUEST,
};

export const LIVENESS_STATUS = { UP: 'up' } as const;

export const READINESS_STATUS = { READY: 'ready', NOT_READY: 'not_ready' } as const;

/**
 * Paths that skip authentication so probes can call them without a token. Liveness answers from
 * memory and is what the container health check calls, so a database outage does not get every task
 * restarted. Readiness checks the dependencies and is what the load balancer calls, so a task
 * that cannot serve is only taken out of rotation.
 */
export const HEALTH_PATH = { LIVENESS: '/health/live', READINESS: '/health/ready' } as const;

export const MS_PER_SECOND = 1_000;

/** Listens on every interface. Inside the container, the port mapping or the load balancer decides what is exposed. */
export const LISTEN_HOST = '0.0.0.0';

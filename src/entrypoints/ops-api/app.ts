import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import Fastify from 'fastify';
import { PROVIDER_HEALTH_ERROR_KIND, RESULT_BODY_KIND } from '../../dispatch/index.js';
import type { ExecutionSnapshot } from '../../dispatch/index.js';
import { HTTP_HEADER } from '../../infrastructure/http/index.js';
import {
  HTTP_STATUS,
  HTTP_STATUS_CLASS,
  LOG_LEVEL,
  describeError,
  isStatusInClass,
} from '../../shared/kernel/index.js';
import type { LogLevel } from '../../shared/kernel/index.js';
import {
  BODY_LIMIT_BYTES,
  CORRELATION_ID,
  DEFAULT_READINESS_CACHE_MS,
  DEFAULT_READINESS_TIMEOUT_MS,
  HEALTH_PATH,
  LIVENESS_STATUS,
  MS_PER_SECOND,
  PROBLEM_JSON,
  READINESS_STATUS,
  STATUS_PROBLEMS,
} from './constants/app.constants.js';
import type { OpsApiDeps } from './types/app.types.js';
import { bearerToken, tokenMatches } from './bearer-auth.js';
import { PROBLEM_CODE } from './constants/problem.constants.js';
import { ApiProblem, problemBody } from './problem.js';
import { bearerChallenge, executionNotFoundDetail } from './utils/problem.utils.js';
import { CachedReadiness, probeReadiness } from './readiness.js';
import { parseRequest } from './utils/request.utils.js';
import { INCLUDE_BODY_FLAG } from './constants/request.constants.js';
import {
  MAX_PAUSE_MS,
  executionParams,
  executionQuery,
  pauseBody,
  providerParams,
  reportParams,
} from './schemas/request.schemas.js';

/**
 * Spec §10. Authentication runs as an onRequest hook, so it also guards unknown routes: an
 * unauthenticated caller learns nothing about which paths exist.
 */
export function buildOpsApi(deps: OpsApiDeps): FastifyInstance {
  const app = Fastify({
    logger: false,
    bodyLimit: BODY_LIMIT_BYTES,
    genReqId: (request) => {
      const supplied = request.headers[HTTP_HEADER.CORRELATION_ID];

      return typeof supplied === 'string' && CORRELATION_ID.test(supplied)
        ? supplied
        : randomUUID();
    },
  });

  app.addHook('onRequest', (request, reply, done) => {
    void reply.header(HTTP_HEADER.CORRELATION_ID, request.id);
    done();
  });

  app.addHook('onRequest', (request, _reply, done) => {
    if (isHealthPath(request.url)) {
      done();

      return;
    }

    if (deps.apiKey === undefined) {
      done(new ApiProblem(PROBLEM_CODE.OPS_API_DISABLED));

      return;
    }

    const token = bearerToken(request.headers[HTTP_HEADER.AUTHORIZATION]);

    if (token === null || !tokenMatches(token, deps.apiKey)) {
      done(new ApiProblem(PROBLEM_CODE.UNAUTHORIZED, undefined, bearerChallenge()));

      return;
    }

    done();
  });

  app.addHook('onResponse', (request, reply, done) => {
    deps.logger[logLevelOf(reply.statusCode, isHealthPath(request.url))]('request handled', {
      method: request.method,
      route: request.routeOptions.url ?? null,
      status: reply.statusCode,
      durationMs: Math.round(reply.elapsedTime),
      correlationId: request.id,
    });
    done();
  });

  app.setNotFoundHandler((request, reply) => {
    sendProblem(reply, request, new ApiProblem(PROBLEM_CODE.ROUTE_NOT_FOUND));
  });

  app.setErrorHandler((error: unknown, request, reply) => {
    if (error instanceof ApiProblem) {
      sendProblem(reply, request, error);

      return;
    }

    // A ZodError reaching here did not come from the request (those become ApiProblem in
    // parseRequest): it is a stored row that failed validation, an internal error like any other.
    const status = statusCodeOf(error);
    const known = status === undefined ? undefined : STATUS_PROBLEMS[status];

    if (known !== undefined) {
      sendProblem(reply, request, new ApiProblem(known));
    } else if (status !== undefined && isStatusInClass(status, HTTP_STATUS_CLASS.CLIENT_ERROR)) {
      // Malformed JSON and the like. `JSON.parse` quotes the input in its message, so the answer
      // carries only the catalog text and the log only the parser's error name and code.
      const { errorName, errorCode } = describeError(error);

      deps.logger.warn('malformed request', { correlationId: request.id, errorName, errorCode });
      sendProblem(reply, request, new ApiProblem(PROBLEM_CODE.MALFORMED_REQUEST));
    } else {
      // Unknown failure: everything goes to the logs, the caller gets the generic catalog entry.
      deps.logger.error('unhandled error in ops API', {
        correlationId: request.id,
        ...describeError(error),
      });
      sendProblem(reply, request, new ApiProblem(PROBLEM_CODE.INTERNAL_ERROR));
    }
  });

  registerHealth(app, deps);
  registerRoutes(app, deps);

  return app;
}

/** The HTTP status Fastify attached to an error (413, 415, 400...), when it has one. */
function statusCodeOf(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null || !('statusCode' in error)) return undefined;

  return typeof error.statusCode === 'number' ? error.statusCode : undefined;
}

/**
 * Severity of a request's log line: server errors need attention, client errors are notable. A
 * successful health check is debug: probes call every few seconds and would bury the real traffic.
 */
function logLevelOf(status: number, healthCheck: boolean): LogLevel {
  if (isStatusInClass(status, HTTP_STATUS_CLASS.SERVER_ERROR)) return LOG_LEVEL.ERROR;
  if (isStatusInClass(status, HTTP_STATUS_CLASS.CLIENT_ERROR)) return LOG_LEVEL.WARN;

  return healthCheck ? LOG_LEVEL.DEBUG : LOG_LEVEL.INFO;
}

/** Health endpoints skip authentication: load balancers and probes call them without a token. */
function isHealthPath(url: string): boolean {
  const path = url.split('?')[0] ?? '';

  return path === HEALTH_PATH.LIVENESS || path === HEALTH_PATH.READINESS;
}

/** Answers with the problem as `application/problem+json`, plus the headers it carries. */
function sendProblem(reply: FastifyReply, request: FastifyRequest, problem: ApiProblem): void {
  for (const [name, value] of Object.entries(problem.headers)) void reply.header(name, value);
  void reply
    .status(problem.status)
    .type(PROBLEM_JSON)
    .send(problemBody(problem.code, problem.detail, request.id));
}

/**
 * /health/live answers from memory: while the process can reply, it is alive, whatever its
 * dependencies are doing. /health/ready answers 503 while a dependency is down, cached and
 * single-flight (see CachedReadiness).
 */
function registerHealth(app: FastifyInstance, deps: OpsApiDeps): void {
  const startedAt = deps.clock.now();
  const readiness = new CachedReadiness(
    () =>
      probeReadiness(
        deps.dependencies,
        deps.readinessTimeoutMs ?? DEFAULT_READINESS_TIMEOUT_MS,
        deps,
      ),
    deps.clock,
    deps.readinessCacheMs ?? DEFAULT_READINESS_CACHE_MS,
  );

  app.get(HEALTH_PATH.LIVENESS, () => ({
    status: LIVENESS_STATUS.UP,
    version: deps.build.version,
    commit: deps.build.commit,
    uptimeSeconds: Math.floor((deps.clock.now() - startedAt) / MS_PER_SECOND),
  }));
  app.get(HEALTH_PATH.READINESS, async (_request, reply) => {
    const report = await readiness.current();

    return reply
      .status(
        report.status === READINESS_STATUS.READY ? HTTP_STATUS.OK : HTTP_STATUS.SERVICE_UNAVAILABLE,
      )
      .send(report);
  });
}

/** The versioned routes: reports, executions and provider pause/resume. */
function registerRoutes(app: FastifyInstance, deps: OpsApiDeps): void {
  // A GET must be safe and cheap: counts only. Expiring and scanning the catalog is a POST.
  app.get('/v1/reports/:date', async (request) => {
    const { date } = parseRequest(reportParams, request.params);

    return deps.summarizeDay.execute(date);
  });

  app.post('/v1/reports/:date/reconcile', async (request) => {
    const { date } = parseRequest(reportParams, request.params);

    return deps.reconcileDay.execute(date);
  });

  app.get('/v1/executions/:date/:recordId', async (request) => {
    const { date, recordId } = parseRequest(executionParams, request.params);
    const { includeBody } = parseRequest(executionQuery, request.query);
    const snapshot = await deps.getExecution.execute(date, recordId);

    if (snapshot === null) {
      throw new ApiProblem(
        PROBLEM_CODE.EXECUTION_NOT_FOUND,
        executionNotFoundDetail(recordId, date),
      );
    }

    return presentExecution(snapshot, includeBody === INCLUDE_BODY_FLAG.TRUE);
  });

  app.get('/v1/providers/:provider', async (request) => {
    const { provider } = parseRequest(providerParams, request.params);

    return deps.getProviderHealth.execute(provider);
  });

  app.post('/v1/providers/:provider/pause', async (request) => {
    const { provider } = parseRequest(providerParams, request.params);
    const body = parseRequest(pauseBody, request.body ?? {});
    const now = deps.clock.now();
    const until = body.until === undefined ? now + (body.forMs ?? 0) : Date.parse(body.until);

    // The same bound as forMs: an operator typo must not silence a provider for years.
    if (until - now > MAX_PAUSE_MS) {
      throw new ApiProblem(
        PROBLEM_CODE.VALIDATION_ERROR,
        `until: must be at most ${MAX_PAUSE_MS} ms ahead`,
      );
    }

    const result = await deps.pauseProvider.execute(provider, until);

    if (!result.ok) {
      switch (result.error.kind) {
        case PROVIDER_HEALTH_ERROR_KIND.UNTIL_NOT_IN_FUTURE:
          throw new ApiProblem(PROBLEM_CODE.PAUSE_UNTIL_NOT_IN_FUTURE);
        case PROVIDER_HEALTH_ERROR_KIND.CONFLICT:
          throw new ApiProblem(PROBLEM_CODE.PROVIDER_HEALTH_CONFLICT);
      }
    }

    return deps.getProviderHealth.execute(provider);
  });

  app.post('/v1/providers/:provider/resume', async (request) => {
    const { provider } = parseRequest(providerParams, request.params);
    const result = await deps.resumeProvider.execute(provider);

    if (!result.ok) throw new ApiProblem(PROBLEM_CODE.PROVIDER_HEALTH_CONFLICT);

    return deps.getProviderHealth.execute(provider);
  });
}

/**
 * The stored API response can hold customer data, so it is left out unless asked for with
 * `?includeBody=true`; the size is always shown.
 */
function presentExecution(snapshot: ExecutionSnapshot, includeBody: boolean) {
  if (snapshot.result === null || includeBody) return snapshot;

  const { body } = snapshot.result;

  return {
    ...snapshot,
    result: {
      httpStatus: snapshot.result.httpStatus,
      body:
        body.kind === RESULT_BODY_KIND.INLINE
          ? {
              kind: RESULT_BODY_KIND.INLINE,
              sizeBytes: Buffer.byteLength(body.text),
              omitted: true,
            }
          : { ...body, omitted: true },
    },
  };
}

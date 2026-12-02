import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  Execution,
  GetExecution,
  GetProviderHealth,
  PauseProvider,
  ResumeProvider,
} from '../../dispatch/index.js';
import { ReconcileDay, SummarizeDay } from '../../reconciliation/index.js';
import {
  DEPENDENCY_PROBLEM,
  DEPENDENCY_STATUS,
  executionIdOf,
  toRecordId,
} from '../../shared/kernel/index.js';
import type { DependencyCheck, DependencyStatus } from '../../shared/kernel/index.js';
import {
  ACME,
  DAY_START,
  TODAY,
  dispatchWorld,
  record,
} from '../../../test/support/dispatch-world.js';
import { buildOpsApi } from './app.js';
import { MAX_PAUSE_MS } from './schemas/request.schemas.js';
import type { OpsApiDeps } from './types/app.types.js';

const KEY = 'correct-horse-battery-staple';
const UP: DependencyStatus = { status: DEPENDENCY_STATUS.UP };
const SCHEMA_BEHIND: DependencyStatus = {
  status: DEPENDENCY_STATUS.DOWN,
  problem: DEPENDENCY_PROBLEM.SCHEMA_BEHIND,
  permanent: true,
};

/** A database check that answers with `check` and counts how often it was asked. */
function dependency(check: () => Promise<DependencyStatus>): DependencyCheck & { calls: number } {
  return {
    name: 'database',
    calls: 0,
    check() {
      this.calls += 1;

      return check();
    },
  };
}

const AUTH = { authorization: `Bearer ${KEY}` };

function build(overrides: Partial<OpsApiDeps> = {}) {
  const world = dispatchWorld({ startAt: DAY_START + 3_600_000 });
  const app = buildOpsApi({
    clock: world.clock,
    logger: world.logger,
    apiKey: KEY,
    getExecution: new GetExecution({ executions: world.executions }),
    getProviderHealth: new GetProviderHealth({ clock: world.clock, health: world.health }),
    pauseProvider: new PauseProvider({
      clock: world.clock,
      logger: world.logger,
      health: world.health,
    }),
    resumeProvider: new ResumeProvider({ logger: world.logger, health: world.health }),
    reconcileDay: new ReconcileDay({
      clock: world.clock,
      logger: world.logger,
      metrics: world.metrics,
      calendar: world.calendar,
      catalog: world.catalog,
      executions: world.executions,
      options: { pageSize: 10, missingSampleSize: 5 },
    }),
    summarizeDay: new SummarizeDay(world),
    build: { version: '1.4.0', commit: 'abc1234' },
    dependencies: [dependency(() => Promise.resolve(UP))],
    ...overrides,
  });

  return { app, world };
}

let open: { close(): Promise<unknown> } | undefined;

afterEach(async () => {
  await open?.close();
  open = undefined;
});

const get = async (url: string, headers: Record<string, string> = AUTH, overrides = {}) => {
  const built = build(overrides);

  open = built.app;

  return { ...built, response: await built.app.inject({ method: 'GET', url, headers }) };
};

describe('closed by default', () => {
  it('answers 503 on every route but the health checks when no key is configured', async () => {
    const { app } = build({ apiKey: undefined });

    open = app;

    for (const url of ['/v1/providers/acme', '/v1/reports/2026-11-30', '/nope']) {
      const response = await app.inject({ method: 'GET', url, headers: AUTH });

      expect(response.statusCode).toBe(503);
      expect(response.json()).toMatchObject({ code: 'OPS_API_DISABLED', status: 503 });
    }

    const reconcile = await app.inject({
      method: 'POST',
      url: '/v1/reports/2026-11-30/reconcile',
      headers: AUTH,
    });

    expect(reconcile.statusCode).toBe(503);
    expect((await app.inject({ method: 'GET', url: '/health/live' })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/health/ready' })).statusCode).toBe(200);
  });
});

describe('bearer authentication', () => {
  it('rejects a missing, malformed or wrong token with 401 and a challenge', async () => {
    for (const headers of [{}, { authorization: 'Basic abc' }, { authorization: 'Bearer nope' }]) {
      const { response } = await get('/v1/providers/acme', headers);

      expect(response.statusCode).toBe(401);
      expect(response.headers['www-authenticate']).toBe('Bearer');
      expect(response.json()).toMatchObject({ code: 'UNAUTHORIZED' });
    }
  });

  it('guards unknown routes too, so paths are not discoverable', async () => {
    const { response } = await get('/v1/secret', {});

    expect(response.statusCode).toBe(401);
  });

  it('accepts the right token', async () => {
    const { response } = await get('/v1/providers/acme');

    expect(response.statusCode).toBe(200);
  });
});

describe('problem responses', () => {
  it('uses an RFC 7807 body with code and correlation id echoed from the request', async () => {
    const { response } = await get('/v1/reports/not-a-date', {
      ...AUTH,
      'x-correlation-id': 'req-123',
    });

    expect(response.statusCode).toBe(400);
    expect(response.headers['content-type']).toContain('application/problem+json');
    expect(response.headers['x-correlation-id']).toBe('req-123');
    expect(response.json()).toEqual({
      type: 'urn:tapi-dispatcher:problem:validation-error',
      title: 'Invalid request',
      status: 400,
      detail: expect.stringContaining('date') as string,
      code: 'VALIDATION_ERROR',
      correlationId: 'req-123',
    });
  });

  it('generates a correlation id when none is supplied or it is malformed', async () => {
    const { response } = await get('/nope', { ...AUTH, 'x-correlation-id': 'bad id!' });

    expect(response.statusCode).toBe(404);
    expect(response.json<{ correlationId: string }>().correlationId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('turns an unexpected failure into a generic 500 that leaks nothing', async () => {
    const { response } = await get('/v1/providers/acme', AUTH, {
      getProviderHealth: { execute: () => Promise.reject(new Error('password=hunter2')) },
    });

    expect(response.statusCode).toBe(500);
    expect(JSON.stringify(response.json())).not.toContain('hunter2');
    expect(response.json()).toMatchObject({ code: 'INTERNAL_ERROR' });
  });

  it('logs the stack of an unexpected failure but never returns it', async () => {
    const { response, world } = await get('/v1/providers/acme', AUTH, {
      getProviderHealth: { execute: () => Promise.reject(new Error('boom')) },
    });

    expect(response.body).not.toContain('app.ts');
    expect(response.body).not.toContain(' at ');
    const logged = world.logger.find('unhandled error in ops API');

    expect(logged?.fields).toMatchObject({
      errorName: 'Error',
      error: 'boom',
      stack: expect.stringContaining('at ') as string,
    });
  });

  it('answers a stored row that fails validation as a generic 500, not as a 400', async () => {
    const { response, world } = await get('/v1/providers/acme', AUTH, {
      getProviderHealth: {
        execute: () => Promise.resolve(z.object({ internalColumn: z.string() }).parse({})),
      },
    });

    expect(response.statusCode).toBe(500);
    expect(response.json()).toMatchObject({ code: 'INTERNAL_ERROR' });
    expect(response.body).not.toContain('internalColumn');
    expect(world.logger.find('unhandled error in ops API')?.fields).toMatchObject({
      errorName: 'ZodError',
    });
  });

  it('logs each request at a level that follows its status', async () => {
    const ok = await get('/v1/providers/acme');
    const notFound = await get('/v1/nope');
    const failed = await get('/v1/providers/acme', AUTH, {
      getProviderHealth: { execute: () => Promise.reject(new Error('boom')) },
    });

    expect(ok.world.logger.find('request handled')?.level).toBe('info');
    expect(notFound.world.logger.find('request handled')?.level).toBe('warn');
    expect(failed.world.logger.find('request handled')?.level).toBe('error');
  });

  it('answers 413 PAYLOAD_TOO_LARGE for a body above the limit', async () => {
    const built = build();

    open = built.app;
    const response = await built.app.inject({
      method: 'POST',
      url: '/v1/providers/acme/pause',
      headers: { ...AUTH, 'content-type': 'application/json' },
      payload: JSON.stringify({ forMs: 1_000, pad: 'x'.repeat(5_000) }),
    });

    expect(response.statusCode).toBe(413);
    expect(response.headers['content-type']).toContain('application/problem+json');
    expect(response.json()).toMatchObject({ code: 'PAYLOAD_TOO_LARGE', status: 413 });
  });

  it('answers 400 MALFORMED_REQUEST for malformed JSON without echoing the input', async () => {
    const built = build();

    open = built.app;
    // Short on purpose: for a short input, JSON.parse quotes all of it in its message.
    const response = await built.app.inject({
      method: 'POST',
      url: '/v1/providers/acme/pause',
      headers: { ...AUTH, 'content-type': 'application/json' },
      payload: '{"k":s3cr3t}',
    });

    expect(response.statusCode).toBe(400);
    expect(response.headers['content-type']).toContain('application/problem+json');
    expect(response.json()).toMatchObject({
      code: 'MALFORMED_REQUEST',
      detail: 'the request could not be parsed',
    });
    expect(response.body).not.toContain('s3cr3t');
    const logged = built.world.logger.find('malformed request');

    expect(JSON.stringify(logged?.fields)).not.toContain('s3cr3t');
  });

  it('answers 400 problem+json for an empty body declared as JSON on pause', async () => {
    const built = build();

    open = built.app;
    const response = await built.app.inject({
      method: 'POST',
      url: '/v1/providers/acme/pause',
      headers: { ...AUTH, 'content-type': 'application/json' },
    });

    expect(response.statusCode).toBe(400);
    expect(response.headers['content-type']).toContain('application/problem+json');
    expect(response.json()).toMatchObject({ code: 'MALFORMED_REQUEST' });
  });

  it('answers 404 ROUTE_NOT_FOUND for an unknown authenticated route', async () => {
    const { response } = await get('/v1/nope');

    expect(response.statusCode).toBe(404);
    expect(response.headers['content-type']).toContain('application/problem+json');
    expect(response.json()).toMatchObject({ code: 'ROUTE_NOT_FOUND' });
  });
});

describe('GET /v1/executions/:date/:recordId', () => {
  it('returns 404 EXECUTION_NOT_FOUND when there is none', async () => {
    const { response } = await get(`/v1/executions/${TODAY}/rec-1`);

    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ code: 'EXECUTION_NOT_FOUND' });
  });

  it('hides the stored response body unless includeBody=true', async () => {
    const built = build();

    open = built.app;
    const { world, app } = built;

    world.catalog.upsert(record('rec-1'));
    const now = world.clock.now();
    const execution = Execution.fromSnapshot({
      recordId: record('rec-1').id,
      businessDate: TODAY,
      provider: ACME,
      status: 'succeeded',
      attemptsStarted: 1,
      attempts: [
        {
          number: 1,
          startedAt: now,
          finishedAt: now,
          outcome: 'http',
          verdict: 'success',
          httpStatus: 200,
          durationMs: 5,
        },
      ],
      nextAttemptAt: null,
      retryEnqueuedAt: null,
      result: { httpStatus: 200, body: { kind: 'inline', text: '{"customer":"Jane Doe"}' } },
      createdAt: now,
      updatedAt: now,
      version: 0,
    });

    await world.executions.save(execution);

    const hidden = await app.inject({
      method: 'GET',
      url: `/v1/executions/${TODAY}/rec-1`,
      headers: AUTH,
    });

    expect(hidden.statusCode).toBe(200);
    expect(hidden.body).not.toContain('Jane Doe');
    expect(hidden.json()).toMatchObject({ status: 'succeeded' });

    const shown = await app.inject({
      method: 'GET',
      url: `/v1/executions/${TODAY}/rec-1?includeBody=true`,
      headers: AUTH,
    });

    expect(shown.body).toContain('Jane Doe');
  });
});

async function withOpenExecutionAfterTheDay() {
  const built = build();

  open = built.app;
  const { world } = built;

  world.catalog.upsert(record('rec-1'));
  world.catalog.upsert(record('rec-2'));
  await world.executions.save(
    Execution.startFirstAttempt({
      recordId: toRecordId('rec-1'),
      businessDate: TODAY,
      provider: ACME,
      now: DAY_START + 1_000,
      maxAttempts: 5,
    }),
  );
  world.clock.set(world.calendar.deadlineOf(TODAY) + 1);

  return built;
}

describe('GET /v1/reports/:date', () => {
  it('summarises the day from counts and changes nothing, even after the deadline', async () => {
    const { app, world } = await withOpenExecutionAfterTheDay();
    const response = await app.inject({
      method: 'GET',
      url: `/v1/reports/${TODAY}`,
      headers: AUTH,
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      date: TODAY,
      dayClosed: true,
      totalRecords: 2,
      totalExecutions: 1,
      withoutExecution: 1,
      byStatus: { in_progress: 1, expired: 0 },
    });
    const execution = await world.executions.find(executionIdOf(toRecordId('rec-1'), TODAY));

    expect(execution?.status).toBe('in_progress');
  });
});

describe('POST /v1/reports/:date/reconcile', () => {
  it('runs the full reconciliation, expiring open work and listing missing records', async () => {
    const { app, world } = await withOpenExecutionAfterTheDay();
    const response = await app.inject({
      method: 'POST',
      url: `/v1/reports/${TODAY}/reconcile`,
      headers: AUTH,
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      date: TODAY,
      expiredNow: 1,
      totalRecords: 2,
      invalidRecords: 0,
      missing: { count: 1, sampleIds: ['rec-2'] },
    });
    const execution = await world.executions.find(executionIdOf(toRecordId('rec-1'), TODAY));

    expect(execution?.status).toBe('expired');
  });

  it('validates the date like every other route', async () => {
    const built = build();

    open = built.app;
    const response = await built.app.inject({
      method: 'POST',
      url: '/v1/reports/2026-13-01/reconcile',
      headers: AUTH,
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ code: 'VALIDATION_ERROR' });
  });
});

describe('provider pause and resume', () => {
  it('pauses for a duration, reports it paused, and resumes', async () => {
    const built = build();

    open = built.app;
    const { app } = built;
    const pause = await app.inject({
      method: 'POST',
      url: '/v1/providers/acme/pause',
      headers: AUTH,
      payload: { forMs: 60_000 },
    });

    expect(pause.statusCode).toBe(200);
    expect(pause.json()).toMatchObject({
      paused: true,
      health: { blockReason: 'manual', blockedUntil: built.world.clock.now() + 60_000 },
    });

    const resume = await app.inject({
      method: 'POST',
      url: '/v1/providers/acme/resume',
      headers: AUTH,
    });

    expect(resume.statusCode).toBe(200);
    expect(resume.json()).toMatchObject({ paused: false });
  });

  it('accepts an ISO instant and rejects one in the past with 422', async () => {
    const built = build();

    open = built.app;
    const future = new Date(built.world.clock.now() + 120_000).toISOString();
    const ok = await built.app.inject({
      method: 'POST',
      url: '/v1/providers/acme/pause',
      headers: AUTH,
      payload: { until: future },
    });

    expect(ok.statusCode).toBe(200);
    const past = await built.app.inject({
      method: 'POST',
      url: '/v1/providers/acme/pause',
      headers: AUTH,
      payload: { until: new Date(built.world.clock.now() - 1_000).toISOString() },
    });

    expect(past.statusCode).toBe(422);
    expect(past.json()).toMatchObject({ code: 'PAUSE_UNTIL_NOT_IN_FUTURE' });
  });

  it('bounds an ISO instant by the same maximum pause as forMs', async () => {
    const built = build();

    open = built.app;
    const pause = (until: number) =>
      built.app.inject({
        method: 'POST',
        url: '/v1/providers/acme/pause',
        headers: AUTH,
        payload: { until: new Date(until).toISOString() },
      });
    const now = built.world.clock.now();

    expect((await pause(now + MAX_PAUSE_MS)).statusCode).toBe(200);
    const tooLong = await pause(now + MAX_PAUSE_MS + 1_000);

    expect(tooLong.statusCode).toBe(400);
    expect(tooLong.json()).toMatchObject({ code: 'VALIDATION_ERROR' });
    const forever = await pause(Date.parse('2999-01-01T00:00:00Z'));

    expect(forever.statusCode).toBe(400);
  });

  it('requires exactly one of until/forMs and rejects unknown keys', async () => {
    const built = build();

    open = built.app;

    for (const payload of [
      {},
      { forMs: 1_000, until: '2030-01-01T00:00:00Z' },
      { forMs: -5 },
      { x: 1 },
    ]) {
      const response = await built.app.inject({
        method: 'POST',
        url: '/v1/providers/acme/pause',
        headers: AUTH,
        payload,
      });

      expect(response.statusCode).toBe(400);
    }
  });
});

describe('health checks', () => {
  it('answers liveness from memory with the build, without asking any dependency', async () => {
    const database = dependency(() => Promise.resolve(SCHEMA_BEHIND));
    const built = build({ dependencies: [database] });

    open = built.app;
    built.world.clock.advance(90_000);
    const response = await built.app.inject({ method: 'GET', url: '/health/live' });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      status: 'up',
      version: '1.4.0',
      commit: 'abc1234',
      uptimeSeconds: 90,
    });
    expect(database.calls).toBe(0);
  });

  it('answers 200 on readiness with every dependency up', async () => {
    const { response } = await get('/health/ready', {});

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      status: 'ready',
      checks: { database: { status: 'up' } },
    });
  });

  it('answers 503 when a dependency is down, logging the reason the answer leaves out', async () => {
    const { response, world } = await get(
      '/health/ready',
      {},
      { dependencies: [dependency(() => Promise.resolve(SCHEMA_BEHIND))] },
    );

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({
      status: 'not_ready',
      checks: { database: { status: 'down', latencyMs: 0 } },
    });
    expect(world.logger.find('not ready')?.fields).toEqual({ down: 'database:schema_behind' });
  });

  it('treats a hung or throwing check as down', async () => {
    for (const check of [
      () => new Promise<DependencyStatus>(() => undefined),
      () => Promise.reject(new Error('connection refused')),
    ]) {
      const { response } = await get(
        '/health/ready',
        {},
        { readinessTimeoutMs: 10, dependencies: [dependency(check)] },
      );

      expect(response.statusCode).toBe(503);
    }
  });

  it('reuses one round of probes within the cache window, then probes again', async () => {
    const database = dependency(() => Promise.resolve(UP));
    const built = build({ dependencies: [database], readinessCacheMs: 1_000 });

    open = built.app;
    const ready = () => built.app.inject({ method: 'GET', url: '/health/ready' });

    await Promise.all([ready(), ready(), ready()]);
    await ready();
    expect(database.calls).toBe(1);
    built.world.clock.advance(1_000);
    await ready();
    expect(database.calls).toBe(2);
  });

  it('logs successful health checks at debug so probes do not bury real traffic', async () => {
    const { world } = await get('/health/live', {});

    expect(world.logger.find('request handled')?.level).toBe('debug');
  });
});

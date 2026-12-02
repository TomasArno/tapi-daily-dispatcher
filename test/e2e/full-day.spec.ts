import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { composePlanner, composeWorker } from '../../src/entrypoints/composition/index.js';
import { runPlannerLoop } from '../../src/entrypoints/planner/planner-loop.js';
import { insertQueries } from '../../src/entrypoints/cli/seed-db.js';
import { providerNames } from '../../src/entrypoints/cli/seed-plan.js';
import { runWorkerLoops } from '../../src/entrypoints/worker/worker-loop.js';
import { loadConfig } from '../../src/infrastructure/config/index.js';
import { CapturingLogger, CapturingMetrics } from '../../src/infrastructure/in-memory/index.js';
import { SystemClock } from '../../src/infrastructure/system/index.js';
import { businessCalendar } from '../../src/shared/kernel/index.js';
import type { StatsSnapshot } from '../../tools/mock-internal-api/types/tracker.types.js';
import { buildMockApi } from '../../tools/mock-internal-api/app.js';
import { DEFAULT_PROFILE } from '../../tools/mock-internal-api/constants/profile.constants.js';
import { DATABASE_URL, connectPostgres, createTestSchema } from '../support/postgres.js';
import { SQS_ENDPOINT, connectSqs, createTestQueues } from '../support/sqs.js';
import type { TestQueues } from '../support/sqs.js';
import type { TestSchema } from '../support/postgres.js';

const pool = await connectPostgres();
const sqs = await connectSqs();
const reachable = pool !== null && sqs !== null;

const RECORDS = 300;
const TIME_LIMIT_MS = 75_000;
const PROVIDERS = providerNames(8);
/** Uneven on purpose: the biggest provider has six times the records of the smallest. */
const WEIGHTS = [60, 50, 40, 35, 30, 25, 20, 10];
const MAX_ATTEMPTS = 5;

const fast = { ...DEFAULT_PROFILE, stage1Ms: [2, 12], stage2Ms: [2, 12] } as const;
/** Providers given a failure profile below; every other provider answers 200 every time. */
const FAULTY = new Set(['provider-02', 'provider-03', 'provider-04', 'provider-05']);
/** Even the faulty providers mostly succeed (a 400 is the only permanent failure, 20% of one). */
const MIN_SUCCEEDED = Math.floor(RECORDS * 0.8);

/** Short policy timings (R22 still holds: 600 + 5000 <= 6000 <= 8000 visibility). */
const POLICY_ENV = {
  REQUEST_TIMEOUT_MS: '600',
  DOWNSTREAM_MAX_DURATION_MS: '1200',
  LEASE_TTL_MS: '6000',
  QUEUE_VISIBILITY_TIMEOUT_MS: '8000',
  STUCK_AFTER_MS: '8000',
  MAX_ATTEMPTS: String(MAX_ATTEMPTS),
  RETRY_BASE_DELAY_MS: '300',
  RETRY_MIN_DELAY_MS: '100',
  RETRY_MAX_DELAY_MS: '1500',
  BREAKER_FAILURE_THRESHOLD: '3',
  BREAKER_BASE_OPEN_MS: '400',
  BREAKER_MAX_OPEN_MS: '2000',
  THROTTLE_BASE_PAUSE_MS: '300',
  THROTTLE_MAX_PAUSE_MS: '2500',
  MAX_HOLD_MS: '2000',
  LEASE_CONFLICT_HOLD_MS: '500',
  REQUEUE_GRACE_MS: '3000',
  PLANNER_TICK_MS: '300',
  WORKER_CONCURRENCY: '2',
  WORKER_WAIT_MS: '1000',
} as const;

interface ExecutionRow {
  record_id: string;
  provider: string;
  status: string;
  attempts_started: number;
  attempts: { httpStatus: number | null }[];
}

describe.skipIf(!reachable)('a whole business day over the real adapters', () => {
  // Undefined until beforeAll assigns them; afterAll still runs when beforeAll fails early.
  let schema: TestSchema | undefined;
  let queues: TestQueues | undefined;
  let mock: ReturnType<typeof buildMockApi> | undefined;
  let stats: StatsSnapshot;
  let rows: ExecutionRow[];
  let report: Awaited<ReturnType<ReturnType<typeof composePlanner>['reconcileDay']['execute']>>;
  let finished = false;

  beforeAll(async () => {
    if (pool === null || sqs === null) throw new Error('unreachable');

    schema = await createTestSchema(pool);
    queues = await createTestQueues(sqs, { visibilityTimeoutSeconds: 8, maxReceiveCount: 10 });

    mock = buildMockApi({
      seed: 2026,
      defaultProfile: fast,
      providers: {
        'provider-02': { ...fast, p400: 0.2 },
        'provider-03': { ...fast, p500: 0.2 },
        'provider-04': { ...fast, p429: 0.1, retryAfterSeconds: 1 },
        // Hangs shorter than DOWNSTREAM_MAX_DURATION_MS: the timeout cooldown must cover them.
        'provider-05': { ...fast, pHang: 0.1, hangMs: 1000 },
      },
    });
    await mock.listen({ port: 0, host: '127.0.0.1' });
    const address = mock.server.address();

    if (address === null || typeof address === 'string') throw new Error('mock API has no port');

    // Put "now" in the middle of a business day so the test never straddles the deadline.
    const now = new Date();
    const minuteOfDay = now.getUTCHours() * 60 + now.getUTCMinutes();
    const offsetMinutes = (minuteOfDay - 720 + 1440) % 1440;
    const calendar = businessCalendar(offsetMinutes);
    const date = calendar.businessDateOf(Date.now());

    const env = {
      ...POLICY_ENV,
      DATABASE_URL,
      SQS_REGION: 'elasticmq',
      SQS_ENDPOINT,
      SQS_QUEUE_URL: queues.queueUrl,
      INTERNAL_API_BASE_URL: `http://127.0.0.1:${address.port}`,
      BUSINESS_DAY_START_OFFSET_MINUTES: String(offsetMinutes),
    };
    const plannerConfig = loadConfig('planner', env);
    const workerConfig = loadConfig('worker', env);

    if (!plannerConfig.ok || !workerConfig.ok) {
      throw new Error(`bad e2e config: ${JSON.stringify([plannerConfig, workerConfig])}`);
    }

    const options = {
      schema: schema.schema,
      sourceSchema: schema.schema,
      logger: new CapturingLogger(),
      metrics: new CapturingMetrics(),
    };

    await insertQueries(
      pool,
      { records: RECORDS, providers: PROVIDERS, weights: WEIGHTS, seed: 11 },
      // BIGINT ids, like the production table (createTestSchema's default).
      { sourceSchema: schema.schema },
    );

    const planner = composePlanner(plannerConfig.value, options);
    const workers = [
      composeWorker(workerConfig.value, options),
      composeWorker(workerConfig.value, options),
    ];
    const controller = new AbortController();

    // The whole day at once, as `plan --through-end-of-day` does.
    for (;;) {
      const run = await planner.planDueSlots.execute({ throughEndOfDay: true });

      if (run.stoppedBy !== 'time_budget') break;
    }

    const loops = [
      runPlannerLoop(
        {
          tickMs: 300,
          clock: new SystemClock(),
          logger: options.logger,
          steps: [
            { name: 'plan', run: () => planner.planDueSlots.execute({ throughEndOfDay: true }) },
            { name: 'pump', run: () => planner.pumpDueRetries.execute() },
            { name: 'recover', run: () => planner.recoverStuck.execute() },
          ],
        },
        controller.signal,
      ),
      ...workers.map((worker) =>
        runWorkerLoops(
          {
            runOnce: () => worker.drainInbox.runOnce(),
            concurrency: workerConfig.value.worker.concurrency,
            logger: options.logger,
          },
          controller.signal,
        ),
      ),
    ];

    const startedAt = Date.now();

    while (Date.now() - startedAt < TIME_LIMIT_MS) {
      const current = await planner.reconcileDay.execute(date);
      const open = current.totalExecutions - terminal(current.byStatus);

      if (current.totalExecutions === RECORDS && open === 0) {
        finished = true;
        break;
      }

      await new Promise((resolve) => setTimeout(resolve, 500));
    }

    controller.abort();
    await Promise.all(loops);

    report = await planner.reconcileDay.execute(date);
    stats = (await mock.inject({ method: 'GET', url: '/__admin/stats' })).json<StatsSnapshot>();
    const result = await pool.query<ExecutionRow>(
      `SELECT record_id, provider, status, attempts_started, attempts FROM "${schema.schema}"."executions"`,
    );

    rows = result.rows;

    await Promise.all([planner.close(), ...workers.map((worker) => worker.close())]);
  }, 110_000);

  afterAll(async () => {
    await mock?.close();
    await queues?.drop();
    await schema?.drop();
    sqs?.destroy();
    await pool?.end();
  }, 30_000);

  it('finishes every execution before the time limit', () => {
    expect(finished).toBe(true);
  });

  it('never has two calls in flight to one provider, as seen by the API itself (I1)', () => {
    expect(stats.totals.calls).toBeGreaterThanOrEqual(RECORDS);

    for (const [provider, providerStats] of Object.entries(stats.providers)) {
      expect(providerStats.violations, `violations for ${provider}`).toBe(0);
      expect(providerStats.maxInFlight, `maxInFlight for ${provider}`).toBeLessThanOrEqual(1);
    }

    expect(stats.totals.violations).toBe(0);
  });

  it('exercised the failure profiles it configured', () => {
    expect(stats.providers['provider-02']?.byStatus['400']).toBeGreaterThan(0);
    expect(stats.providers['provider-03']?.byStatus['500']).toBeGreaterThan(0);
    expect(stats.providers['provider-04']?.byStatus['429']).toBeGreaterThan(0);
    expect(stats.providers['provider-05']?.byStatus.hang).toBeGreaterThan(0);
  });

  it('has exactly one terminal execution per seeded record (I2, I5)', () => {
    expect(rows).toHaveLength(RECORDS);
    expect(new Set(rows.map((row) => row.record_id)).size).toBe(RECORDS);

    for (const row of rows) {
      expect(isTerminal(row.status), `${row.record_id} is ${row.status}`).toBe(true);
    }
  });

  it('ends every record of the fault-free providers as succeeded', () => {
    const faultFree = rows.filter((row) => !FAULTY.has(row.provider));

    expect(new Set(faultFree.map((row) => row.provider)).size).toBe(PROVIDERS.length - FAULTY.size);
    expect(faultFree.length).toBeGreaterThan(0);

    for (const row of faultFree) {
      expect(row.status, `${row.provider}/${row.record_id}`).toBe('succeeded');
    }
  });

  it('succeeds for most records overall', () => {
    expect(rows.filter((row) => row.status === 'succeeded').length).toBeGreaterThanOrEqual(
      MIN_SUCCEEDED,
    );
    expect(report.byStatus.succeeded).toBeGreaterThanOrEqual(MIN_SUCCEEDED);
  });

  it('ends a 400 as failed after a single attempt (non-retryable)', () => {
    const with400 = rows.filter((row) => row.attempts.some((a) => a.httpStatus === 400));

    expect(with400.length).toBeGreaterThan(0);

    for (const row of with400) {
      expect(row.status).toBe('failed');
      expect(row.attempts_started).toBe(1);
    }
  });

  it('never exceeds MAX_ATTEMPTS attempts (I3)', () => {
    for (const row of rows) {
      expect(row.attempts_started).toBeLessThanOrEqual(MAX_ATTEMPTS);
      expect(row.attempts.length).toBeLessThanOrEqual(MAX_ATTEMPTS);
    }
  });

  it('reconciles with nothing missing', () => {
    expect(report.totalRecords).toBe(RECORDS);
    expect(report.missing.count).toBe(0);
    expect(report.completionRate).toBe(1);
  });
});

const OPEN_STATUSES = new Set(['in_progress', 'retry_scheduled']);

function isTerminal(status: string): boolean {
  return !OPEN_STATUSES.has(status);
}

function terminal(counts: Record<string, number>): number {
  return Object.entries(counts)
    .filter(([status]) => isTerminal(status))
    .reduce((sum, [, count]) => sum + count, 0);
}

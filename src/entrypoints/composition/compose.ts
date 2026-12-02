import type { SQSClient } from '@aws-sdk/client-sqs';
import {
  DrainInbox,
  GetExecution,
  GetProviderHealth,
  PauseProvider,
  ProcessExecution,
  PumpDueRetries,
  RecoverStuckExecutions,
  ResumeProvider,
} from '../../dispatch/index.js';
import type { BaseConfig, ConfigOf } from '../../infrastructure/config/index.js';
import { FetchInternalApiClient } from '../../infrastructure/http/index.js';
import { EmfMetrics, PinoLogger } from '../../infrastructure/observability/index.js';
import {
  PostgresDependencyCheck,
  PostgresExecutionStore,
  PostgresPayloadStore,
  PostgresPlannerStateStore,
  PostgresProviderHealthStore,
  PostgresProviderLeaseStore,
  PostgresQueryCatalog,
  createPool,
} from '../../infrastructure/postgres/index.js';
import {
  SqsExecutionInbox,
  SqsExecutionQueue,
  SqsQueueCheck,
  createSqsClient,
} from '../../infrastructure/sqs/index.js';
import { SystemClock, SystemRandom } from '../../infrastructure/system/index.js';
import { PlanDueSlots } from '../../planning/index.js';
import { ReconcileDay, SummarizeDay } from '../../reconciliation/index.js';
import { businessCalendar, describeError } from '../../shared/kernel/index.js';
import {
  DEFAULT_POOL_SIZE,
  MAINTENANCE_BATCH_SIZE,
  MAX_WORKER_POOL_SIZE,
  MISSING_SAMPLE_SIZE,
  OPS_API_SERVICE,
  RECONCILE_PAGE_SIZE,
  RECONCILE_POOL_SIZE,
} from './constants/compose.constants.js';
import type {
  ComposeOptions,
  OpsApp,
  PlannerApp,
  ReconcileApp,
  Runtime,
  WorkerApp,
} from './types/compose.types.js';

/**
 * The composition root (R6): plain constructors, no container, so the dependency graph reads top
 * to bottom and a Lambda cold start does not pay for reflection. Each `compose*` builds only what
 * its process needs (the ops API never opens an SQS client).
 */

/** The clock, randomness, logger, metrics and calendar every process shares. */
function runtimeOf(config: BaseConfig, service: string, options: ComposeOptions): Runtime {
  return {
    clock: new SystemClock(),
    random: new SystemRandom(),
    // The version on every line ties a log to the deploy that wrote it.
    logger:
      options.logger ??
      new PinoLogger({
        level: config.logLevel,
        base: { service, version: config.build.version },
      }),
    metrics: options.metrics ?? new EmfMetrics(),
    calendar: businessCalendar(config.businessDayStartOffsetMinutes),
  };
}

/**
 * One pool and every Postgres adapter built on it. `poolSize` is the process's connection budget
 * unless the caller overrides it (the Lambda entries, see LAMBDA_POOL_SIZE); `service` names the
 * sessions in `pg_stat_activity`.
 */
function postgresOf(
  databaseUrl: string,
  runtime: Runtime,
  options: ComposeOptions,
  defaults: { readonly poolSize: number; readonly service: string },
) {
  const poolSize = options.poolSize ?? defaults.poolSize;
  const pool = createPool({
    connectionString: databaseUrl,
    applicationName: defaults.service,
    max: poolSize,
    onError: (error) => runtime.logger.error('idle database client failed', describeError(error)),
  });
  const store = options.schema === undefined ? {} : { schema: options.schema };

  return {
    pool,
    poolSize,
    check: new PostgresDependencyCheck(pool, store),
    catalog: new PostgresQueryCatalog(pool, {
      logger: runtime.logger,
      ...(options.sourceSchema === undefined ? {} : { sourceSchema: options.sourceSchema }),
    }),
    executions: new PostgresExecutionStore(pool, store),
    leases: new PostgresProviderLeaseStore(pool, runtime.clock, store),
    health: new PostgresProviderHealthStore(pool, store),
    plannerState: new PostgresPlannerStateStore(pool, store),
    payloads: new PostgresPayloadStore(pool, store),
  };
}

/** The SQS client of the configured region, pointed at a local endpoint when one is set. */
function sqsOf(config: ConfigOf<'planner'>['sqs']): SQSClient {
  return createSqsClient({
    region: config.region,
    ...(config.endpoint === undefined ? {} : { endpoint: config.endpoint }),
  });
}

/** ReconcileDay over the catalog and the executions; shared by every process that reconciles. */
function reconcileDayOf(runtime: Runtime, pg: ReturnType<typeof postgresOf>): ReconcileDay {
  return new ReconcileDay({
    clock: runtime.clock,
    logger: runtime.logger,
    metrics: runtime.metrics,
    calendar: runtime.calendar,
    catalog: pg.catalog,
    executions: pg.executions,
    options: { pageSize: RECONCILE_PAGE_SIZE, missingSampleSize: MISSING_SAMPLE_SIZE },
  });
}

/** Planner process, `plan` CLI and the Lambda planner/reconcile handlers. */
export function composePlanner(
  config: ConfigOf<'planner'>,
  options: ComposeOptions = {},
  service = 'planner',
): PlannerApp {
  const runtime = runtimeOf(config, service, options);
  const pg = postgresOf(config.database.url, runtime, options, {
    poolSize: DEFAULT_POOL_SIZE,
    service,
  });
  const sqs = sqsOf(config.sqs);
  const queue = new SqsExecutionQueue(sqs, config.sqs.queueUrl);

  return {
    logger: runtime.logger,
    clock: runtime.clock,
    poolSize: pg.poolSize,
    dependencies: [pg.check, new SqsQueueCheck(sqs, config.sqs.queueUrl)],
    planDueSlots: new PlanDueSlots({
      clock: runtime.clock,
      logger: runtime.logger,
      metrics: runtime.metrics,
      calendar: runtime.calendar,
      catalog: pg.catalog,
      plannerState: pg.plannerState,
      queue,
      options: { pageSize: config.planner.pageSize, maxRunMs: config.planner.maxRunMs },
    }),
    pumpDueRetries: new PumpDueRetries({
      clock: runtime.clock,
      logger: runtime.logger,
      metrics: runtime.metrics,
      executions: pg.executions,
      queue,
      policy: config.policy,
      options: { batchSize: MAINTENANCE_BATCH_SIZE },
    }),
    recoverStuck: new RecoverStuckExecutions({
      clock: runtime.clock,
      random: runtime.random,
      logger: runtime.logger,
      metrics: runtime.metrics,
      calendar: runtime.calendar,
      executions: pg.executions,
      health: pg.health,
      policy: config.policy,
      options: { batchSize: MAINTENANCE_BATCH_SIZE },
    }),
    reconcileDay: reconcileDayOf(runtime, pg),
    close: async () => {
      sqs.destroy();
      await pg.pool.end();
    },
  };
}

/** Worker process and Lambda worker: the same ProcessExecution wired to the same ports. */
export function composeWorker(
  config: ConfigOf<'worker'>,
  options: ComposeOptions = {},
  service = 'worker',
): WorkerApp {
  const runtime = runtimeOf(config, service, options);
  // Each loop processes up to maxMessages in parallel and each needs a connection per statement.
  const pg = postgresOf(config.database.url, runtime, options, {
    poolSize: Math.min(
      MAX_WORKER_POOL_SIZE,
      config.worker.concurrency * config.worker.maxMessages + 2,
    ),
    service,
  });
  const sqs = sqsOf(config.sqs);
  const queue = new SqsExecutionQueue(sqs, config.sqs.queueUrl);
  const inbox = new SqsExecutionInbox(sqs, config.sqs.queueUrl, runtime.logger);
  const processExecution = new ProcessExecution({
    clock: runtime.clock,
    random: runtime.random,
    logger: runtime.logger,
    metrics: runtime.metrics,
    calendar: runtime.calendar,
    catalog: pg.catalog,
    executions: pg.executions,
    queue,
    leases: pg.leases,
    health: pg.health,
    api: new FetchInternalApiClient({
      baseUrl: config.internalApi.baseUrl,
      clock: runtime.clock,
      maxResponseBytes: Math.max(config.policy.maxInlineResponseBytes * 4, 1_048_576),
    }),
    payloads: pg.payloads,
    policy: config.policy,
  });

  return {
    logger: runtime.logger,
    clock: runtime.clock,
    metrics: runtime.metrics,
    poolSize: pg.poolSize,
    dependencies: [pg.check, new SqsQueueCheck(sqs, config.sqs.queueUrl)],
    processExecution,
    inbox,
    drainInbox: new DrainInbox({
      inbox,
      processor: processExecution,
      logger: runtime.logger,
      metrics: runtime.metrics,
      options: { maxMessages: config.worker.maxMessages, waitMs: config.worker.waitMs },
    }),
    close: async () => {
      sqs.destroy();
      await pg.pool.end();
    },
  };
}

/** Ops API: database only, no SQS client. */
export function composeOps(config: ConfigOf<'ops-api'>, options: ComposeOptions = {}): OpsApp {
  const runtime = runtimeOf(config, OPS_API_SERVICE, options);
  const pg = postgresOf(config.database.url, runtime, options, {
    poolSize: DEFAULT_POOL_SIZE,
    service: OPS_API_SERVICE,
  });

  return {
    logger: runtime.logger,
    clock: runtime.clock,
    poolSize: pg.poolSize,
    dependencies: [pg.check],
    getExecution: new GetExecution({ executions: pg.executions }),
    getProviderHealth: new GetProviderHealth({ clock: runtime.clock, health: pg.health }),
    pauseProvider: new PauseProvider({
      clock: runtime.clock,
      logger: runtime.logger,
      health: pg.health,
    }),
    resumeProvider: new ResumeProvider({ logger: runtime.logger, health: pg.health }),
    reconcileDay: reconcileDayOf(runtime, pg),
    summarizeDay: new SummarizeDay({
      clock: runtime.clock,
      calendar: runtime.calendar,
      catalog: pg.catalog,
      executions: pg.executions,
    }),
    close: () => pg.pool.end(),
  };
}

/** `reconcile` CLI and the Lambda reconcile handler: catalog + executions only. */
export function composeReconcile(
  config: ConfigOf<'reconcile'>,
  options: ComposeOptions = {},
  service = 'reconcile',
): ReconcileApp {
  const runtime = runtimeOf(config, service, options);
  const pg = postgresOf(config.database.url, runtime, options, {
    poolSize: RECONCILE_POOL_SIZE,
    service,
  });

  return {
    logger: runtime.logger,
    clock: runtime.clock,
    calendar: runtime.calendar,
    reconcileDay: reconcileDayOf(runtime, pg),
    close: () => pg.pool.end(),
  };
}

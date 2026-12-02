import {
  FileHeartbeat,
  HEARTBEAT_PROCESS,
  heartbeatPath,
} from '../../infrastructure/system/index.js';
import { loadConfigOrExit } from '../composition/bootstrap.js';
import { composeWorker } from '../composition/compose.js';
import { exitOnFatalErrors } from '../shared/fatal-errors.js';
import { shutdownSignal } from '../shared/shutdown.js';
import { awaitDependenciesOrExit } from '../shared/startup.js';
import { heartbeatMaxAgeMs, runWorkerLoops, workerShutdownBudgetMs } from './worker-loop.js';

const config = loadConfigOrExit('worker');
const app = composeWorker(config);

exitOnFatalErrors(app.logger);
// After SIGTERM: loops stop receiving, in-flight batches finish, then the pools close.
const shutdownBudgetMs = workerShutdownBudgetMs({
  waitMs: config.worker.waitMs,
  requestTimeoutMs: config.policy.requestTimeoutMs,
});
const shutdown = shutdownSignal(app.logger, shutdownBudgetMs);

await awaitDependenciesOrExit(app.dependencies, app, shutdown.signal);
// Created after start-up so the time spent waiting for dependencies does not age the first beat.
const heartbeat = new FileHeartbeat(
  heartbeatPath(HEARTBEAT_PROCESS.WORKER),
  app.clock,
  app.logger,
  {
    loops: config.worker.concurrency,
    maxAgeMs: heartbeatMaxAgeMs({
      waitMs: config.worker.waitMs,
      requestTimeoutMs: config.policy.requestTimeoutMs,
    }),
  },
);

app.logger.info('worker started', {
  commit: config.build.commit,
  concurrency: config.worker.concurrency,
  maxMessages: config.worker.maxMessages,
  poolSize: app.poolSize,
  shutdownBudgetMs,
});
await runWorkerLoops(
  {
    runOnce: () => app.drainInbox.runOnce(),
    concurrency: config.worker.concurrency,
    logger: app.logger,
    heartbeat: (loop) => heartbeat.beat(loop),
  },
  shutdown.signal,
);
await app.close();
app.logger.info('worker stopped');
process.exit(0);

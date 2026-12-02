import { loadConfigOrExit } from '../composition/bootstrap.js';
import { composeOps } from '../composition/compose.js';
import { OPS_API_SHUTDOWN_BUDGET_MS } from '../shared/constants/shutdown.constants.js';
import { exitOnFatalErrors } from '../shared/fatal-errors.js';
import { shutdownSignal } from '../shared/shutdown.js';
import { awaitDependenciesOrExit } from '../shared/startup.js';
import { buildOpsApi } from './app.js';
import { LISTEN_HOST } from './constants/app.constants.js';

const config = loadConfigOrExit('ops-api');
const ops = composeOps(config);

exitOnFatalErrors(ops.logger);
const app = buildOpsApi({ ...ops, apiKey: config.ops.apiKey, build: config.build });
const shutdown = shutdownSignal(ops.logger, OPS_API_SHUTDOWN_BUDGET_MS);

if (config.ops.apiKey === undefined) {
  ops.logger.warn('OPS_API_KEY is not set: every route except the health checks answers 503');
}

// Listen only once the database is reachable and migrated: a load balancer never sees a task that
// would answer its first real request with a 500.
await awaitDependenciesOrExit(ops.dependencies, ops, shutdown.signal);
await app.listen({ port: config.ops.port, host: LISTEN_HOST });
ops.logger.info('ops api listening', {
  commit: config.build.commit,
  port: config.ops.port,
  poolSize: ops.poolSize,
  shutdownBudgetMs: OPS_API_SHUTDOWN_BUDGET_MS,
});

await new Promise<void>((resolve) => shutdown.signal.addEventListener('abort', () => resolve()));
// Fastify answers 503 to new requests while it drains the ones in flight, then closes.
await app.close();
await ops.close();
ops.logger.info('ops api stopped');
process.exit(0);

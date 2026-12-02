import { loadConfigOrExit } from '../composition/bootstrap.js';
import { composeWorker } from '../composition/compose.js';
import { LAMBDA_POOL_SIZE } from '../composition/constants/compose.constants.js';
import { createWorkerHandler } from './worker-handler.js';

const config = loadConfigOrExit('lambda-worker');
const app = composeWorker(config, { poolSize: LAMBDA_POOL_SIZE.WORKER }, 'lambda-worker');

export const handler = createWorkerHandler({
  processor: app.processExecution,
  visibility: app.inbox,
  logger: app.logger,
  metrics: app.metrics,
  clock: app.clock,
  policy: config.policy,
});

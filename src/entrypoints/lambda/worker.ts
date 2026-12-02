import { loadConfigOrExit } from '../composition/bootstrap.js';
import { composeWorker } from '../composition/compose.js';
import { LAMBDA_POOL_SIZE } from '../composition/constants/compose.constants.js';
import { createWorkerHandler } from './worker-handler.js';

const app = composeWorker(
  loadConfigOrExit('lambda-worker'),
  { poolSize: LAMBDA_POOL_SIZE.WORKER },
  'lambda-worker',
);

export const handler = createWorkerHandler({
  processor: app.processExecution,
  visibility: app.inbox,
  logger: app.logger,
  metrics: app.metrics,
});

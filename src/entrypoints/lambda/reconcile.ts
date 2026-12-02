import { loadConfigOrExit } from '../composition/bootstrap.js';
import { composeReconcile } from '../composition/compose.js';
import { LAMBDA_POOL_SIZE } from '../composition/constants/compose.constants.js';
import { createReconcileHandler } from './scheduled-handlers.js';

const app = composeReconcile(
  loadConfigOrExit('lambda-reconcile'),
  { poolSize: LAMBDA_POOL_SIZE.SCHEDULED },
  'lambda-reconcile',
);

export const handler = createReconcileHandler({
  reconcileDay: app.reconcileDay,
  calendar: app.calendar,
  clock: app.clock,
});

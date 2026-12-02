import { createPool, migrate } from '../../infrastructure/postgres/index.js';
import { createSqsClient, ensureQueues } from '../../infrastructure/sqs/index.js';
import { loadConfigOrExit } from '../composition/bootstrap.js';
import { LOCAL_MAX_RECEIVE_COUNT, USAGE } from './constants/migrate.constants.js';
import { parseCliArgs, runCli } from './run-cli.js';

await runCli(USAGE, async (cli) => {
  const { values } = parseCliArgs({ options: { help: { type: 'boolean', default: false } } });

  if (values.help) {
    console.log(USAGE);

    return;
  }

  const config = loadConfigOrExit('migrate');
  const pool = createPool({
    connectionString: config.database.url,
    applicationName: 'migrate',
    max: 2,
    // The migrator lifts statement_timeout for its index build; a client-side limit would undo that.
    queryTimeoutMs: null,
  });

  cli.onClose(() => pool.end());
  const sqs = createSqsClient({
    region: config.sqs.region,
    ...(config.sqs.endpoint === undefined ? {} : { endpoint: config.sqs.endpoint }),
  });

  cli.onClose(() => sqs.destroy());
  const { applied, slotIndex } = await migrate(pool);

  console.log(
    applied.length === 0
      ? 'database schema is up to date'
      : `applied migrations: ${applied.join(', ')}`,
  );
  console.log(`source slot index: ${slotIndex}`);

  // In AWS the queues belong to infrastructure code and the migrator has no SQS permissions.
  if (config.sqs.endpoint === undefined) {
    console.log('queues are managed by infrastructure code; skipped');

    return;
  }

  const queues = await ensureQueues(sqs, {
    queueName: config.sqs.queueName,
    visibilityTimeoutSeconds: Math.ceil(config.policy.queueVisibilityTimeoutMs / 1_000),
    maxReceiveCount: LOCAL_MAX_RECEIVE_COUNT,
  });

  console.log(`queue ready: ${queues.queueUrl} (dead letters: ${queues.deadLetterQueueUrl})`);
});

import { createPool } from '../../infrastructure/postgres/index.js';
import { loadConfigOrExit } from '../composition/bootstrap.js';
import { checkLocalOnly } from './database-guard.js';
import { insertQueries } from './seed-db.js';
import { providerNames, weightsFor } from './seed-plan.js';
import { parseSkewOption, positiveInt } from './seed-options.js';
import { parseCliArgs, runCli } from './run-cli.js';
import { TRUNCATE_FLAG, USAGE } from './constants/seed.constants.js';

await runCli(USAGE, async (cli) => {
  const { values } = parseCliArgs({
    options: {
      records: { type: 'string', default: '1000' },
      providers: { type: 'string', default: '8' },
      skew: { type: 'string', default: 'uniform' },
      seed: { type: 'string', default: '1' },
      truncate: { type: 'boolean', default: false },
      help: { type: 'boolean', default: false },
    },
  });

  if (values.help) {
    console.log(USAGE);

    return;
  }

  const records = positiveInt(values.records, 'records');
  const providers = providerNames(positiveInt(values.providers, 'providers'));
  const skew = parseSkewOption(values.skew);

  const config = loadConfigOrExit('seed');

  if (values.truncate) {
    const allowed = checkLocalOnly(config.database.url, TRUNCATE_FLAG);

    if (!allowed.ok) throw allowed.error;
  }

  const pool = createPool({
    connectionString: config.database.url,
    applicationName: 'seed',
    max: 2,
  });

  cli.onClose(() => pool.end());
  const started = Date.now();
  const inserted = await insertQueries(
    pool,
    { records, providers, weights: weightsFor(providers.length, skew), seed: Number(values.seed) },
    { truncate: values.truncate },
  );

  console.log(
    `seeded ${inserted} records over ${providers.length} providers (${values.skew}) in ${Date.now() - started} ms`,
  );
});

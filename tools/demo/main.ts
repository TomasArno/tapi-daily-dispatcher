import { fetchMockStats } from './clients.js';
import { loadDemoConfig } from './demo.config.js';
import { CLI_RECONCILE } from './constants/demo.constants.js';
import { openDayReader } from './day-reader.js';
import { compose } from './docker.js';
import { formatMockStats } from './mock-report.js';
import { isDone, waitForDay } from './progress.js';
import { startStack } from './stack.js';

/**
 * `pnpm demo` brings the whole compose stack up, seeds a small catalog, plans the whole business
 * day at once, waits until every execution is terminal, then prints the reconcile report and the
 * mock API's own count of concurrent calls (the oracle for "never two in flight per provider").
 * It follows the day by running SummarizeDay against the stack's Postgres.
 *
 * Needs Docker. Host ports and DATABASE_URL come from .env / the environment.
 */
async function main(): Promise<void> {
  const config = loadDemoConfig();

  await startStack(config);

  console.log(`\nWaiting for every execution of ${config.date} to reach a terminal state...`);
  const reader = openDayReader(config);
  const last = await waitForDay(config, reader.summarizeDay).finally(() => reader.close());

  compose(['--profile', 'tools', 'run', '--rm', 'cli', CLI_RECONCILE, config.date]);

  const stats = await fetchMockStats(config);

  console.log(formatMockStats(stats));

  const finished = last !== null && isDone(last);
  const clean = stats.totals.violations === 0 && stats.totals.maxInFlight <= 1;

  console.log(
    `\n${finished ? 'OK' : 'NOT FINISHED'}: all terminal=${finished}, concurrency violations=${stats.totals.violations}`,
  );
  console.log('Stack left running; stop it with: docker compose down -v');
  process.exit(finished && clean ? 0 : 1);
}

await main();

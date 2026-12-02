import { postJson } from './clients.js';
import {
  BASE_SERVICES,
  CLI_PLAN,
  DAY_SERVICES,
  DEMO_QUEUES,
  PROVIDER_PERSONALITIES,
  RESET_STATE_SQL,
} from './constants/demo.constants.js';
import type { DemoConfig } from './types/demo.types.js';
import { compose, mustCompose } from './docker.js';

/**
 * Brings the stack to a clean start and plans the whole day. Order matters. The planner marks every
 * slot up to "now" as planned, even empty ones, and a record seeded into an already planned slot is
 * only found by reconciliation (I5). So the catalog is seeded before the planner starts.
 */
export async function startStack(config: DemoConfig): Promise<void> {
  mustCompose(['build']);
  mustCompose(['up', '-d', '--wait', ...BASE_SERVICES]);
  compose(['stop', 'planner', 'worker'], { quiet: true });

  // SQS FIFO deduplicates for five minutes, so a rerun would silently drop every message it already
  // sent. Deleting the queue (migrate recreates it) gives the rerun a fresh deduplication window.
  for (const queue of DEMO_QUEUES) {
    await fetch(`${config.sqsUrl}/000000000000/${queue}?Action=DeleteQueue`).catch(() => undefined);
  }

  mustCompose(['run', '--rm', 'migrate']);
  // A rerun starts from a clean day, so it forgets executions, planner marks, leases and health.
  mustCompose([
    'exec',
    '-T',
    'postgres',
    'psql',
    '-U',
    'postgres',
    '-d',
    'dispatcher',
    '-c',
    RESET_STATE_SQL,
  ]);
  mustCompose(['--profile', 'seed', 'run', '--rm', 'seed']);

  console.log('\nResetting the mock API and giving four providers a personality...');
  await postJson(`${config.mockUrl}/__admin/reset`, { profiles: true });
  await postJson(`${config.mockUrl}/__admin/profiles`, PROVIDER_PERSONALITIES);

  mustCompose(['up', '-d', '--wait', ...DAY_SERVICES]);
  mustCompose(['--profile', 'tools', 'run', '--rm', 'cli', CLI_PLAN, '--through-end-of-day']);
}

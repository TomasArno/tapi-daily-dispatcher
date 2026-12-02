import { describe, expect, it } from 'vitest';
import type { DispatchWorld } from '../../../../test/support/dispatch-world.js';
import {
  ACME,
  TODAY,
  dispatchWorld,
  throttleProvider,
} from '../../../../test/support/dispatch-world.js';
import { executionIdOf, toRecordId } from '../../../shared/kernel/index.js';
import { Execution } from '../../domain/execution.js';
import { RecoverStuckExecutions } from './recover-stuck-executions.js';

async function inProgress(world: DispatchWorld, id: string, startedAt: number) {
  await world.executions.save(
    Execution.startFirstAttempt({
      recordId: toRecordId(id),
      businessDate: TODAY,
      provider: ACME,
      now: startedAt,
      maxAttempts: world.policy.maxAttempts,
    }),
  );
}

const find = (world: DispatchWorld, id: string) =>
  world.executions.find(executionIdOf(toRecordId(id), TODAY));
const recover = (world: DispatchWorld) =>
  new RecoverStuckExecutions({ ...world, options: { batchSize: 10 } });

describe('RecoverStuckExecutions', () => {
  it('recovers in-progress executions whose attempt started more than stuckAfterMs ago', async () => {
    const world = dispatchWorld();
    const now = world.clock.now();

    await inProgress(world, 'stuck', now - world.policy.stuckAfterMs - 1);
    await inProgress(world, 'fresh', now - world.policy.stuckAfterMs + 1);

    expect(await recover(world).execute()).toBe(1);

    const stuck = await find(world, 'stuck');

    expect(stuck?.status).toBe('retry_scheduled');
    expect(stuck?.lastAttempt?.outcome).toBe('interrupted');
    expect((await find(world, 'fresh'))?.status).toBe('in_progress');
  });

  it('schedules the retry no earlier than the end of a provider pause', async () => {
    const world = dispatchWorld();
    const until = world.clock.now() + 3_600_000;

    await throttleProvider(world.health, ACME, until);
    await inProgress(world, 'stuck', 0);
    await recover(world).execute();
    expect((await find(world, 'stuck'))?.nextAttemptAt).toBeGreaterThanOrEqual(until);
  });

  it('rests the provider when the stuck call may still be running', async () => {
    const world = dispatchWorld({ policy: { stuckAfterMs: 45_000 } });
    const startedAt = world.clock.now() - 46_000;

    await inProgress(world, 'stuck', startedAt);
    await recover(world).execute();

    expect(await world.health.get(ACME)).toMatchObject({
      blockedUntil: startedAt + 15_000 + world.policy.downstreamMaxDurationMs,
      blockReason: 'timeout_cooldown',
    });
  });

  it('leaves the provider alone with the default stuck threshold', async () => {
    const world = dispatchWorld();

    await inProgress(world, 'stuck', world.clock.now() - world.policy.stuckAfterMs - 1);
    await recover(world).execute();
    expect((await world.health.get(ACME)).blockedUntil).toBeNull();
  });

  it('finds nothing to recover on a second run', async () => {
    const world = dispatchWorld();

    await inProgress(world, 'stuck', 0);
    await recover(world).execute();
    expect(await recover(world).execute()).toBe(0);
  });
});

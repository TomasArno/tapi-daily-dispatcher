import { describe, expect, it } from 'vitest';
import { ACME, TODAY, dispatchWorld } from '../../../../test/support/dispatch-world.js';
import { toRecordId } from '../../../shared/kernel/index.js';
import { Execution } from '../../domain/execution.js';
import { GetExecution } from './get-execution.js';
import { GetProviderHealth } from './get-provider-health.js';
import { PauseProvider } from './pause-provider.js';
import { ResumeProvider } from './resume-provider.js';

describe('GetExecution', () => {
  it('returns the snapshot of an existing execution and null otherwise', async () => {
    const world = dispatchWorld();

    await world.executions.save(
      Execution.startFirstAttempt({
        recordId: toRecordId('rec-1'),
        businessDate: TODAY,
        provider: ACME,
        now: 5,
        maxAttempts: 5,
      }),
    );
    const query = new GetExecution(world);

    expect(await query.execute(TODAY, toRecordId('rec-1'))).toMatchObject({
      recordId: 'rec-1',
      status: 'in_progress',
      version: 1,
    });
    expect(await query.execute(TODAY, toRecordId('missing'))).toBeNull();
  });
});

describe('GetProviderHealth', () => {
  it('reports the health and whether the provider is paused right now', async () => {
    const world = dispatchWorld();
    const view = await new GetProviderHealth(world).execute(ACME);

    expect(view).toMatchObject({ paused: false, health: { provider: 'acme', trips: 0 } });
  });
});

describe('PauseProvider / ResumeProvider', () => {
  it('pauses a provider manually until the given instant', async () => {
    const world = dispatchWorld();
    const until = world.clock.now() + 60_000;
    const result = await new PauseProvider(world).execute(ACME, until);

    expect(result).toMatchObject({
      ok: true,
      value: { blockedUntil: until, blockReason: 'manual' },
    });
    expect((await new GetProviderHealth(world).execute(ACME)).paused).toBe(true);
    expect(world.logger.find('provider paused')?.fields).toMatchObject({ provider: 'acme' });
  });

  it('rejects a pause that ends in the past', async () => {
    const world = dispatchWorld();
    const result = await new PauseProvider(world).execute(ACME, world.clock.now());

    expect(result).toEqual({ ok: false, error: { kind: 'until_not_in_future' } });
  });

  it('resumes a paused provider', async () => {
    const world = dispatchWorld();

    await new PauseProvider(world).execute(ACME, world.clock.now() + 60_000);
    const result = await new ResumeProvider(world).execute(ACME);

    expect(result).toMatchObject({ ok: true, value: { blockedUntil: null, blockReason: null } });
    expect((await new GetProviderHealth(world).execute(ACME)).paused).toBe(false);
  });
});

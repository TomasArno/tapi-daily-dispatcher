import { describe, expect, it } from 'vitest';
import type { DispatchWorld } from '../../../../test/support/dispatch-world.js';
import {
  ACME,
  GLOBEX,
  TODAY,
  dispatchWorld,
  record,
} from '../../../../test/support/dispatch-world.js';
import { Execution } from '../../../dispatch/index.js';
import type { ProviderId } from '../../../shared/kernel/index.js';
import { METRIC, toRecordId } from '../../../shared/kernel/index.js';
import { ReconcileDay } from './reconcile-day.js';

async function started(world: DispatchWorld, id: string, provider: ProviderId, succeed: boolean) {
  const execution = Execution.startFirstAttempt({
    recordId: toRecordId(id),
    businessDate: TODAY,
    provider,
    now: world.calendar.startOf(TODAY) + 1_000,
    maxAttempts: 5,
  });

  if (succeed) {
    execution.completeAttempt(
      {
        attempt: 1,
        finishedAt: world.calendar.startOf(TODAY) + 2_000,
        outcome: 'http',
        verdict: 'success',
        httpStatus: 200,
        durationMs: 1_000,
        result: null,
      },
      { maxAttempts: 5, deadline: world.calendar.deadlineOf(TODAY), nextAttemptAt: 0 },
    );
  }

  await world.executions.save(execution);
}

async function scenario() {
  const world = dispatchWorld();

  for (const id of ['a', 'b', 'c']) world.catalog.upsert(record(id, ACME));
  for (const id of ['x', 'y']) world.catalog.upsert(record(id, GLOBEX));
  await started(world, 'a', ACME, true);
  await started(world, 'b', ACME, false);
  await started(world, 'x', GLOBEX, true);
  const reconcile = new ReconcileDay({ ...world, options: { pageSize: 2, missingSampleSize: 1 } });

  return { world, reconcile };
}

describe('ReconcileDay', () => {
  it('sends the missing count and completion rate for the day and per provider', async () => {
    const { world, reconcile } = await scenario();

    await reconcile.execute(TODAY);
    expect(world.metrics.lastGauge(METRIC.RECONCILIATION_MISSING)).toBeUndefined();

    world.clock.set(world.calendar.deadlineOf(TODAY) + 1);
    await reconcile.execute(TODAY);
    const { metrics } = world;

    expect(metrics.lastGauge(METRIC.RECONCILIATION_MISSING, { provider: ACME })).toBe(1);
    expect(metrics.lastGauge(METRIC.RECONCILIATION_COMPLETION_RATE, { provider: ACME })).toBe(
      2 / 3,
    );
    expect(metrics.lastGauge(METRIC.RECONCILIATION_COMPLETION_RATE, { provider: GLOBEX })).toBe(
      1 / 2,
    );
    const daily = metrics.events.filter(
      (event) =>
        event.name === METRIC.RECONCILIATION_COMPLETION_RATE && event.tags.provider === undefined,
    );

    expect(daily.map((event) => event.value)).toEqual([3 / 5]);
  });

  it('sends no gauges when an older day is reconciled again', async () => {
    const { world, reconcile } = await scenario();

    world.clock.set(world.calendar.deadlineOf(TODAY) + 3 * 86_400_000);
    const report = await reconcile.execute(TODAY);

    expect(report.dayClosed).toBe(true);
    expect(world.metrics.events).toEqual([]);
  });

  it('has a null completion rate when nothing was expected', async () => {
    const world = dispatchWorld();
    const reconcile = new ReconcileDay({
      ...world,
      options: { pageSize: 2, missingSampleSize: 1 },
    });
    const report = await reconcile.execute(TODAY);

    expect(report.completionRate).toBeNull();
  });

  it('expires open executions once the day is over and reports missing records', async () => {
    const { world, reconcile } = await scenario();

    world.clock.set(world.calendar.deadlineOf(TODAY) + 1);

    const report = await reconcile.execute(TODAY);

    expect(report).toMatchObject({
      date: TODAY,
      dayClosed: true,
      expiredNow: 1,
      totalRecords: 5,
      totalExecutions: 3,
      byStatus: { succeeded: 2, expired: 1, in_progress: 0 },
      missing: { count: 2 },
      completionRate: 3 / 5,
    });
    expect(report.missing.sampleIds).toHaveLength(1);
    expect(report.byProvider).toEqual([
      expect.objectContaining({ provider: 'acme', records: 3, missing: 1 }),
      expect.objectContaining({ provider: 'globex', records: 2, missing: 1 }),
    ]);
  });

  it('reports rows of the catalog that are not valid records instead of failing', async () => {
    const { world, reconcile } = await scenario();

    world.catalog.upsertRow({ id: 'bad-1', provider: 'acme', endpoint: '', body: '{}' });
    world.catalog.upsertRow({ id: 'bad-2', provider: ' ', endpoint: '/v1/q', body: '{}' });

    const report = await reconcile.execute(TODAY);

    expect(report).toMatchObject({
      totalRecords: 7,
      invalidRecords: 2,
      missing: { count: 2 },
    });
    expect(report.missing.sampleIds).not.toContain('bad-1');
  });

  it('does not expire anything while the day is still running', async () => {
    const { world, reconcile } = await scenario();
    const report = await reconcile.execute(TODAY);

    expect(report).toMatchObject({ dayClosed: false, expiredNow: 0, byStatus: { in_progress: 1 } });
    expect(world.clock.now()).toBeLessThan(world.calendar.deadlineOf(TODAY));
  });

  it('gives the same counts when run twice', async () => {
    const { world, reconcile } = await scenario();

    world.clock.set(world.calendar.deadlineOf(TODAY) + 1);
    const first = await reconcile.execute(TODAY);
    const second = await reconcile.execute(TODAY);

    expect(second.byStatus).toEqual(first.byStatus);
    expect(second.expiredNow).toBe(0);
  });
});

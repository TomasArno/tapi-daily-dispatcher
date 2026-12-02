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
import {
  SLOTS_PER_DAY,
  START_OF_DAY_MARK,
  daySlotOf,
  slotOfRecord,
} from '../../../planning/index.js';
import type { ProviderId } from '../../../shared/kernel/index.js';
import { METRIC, toRecordId } from '../../../shared/kernel/index.js';
import { ReconcileDay } from './reconcile-day.js';

/** First `count` ids of the form "r-<n>" that take day slot `slot` on TODAY, in key order. */
function idsInDaySlot(slot: number, count: number): string[] {
  const ids: string[] = [];

  for (let n = 0; ids.length < count; n++)
    if (daySlotOf(slotOfRecord(`r-${n}`), TODAY) === slot) ids.push(`r-${n}`);

  return ids.sort();
}

/** ReconcileDay over the world's adapters, with small pages and samples. */
function reconcilerOf(world: DispatchWorld): ReconcileDay {
  return new ReconcileDay({
    ...world,
    options: { pageSize: 2, missingSampleSize: 1, leaseTtlMs: world.policy.leaseTtlMs },
  });
}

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
        result: { httpStatus: 200, body: { kind: 'inline', text: '{}' } },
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
  const reconcile = reconcilerOf(world);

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
    expect(metrics.lastGauge(METRIC.RECONCILIATION_UNPROCESSED, { provider: ACME })).toBe(0);
    expect(metrics.lastGauge(METRIC.RECONCILIATION_UNPROCESSED)).toBe(0);
    expect(metrics.lastGauge(METRIC.RECONCILIATION_COMPLETION_RATE, { provider: ACME })).toBe(
      1 / 3,
    );
    expect(metrics.lastGauge(METRIC.RECONCILIATION_COMPLETION_RATE, { provider: GLOBEX })).toBe(
      1 / 2,
    );
    const daily = metrics.events.filter(
      (event) =>
        event.name === METRIC.RECONCILIATION_COMPLETION_RATE && event.tags.provider === undefined,
    );

    expect(daily.map((event) => event.value)).toEqual([2 / 5]);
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
    const report = await reconcilerOf(world).execute(TODAY);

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
      unprocessed: { count: 0, sampleIds: [] },
      completionRate: 2 / 5,
    });
    expect(report.missing.sampleIds).toHaveLength(1);
    expect(report.byProvider).toEqual([
      expect.objectContaining({ provider: 'acme', records: 3, missing: 1, unprocessed: 0 }),
      expect.objectContaining({ provider: 'globex', records: 2, missing: 1, unprocessed: 0 }),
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
  it('splits records without an execution by the planner mark', async () => {
    const world = dispatchWorld();
    const [planned] = idsInDaySlot(3, 1);
    const [first, second, third] = idsInDaySlot(5, 3);
    const [later] = idsInDaySlot(9, 1);

    if (!planned || !first || !second || !third || !later) throw new Error('no ids');

    for (const id of [planned, first, second, third]) world.catalog.upsert(record(id, ACME));
    world.catalog.upsert(record(later, GLOBEX));
    // Slots 0..4 are planned, and slot 5 up to `first`.
    await world.plannerState.advance(TODAY, START_OF_DAY_MARK, {
      lastPlannedSlot: 4,
      cursor: first,
    });
    world.clock.set(world.calendar.deadlineOf(TODAY) + 1);

    const report = await reconcilerOf(world).execute(TODAY);

    expect(report.missing.count).toBe(3);
    expect(report.unprocessed.count).toBe(2);
    expect(report.byProvider).toEqual([
      expect.objectContaining({ provider: 'acme', missing: 2, unprocessed: 2 }),
      expect.objectContaining({ provider: 'globex', missing: 1, unprocessed: 0 }),
    ]);
    expect(report.completionRate).toBe(0);
  });

  it('reports nothing missing once the planner reached the last slot', async () => {
    const { world, reconcile } = await scenario();

    await world.plannerState.advance(TODAY, START_OF_DAY_MARK, {
      lastPlannedSlot: SLOTS_PER_DAY - 1,
      cursor: null,
    });
    world.clock.set(world.calendar.deadlineOf(TODAY) + 1);

    const report = await reconcile.execute(TODAY);

    expect(report).toMatchObject({ missing: { count: 0 }, unprocessed: { count: 2 } });
    expect(world.metrics.lastGauge(METRIC.RECONCILIATION_MISSING)).toBe(0);
    expect(world.metrics.lastGauge(METRIC.RECONCILIATION_UNPROCESSED, { provider: GLOBEX })).toBe(
      1,
    );
  });

  it('counts a provider paused all day as completing nothing', async () => {
    const world = dispatchWorld();

    for (const id of ['a', 'b']) {
      world.catalog.upsert(record(id, ACME));
      await world.executions.save(
        Execution.expireNew({
          recordId: toRecordId(id),
          businessDate: TODAY,
          provider: ACME,
          now: world.calendar.deadlineOf(TODAY) - 1,
        }),
      );
    }

    world.catalog.upsert(record('x', GLOBEX));
    await started(world, 'x', GLOBEX, true);
    await world.plannerState.advance(TODAY, START_OF_DAY_MARK, {
      lastPlannedSlot: SLOTS_PER_DAY - 1,
      cursor: null,
    });
    world.clock.set(world.calendar.deadlineOf(TODAY) + 1);

    const report = await reconcilerOf(world).execute(TODAY);

    expect(report.completionRate).toBe(1 / 3);
    expect(world.metrics.lastGauge(METRIC.RECONCILIATION_COMPLETION_RATE, { provider: ACME })).toBe(
      0,
    );
    expect(
      world.metrics.lastGauge(METRIC.RECONCILIATION_COMPLETION_RATE, { provider: GLOBEX }),
    ).toBe(1);
  });

  it('leaves open an attempt that started less than a lease ago', async () => {
    const world = dispatchWorld();
    const deadline = world.calendar.deadlineOf(TODAY);

    world.catalog.upsert(record('late', ACME));
    await world.executions.save(
      Execution.startFirstAttempt({
        recordId: toRecordId('late'),
        businessDate: TODAY,
        provider: ACME,
        now: deadline - 10_000,
        maxAttempts: 5,
      }),
    );
    const reconcile = reconcilerOf(world);

    world.clock.set(deadline + 1);
    expect(await reconcile.execute(TODAY)).toMatchObject({
      expiredNow: 0,
      byStatus: { in_progress: 1 },
    });

    world.clock.set(deadline - 10_000 + world.policy.leaseTtlMs);
    expect(await reconcile.execute(TODAY)).toMatchObject({
      expiredNow: 1,
      byStatus: { in_progress: 0, expired: 1 },
    });
  });
});

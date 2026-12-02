import { describe, expect, it } from 'vitest';
import { ReconcileDay } from '../../reconciliation/index.js';
import { DAY_START, dispatchWorld, record } from '../../../test/support/dispatch-world.js';
import { createPlannerHandler, createReconcileHandler } from './scheduled-handlers.js';

describe('planner handler', () => {
  it('runs every step and swallows a failing one', async () => {
    const world = dispatchWorld();
    const ran: string[] = [];
    const handler = createPlannerHandler({
      logger: world.logger,
      steps: [
        { name: 'a', run: () => Promise.reject(new Error('boom')) },
        {
          name: 'b',
          run: () => {
            ran.push('b');

            return Promise.resolve();
          },
        },
      ],
    });

    await expect(handler()).resolves.toBeUndefined();
    expect(ran).toEqual(['b']);
  });
});

describe('reconcile handler', () => {
  function build() {
    const world = dispatchWorld({ startAt: DAY_START + 3_600_000 });

    world.catalog.upsert(record('rec-1'));
    const reconcileDay = new ReconcileDay({
      clock: world.clock,
      logger: world.logger,
      metrics: world.metrics,
      calendar: world.calendar,
      catalog: world.catalog,
      executions: world.executions,
      plannerState: world.plannerState,
      options: { pageSize: 10, missingSampleSize: 5, leaseTtlMs: world.policy.leaseTtlMs },
    });

    return createReconcileHandler({ reconcileDay, calendar: world.calendar, clock: world.clock });
  }

  it('reconciles the previous business day by default', async () => {
    const report = await build()({});

    expect(report.date).toBe('2026-11-29');
    expect(report.dayClosed).toBe(true);
  });

  it('reconciles the date in the event', async () => {
    const report = await build()({ date: '2026-11-30' });

    expect(report.date).toBe('2026-11-30');
    expect(report.totalRecords).toBe(1);
  });

  it('rejects a malformed date', async () => {
    await expect(build()({ date: 'yesterday' })).rejects.toThrow(/invalid reconcile date/);
  });
});

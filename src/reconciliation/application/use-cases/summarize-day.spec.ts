import { describe, expect, it } from 'vitest';
import {
  ACME,
  GLOBEX,
  TODAY,
  dispatchWorld,
  record,
} from '../../../../test/support/dispatch-world.js';
import type { CatalogPage } from '../../../catalog/index.js';
import { Execution } from '../../../dispatch/index.js';
import { InMemoryQueryCatalog } from '../../../infrastructure/in-memory/index.js';
import { executionIdOf, toRecordId } from '../../../shared/kernel/index.js';
import { SummarizeDay } from './summarize-day.js';

/** A catalog that fails the test if anyone scans it: the summary must only count. */
class CountOnlyCatalog extends InMemoryQueryCatalog {
  override listAll(): Promise<CatalogPage> {
    throw new Error('SummarizeDay must not scan the catalog');
  }

  override listBySlot(): Promise<CatalogPage> {
    throw new Error('SummarizeDay must not scan the catalog');
  }
}

async function scenario() {
  const world = dispatchWorld();
  const catalog = new CountOnlyCatalog();

  for (const id of ['a', 'b', 'c']) catalog.upsert(record(id, ACME));
  catalog.upsert(record('x', GLOBEX));
  const open = Execution.startFirstAttempt({
    recordId: toRecordId('a'),
    businessDate: TODAY,
    provider: ACME,
    now: world.calendar.startOf(TODAY) + 1_000,
    maxAttempts: 5,
  });

  await world.executions.save(open);
  await world.executions.save(
    Execution.expireNew({
      recordId: toRecordId('x'),
      businessDate: TODAY,
      provider: GLOBEX,
      now: world.calendar.startOf(TODAY) + 2_000,
    }),
  );
  const summarize = new SummarizeDay({ ...world, catalog });

  return { world, summarize };
}

describe('SummarizeDay', () => {
  it('counts records and executions without scanning the catalog', async () => {
    const { summarize } = await scenario();
    const summary = await summarize.execute(TODAY);

    expect(summary).toMatchObject({
      date: TODAY,
      dayClosed: false,
      totalRecords: 4,
      totalExecutions: 2,
      withoutExecution: 2,
      byStatus: { in_progress: 1, expired: 1 },
      // The expired execution counts as expected work that did not complete.
      completionRate: 0,
    });
    expect(summary.byProvider).toEqual([
      expect.objectContaining({
        provider: 'acme',
        byStatus: expect.objectContaining({ in_progress: 1 }) as unknown,
      }),
      expect.objectContaining({
        provider: 'globex',
        byStatus: expect.objectContaining({ expired: 1 }) as unknown,
      }),
    ]);
  });

  it('has a null completion rate when the catalog and the day are both empty', async () => {
    const world = dispatchWorld();
    const summary = await new SummarizeDay({ ...world, catalog: new CountOnlyCatalog() }).execute(
      TODAY,
    );

    expect(summary.completionRate).toBeNull();
  });

  it('changes nothing, even once the day is over', async () => {
    const { world, summarize } = await scenario();

    world.clock.set(world.calendar.deadlineOf(TODAY) + 1);
    const summary = await summarize.execute(TODAY);

    expect(summary).toMatchObject({ dayClosed: true, byStatus: { in_progress: 1 } });
    const execution = await world.executions.find(executionIdOf(toRecordId('a'), TODAY));

    expect(execution?.status).toBe('in_progress');
  });
});

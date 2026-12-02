import { describe, expect, it } from 'vitest';
import type { DispatchWorld } from '../../../../test/support/dispatch-world.js';
import {
  ACME,
  DAY_START,
  GLOBEX,
  TODAY,
  dispatchWorld,
  record,
} from '../../../../test/support/dispatch-world.js';
import type { CatalogPage } from '../../../catalog/index.js';
import type { ExecutionMessage } from '../../../dispatch/index.js';
import { InMemoryQueryCatalog } from '../../../infrastructure/in-memory/index.js';
import { METRIC, toBusinessDate, toProviderId } from '../../../shared/kernel/index.js';
import { START_OF_DAY_MARK } from '../../domain/constants/planner-mark.constants.js';
import { MAX_SLOTS_PER_RUN, SLOT_INTERVAL_MS } from '../../domain/constants/slots.constants.js';
import { daySlotOf, slotOfRecord } from '../../domain/slots.js';
import { PlanDueSlots } from './plan-due-slots.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** First `count` ids of the form "r-<n>" that take slot `slot` on TODAY. */
function idsInSlot(slot: number, count: number): string[] {
  const ids: string[] = [];

  for (let n = 0; ids.length < count; n++)
    if (daySlotOf(slotOfRecord(`r-${n}`), TODAY) === slot) ids.push(`r-${n}`);

  return ids;
}

/** One id of the form "r-<n>" for each slot from 0 to `last` on TODAY, found in a single pass. */
function oneIdPerSlot(last: number): string[] {
  const bySlot = new Map<number, string>();

  for (let n = 0; bySlot.size <= last; n++) {
    const slot = daySlotOf(slotOfRecord(`r-${n}`), TODAY);

    if (slot <= last && !bySlot.has(slot)) bySlot.set(slot, `r-${n}`);
  }

  return Array.from({ length: last + 1 }, (_, slot) => bySlot.get(slot) ?? '');
}

function planner(world: DispatchWorld, options: { pageSize?: number; maxRunMs?: number } = {}) {
  return new PlanDueSlots({
    ...world,
    options: { pageSize: options.pageSize ?? 100, maxRunMs: options.maxRunMs ?? 50_000 },
  });
}

async function drainMessages(world: DispatchWorld): Promise<ExecutionMessage[]> {
  const all: ExecutionMessage[] = [];

  for (;;) {
    const batch = await world.queue.receive(100);

    if (batch.length === 0) return all;

    for (const delivery of batch) {
      all.push(delivery.message);
      await world.queue.ack(delivery);
    }
  }
}

describe('PlanDueSlots', () => {
  it('reports slot lag: none when caught up, all when cut short', async () => {
    const caughtUp = dispatchWorld({ startAt: DAY_START + 2 * MINUTE + 30_000 });

    await planner(caughtUp).execute();
    expect(caughtUp.metrics.lastGauge(METRIC.PLANNING_LAG_SLOTS)).toBe(0);

    const starved = dispatchWorld({ startAt: DAY_START + 2 * MINUTE + 30_000 });

    await planner(starved, { maxRunMs: 0 }).execute();
    expect(starved.metrics.lastGauge(METRIC.PLANNING_LAG_SLOTS)).toBe(3);
  });

  it('enqueues attempt 1 for every record of every slot up to the current one', async () => {
    const world = dispatchWorld({ startAt: DAY_START + 2 * MINUTE + 30_000 });
    const [due0] = idsInSlot(0, 1);
    const [due2] = idsInSlot(2, 1);
    const [later] = idsInSlot(3, 1);

    for (const id of [due0, due2, later]) if (id) world.catalog.upsert(record(id));

    const run = await planner(world).execute();

    expect(run).toEqual({
      date: TODAY,
      fromSlot: 0,
      lastPlannedSlot: 2,
      enqueued: 2,
      invalidRows: 0,
      stoppedBy: 'caught_up',
    });
    const messages = await drainMessages(world);

    expect(messages.map((m) => m.recordId).sort()).toEqual([due0, due2].sort());
    expect(messages.every((m) => m.attempt === 1 && m.businessDate === TODAY)).toBe(true);
    expect(await world.plannerState.get(TODAY)).toEqual({ lastPlannedSlot: 2, cursor: null });
  });

  it('continues from the mark on the next tick and does nothing when caught up', async () => {
    const world = dispatchWorld({ startAt: DAY_START + 5 * MINUTE });
    const [inSlot6] = idsInSlot(6, 1);

    if (inSlot6) world.catalog.upsert(record(inSlot6));

    await planner(world).execute();
    expect(await planner(world).execute()).toMatchObject({ enqueued: 0, stoppedBy: 'caught_up' });

    world.clock.advance(MINUTE);
    expect(await planner(world).execute()).toMatchObject({
      fromSlot: 6,
      lastPlannedSlot: 6,
      enqueued: 1,
    });
  });

  it('pages through a slot with more records than one page', async () => {
    const world = dispatchWorld({ startAt: DAY_START });

    for (const id of idsInSlot(0, 5)) world.catalog.upsert(record(id));
    expect((await planner(world, { pageSize: 2 }).execute()).enqueued).toBe(5);
    expect(await drainMessages(world)).toHaveLength(5);
  });

  it('skips invalid catalog rows, keeps planning the rest of the day and counts them', async () => {
    const world = dispatchWorld({ startAt: DAY_START + 2 * MINUTE });
    const [bad, good] = idsInSlot(0, 2);
    const [later] = idsInSlot(2, 1);

    if (!bad || !good || !later) throw new Error('no ids');

    world.catalog.upsertRow({ id: bad, provider: '', endpoint: '/v1/q', body: '{}' });
    world.catalog.upsert(record(good));
    world.catalog.upsert(record(later, toProviderId('Mercado Pago')));

    const run = await planner(world, { pageSize: 1 }).execute();

    expect(run).toMatchObject({ lastPlannedSlot: 2, enqueued: 2, invalidRows: 1 });
    expect((await drainMessages(world)).map((m) => m.recordId).sort()).toEqual(
      [good, later].sort(),
    );
    expect(world.metrics.count('planning.invalid_rows')).toBe(1);
    expect(world.logger.find('invalid catalog rows skipped')?.fields).toMatchObject({
      slot: 0,
      invalidRows: 1,
    });
  });

  it('groups messages by the record provider', async () => {
    const world = dispatchWorld({ startAt: DAY_START });
    const [a, b] = idsInSlot(0, 2);

    if (a && b) {
      world.catalog.upsert(record(a, ACME));
      world.catalog.upsert(record(b, GLOBEX));
    }

    await planner(world).execute();
    const providers = (await drainMessages(world)).map((m) => m.provider).sort();

    expect(providers).toEqual(['acme', 'globex']);
  });

  it('plans the whole day at once when asked to (demos)', async () => {
    const world = dispatchWorld({ startAt: DAY_START });
    const [last] = idsInSlot(1439, 1);

    if (last) world.catalog.upsert(record(last));

    const run = await planner(world).execute({ throughEndOfDay: true });

    expect(run).toMatchObject({ lastPlannedSlot: 1439, enqueued: 1 });
  });

  it('stops without error when another planner advanced the mark first', async () => {
    const world = dispatchWorld({ startAt: DAY_START + 3 * MINUTE });
    const racing = new PlanDueSlots({
      ...world,
      plannerState: {
        get: (date) => world.plannerState.get(date),
        advance: async (date, from, to) => {
          await world.plannerState.advance(date, from, to);

          return world.plannerState.advance(date, from, to);
        },
      },
      options: { pageSize: 100, maxRunMs: 50_000 },
    });

    expect(await racing.execute()).toMatchObject({ lastPlannedSlot: -1, stoppedBy: 'lost_race' });
    // The mark is the winner's now: this planner's view of the lag would be stale.
    expect(world.metrics.lastGauge(METRIC.PLANNING_LAG_SLOTS)).toBeUndefined();
  });

  it('stops at the time budget and resumes from the mark on the next tick', async () => {
    const world = dispatchWorld({ startAt: DAY_START + 9 * MINUTE });
    const slowCatalog = new (class extends InMemoryQueryCatalog {
      override listBySlot(
        slot: number,
        cursor: string | null,
        limit: number,
      ): Promise<CatalogPage> {
        world.clock.advance(400);

        return super.listBySlot(slot, cursor, limit);
      }
    })();
    const plan = new PlanDueSlots({
      ...world,
      catalog: slowCatalog,
      options: { pageSize: 100, maxRunMs: 1_000 },
    });
    const first = await plan.execute();

    expect(first).toMatchObject({ lastPlannedSlot: 2, stoppedBy: 'time_budget' });
    expect(await plan.execute()).toMatchObject({ fromSlot: 3 });
  });

  it('starts a new business date from slot 0 (earlier days are not recovered)', async () => {
    const world = dispatchWorld({ startAt: DAY_START + 1439 * MINUTE });

    await planner(world).execute();
    world.clock.advance(MINUTE);
    const run = await planner(world).execute();

    expect(run).toMatchObject({ date: '2026-12-01', fromSlot: 0, lastPlannedSlot: 0 });
  });

  it('makes the last slot due an hour before the day ends', async () => {
    const world = dispatchWorld({ startAt: DAY_START + 1439 * SLOT_INTERVAL_MS - 1 });
    const [last] = idsInSlot(1439, 1);

    if (last) world.catalog.upsert(record(last));

    await world.plannerState.advance(TODAY, START_OF_DAY_MARK, {
      lastPlannedSlot: 1435,
      cursor: null,
    });

    expect(await planner(world).execute()).toMatchObject({ lastPlannedSlot: 1438, enqueued: 0 });
    world.clock.set(DAY_START + 23 * HOUR - 1);
    expect(await planner(world).execute()).toMatchObject({
      lastPlannedSlot: 1439,
      enqueued: 1,
      stoppedBy: 'caught_up',
    });
  });

  it('spreads a backlog over several runs without skipping a slot', async () => {
    const world = dispatchWorld({ startAt: DAY_START + 14 * HOUR });
    const due = Math.floor((14 * HOUR) / SLOT_INTERVAL_MS);
    const ids = oneIdPerSlot(due);

    for (const id of ids) world.catalog.upsert(record(id));

    const first = await planner(world).execute();

    expect(first).toMatchObject({
      lastPlannedSlot: MAX_SLOTS_PER_RUN - 1,
      enqueued: MAX_SLOTS_PER_RUN,
      stoppedBy: 'run_limit',
    });
    // The lag gauge still reports the real distance to the slot that is due.
    expect(world.metrics.lastGauge(METRIC.PLANNING_LAG_SLOTS)).toBe(due - MAX_SLOTS_PER_RUN + 1);

    let enqueued = first.enqueued;

    for (let run = 1; run * MAX_SLOTS_PER_RUN <= due; run++)
      enqueued += (await planner(world).execute()).enqueued;

    expect(await world.plannerState.get(TODAY)).toEqual({ lastPlannedSlot: due, cursor: null });
    expect(enqueued).toBe(ids.length);
    expect((await drainMessages(world)).map((m) => m.recordId).sort()).toEqual([...ids].sort());
  });

  it('plans the whole backlog in one run once the planning window is over', async () => {
    const world = dispatchWorld({ startAt: DAY_START + 23 * HOUR });
    const ids = oneIdPerSlot(40);

    for (const id of ids) world.catalog.upsert(record(id));

    expect(await planner(world).execute()).toMatchObject({
      fromSlot: 0,
      lastPlannedSlot: 1439,
      enqueued: ids.length,
      stoppedBy: 'caught_up',
    });
  });

  it('resumes inside a slot from the cursor it stopped at', async () => {
    const world = dispatchWorld({ startAt: DAY_START });
    const slowCatalog = new (class extends InMemoryQueryCatalog {
      override listBySlot(
        slot: number,
        cursor: string | null,
        limit: number,
      ): Promise<CatalogPage> {
        world.clock.advance(400);

        return super.listBySlot(slot, cursor, limit);
      }
    })();
    const ids = idsInSlot(0, 5);

    for (const id of ids) slowCatalog.upsert(record(id));

    const plan = new PlanDueSlots({
      ...world,
      catalog: slowCatalog,
      options: { pageSize: 2, maxRunMs: 500 },
    });
    const first = await plan.execute();

    expect(first).toMatchObject({ lastPlannedSlot: -1, enqueued: 4, stoppedBy: 'time_budget' });
    expect((await world.plannerState.get(TODAY)).cursor).not.toBeNull();

    const second = await plan.execute();

    expect(second).toMatchObject({ fromSlot: 0, lastPlannedSlot: 0, enqueued: 1 });
    expect((await drainMessages(world)).map((m) => m.recordId).sort()).toEqual([...ids].sort());
  });

  it('gives a record a different slot on the next date', async () => {
    const world = dispatchWorld({ startAt: DAY_START + 24 * HOUR + 30 * MINUTE });
    const [id] = idsInSlot(0, 1);

    if (!id) throw new Error('no id');

    world.catalog.upsert(record(id));
    // Half an hour into the next date the record's slot of TODAY (0) is due, but not its own.
    expect(daySlotOf(slotOfRecord(id), toBusinessDate('2026-12-01'))).toBe(889);
    expect(await planner(world).execute()).toMatchObject({ date: '2026-12-01', enqueued: 0 });
  });
});

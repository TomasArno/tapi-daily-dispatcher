import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { START_OF_DAY_MARK } from '../../src/planning/index.js';
import type { PlannerMark } from '../../src/planning/index.js';
import { DAY, NEXT_DAY } from './constants/planner-state-store.constants.js';
import type { PlannerStateStoreHarness } from './types/planner-state-store.types.js';

export type { PlannerStateStoreHarness } from './types/planner-state-store.types.js';

/** Mark with every slot up to `lastPlannedSlot` done and, optionally, a cursor inside the next one. */
const mark = (lastPlannedSlot: number, cursor: string | null = null): PlannerMark => ({
  lastPlannedSlot,
  cursor,
});

/** Semantics of spec §8 for PlannerStateStore. */
export function plannerStateStoreContract(
  makeHarness: () => Promise<PlannerStateStoreHarness>,
): void {
  describe('PlannerStateStore contract', () => {
    let harness: PlannerStateStoreHarness;

    beforeEach(async () => {
      harness = await makeHarness();
    });
    afterEach(async () => {
      await harness.dispose();
    });

    it('reports the start-of-day mark for a date never planned', async () => {
      expect(await harness.store.get(DAY)).toEqual(START_OF_DAY_MARK);
    });

    it('advances the mark when it still holds the expected one', async () => {
      expect(await harness.store.advance(DAY, START_OF_DAY_MARK, mark(0))).toBe(true);
      expect(await harness.store.advance(DAY, mark(0), mark(5))).toBe(true);
      expect(await harness.store.get(DAY)).toEqual(mark(5));
    });

    it('refuses to advance from a mark that is no longer the current one', async () => {
      await harness.store.advance(DAY, START_OF_DAY_MARK, mark(3));
      expect(await harness.store.advance(DAY, mark(1), mark(4))).toBe(false);
      expect(await harness.store.advance(DAY, START_OF_DAY_MARK, mark(4))).toBe(false);
      expect(await harness.store.get(DAY)).toEqual(mark(3));
    });

    it('keeps the cursor inside a slot and resumes from it', async () => {
      expect(await harness.store.advance(DAY, START_OF_DAY_MARK, mark(-1, 'page-1'))).toBe(true);
      expect(await harness.store.get(DAY)).toEqual(mark(-1, 'page-1'));
      expect(await harness.store.advance(DAY, mark(-1, 'page-1'), mark(-1, 'page-2'))).toBe(true);
      expect(await harness.store.advance(DAY, mark(-1, 'page-2'), mark(0))).toBe(true);
      expect(await harness.store.get(DAY)).toEqual(mark(0));
    });

    it('compares the cursor as part of the mark', async () => {
      await harness.store.advance(DAY, START_OF_DAY_MARK, mark(-1, 'page-1'));
      expect(await harness.store.advance(DAY, START_OF_DAY_MARK, mark(0))).toBe(false);
      expect(await harness.store.advance(DAY, mark(-1, 'page-9'), mark(0))).toBe(false);
      await harness.store.advance(DAY, mark(-1, 'page-1'), mark(2));
      expect(await harness.store.advance(DAY, mark(2, 'page-1'), mark(3))).toBe(false);
      expect(await harness.store.get(DAY)).toEqual(mark(2));
    });

    it('keeps one mark per business date', async () => {
      await harness.store.advance(DAY, START_OF_DAY_MARK, mark(10));
      expect(await harness.store.get(NEXT_DAY)).toEqual(START_OF_DAY_MARK);
      expect(await harness.store.advance(NEXT_DAY, START_OF_DAY_MARK, mark(0))).toBe(true);
      expect(await harness.store.get(DAY)).toEqual(mark(10));
    });

    it('lets exactly one of several concurrent planners win the same advance', async () => {
      const results = await Promise.all(
        Array.from({ length: 8 }, () => harness.store.advance(DAY, START_OF_DAY_MARK, mark(0))),
      );

      expect(results.filter(Boolean)).toHaveLength(1);
      expect(await harness.store.get(DAY)).toEqual(mark(0));
    });

    it('lets exactly one win a concurrent advance from a cursor', async () => {
      await harness.store.advance(DAY, START_OF_DAY_MARK, mark(4, 'page-1'));
      const results = await Promise.all(
        Array.from({ length: 8 }, (_, i) =>
          harness.store.advance(DAY, mark(4, 'page-1'), mark(4, `page-${i + 2}`)),
        ),
      );

      expect(results.filter(Boolean)).toHaveLength(1);
      expect((await harness.store.get(DAY)).cursor).not.toBe('page-1');
    });
  });
}

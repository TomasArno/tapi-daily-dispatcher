import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DAY, NEXT_DAY } from './constants/planner-state-store.constants.js';
import type { PlannerStateStoreHarness } from './types/planner-state-store.types.js';

export type { PlannerStateStoreHarness } from './types/planner-state-store.types.js';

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

    it('reports −1 for a date never planned', async () => {
      expect(await harness.store.get(DAY)).toBe(-1);
    });

    it('advances the mark when it still holds the expected slot', async () => {
      expect(await harness.store.advance(DAY, -1, 0)).toBe(true);
      expect(await harness.store.advance(DAY, 0, 5)).toBe(true);
      expect(await harness.store.get(DAY)).toBe(5);
    });

    it('refuses to advance from a slot that is no longer the mark', async () => {
      await harness.store.advance(DAY, -1, 3);
      expect(await harness.store.advance(DAY, 1, 4)).toBe(false);
      expect(await harness.store.advance(DAY, -1, 4)).toBe(false);
      expect(await harness.store.get(DAY)).toBe(3);
    });

    it('keeps one mark per business date', async () => {
      await harness.store.advance(DAY, -1, 10);
      expect(await harness.store.get(NEXT_DAY)).toBe(-1);
      expect(await harness.store.advance(NEXT_DAY, -1, 0)).toBe(true);
      expect(await harness.store.get(DAY)).toBe(10);
    });

    it('lets exactly one of several concurrent planners win the same advance', async () => {
      const results = await Promise.all(
        Array.from({ length: 8 }, () => harness.store.advance(DAY, -1, 0)),
      );

      expect(results.filter(Boolean)).toHaveLength(1);
      expect(await harness.store.get(DAY)).toBe(0);
    });
  });
}

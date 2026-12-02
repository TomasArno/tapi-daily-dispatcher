import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ProviderHealth, ProviderHealthStore } from '../../src/dispatch/index.js';
import { BLOCK_REASON, SAVE_RESULT_KIND, initialProviderHealth } from '../../src/dispatch/index.js';
import { ACME } from './constants/provider-health-store.constants.js';
import type { ProviderHealthStoreHarness } from './types/provider-health-store.types.js';

export type { ProviderHealthStoreHarness } from './types/provider-health-store.types.js';

/** Semantics of spec §8 for ProviderHealthStore. */
export function providerHealthStoreContract(
  makeHarness: () => Promise<ProviderHealthStoreHarness>,
): void {
  describe('ProviderHealthStore contract', () => {
    let harness: ProviderHealthStoreHarness;
    let store: ProviderHealthStore;

    beforeEach(async () => {
      harness = await makeHarness();
      store = harness.store;
    });
    afterEach(async () => {
      await harness.dispose();
    });

    it('returns a closed, unpaused health at version 0 for an unknown provider', async () => {
      expect(await store.get(ACME)).toEqual(initialProviderHealth(ACME));
    });

    it('saves at the next version and reads every field back', async () => {
      const health: ProviderHealth = {
        ...initialProviderHealth(ACME),
        consecutiveFailures: 4,
        trips: 2,
        blockedUntil: 1_764_460_800_123,
        blockReason: BLOCK_REASON.TIMEOUT_COOLDOWN,
      };

      expect(await store.save(health)).toEqual({
        kind: 'saved',
        health: { ...health, version: 1 },
      });
      expect(await store.get(ACME)).toEqual({ ...health, version: 1 });
    });

    it('clears a pause back to nulls', async () => {
      const saved = await store.save({
        ...initialProviderHealth(ACME),
        blockedUntil: 5,
        blockReason: BLOCK_REASON.THROTTLED,
      });

      if (saved.kind !== SAVE_RESULT_KIND.SAVED) throw new Error('expected saved');

      await store.save({ ...saved.health, blockedUntil: null, blockReason: null });
      expect(await store.get(ACME)).toMatchObject({
        blockedUntil: null,
        blockReason: null,
        version: 2,
      });
    });

    it('rejects a save over a version that changed since it was read', async () => {
      const read = await store.get(ACME);

      await store.save({ ...read, trips: 1 });
      expect(await store.save({ ...read, trips: 7 })).toEqual({ kind: 'stale' });
      expect((await store.get(ACME)).trips).toBe(1);
    });

    it('lets exactly one of several concurrent writers of the same version win', async () => {
      const read = await store.get(ACME);
      const results = await Promise.all(
        Array.from({ length: 6 }, (_, i) => store.save({ ...read, consecutiveFailures: i })),
      );

      expect(results.filter((r) => r.kind === SAVE_RESULT_KIND.SAVED)).toHaveLength(1);
    });
  });
}

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ProviderLeaseStore } from '../../src/dispatch/index.js';
import { ACME, GLOBEX } from './constants/provider-lease-store.constants.js';
import type { ProviderLeaseStoreHarness } from './types/provider-lease-store.types.js';

export type { ProviderLeaseStoreHarness } from './types/provider-lease-store.types.js';

/** Semantics of spec §8 for ProviderLeaseStore (second barrier of I1). */
export function providerLeaseStoreContract(
  makeHarness: () => Promise<ProviderLeaseStoreHarness>,
): void {
  describe('ProviderLeaseStore contract', () => {
    let harness: ProviderLeaseStoreHarness;
    let leases: ProviderLeaseStore;
    /** Lets a lease outlive its TTL, plus the settle margin for real-time stores. */
    const expire = () => harness.advance(harness.ttlMs + harness.settleMs);

    beforeEach(async () => {
      harness = await makeHarness();
      leases = harness.leases;
    });
    afterEach(async () => {
      await harness.dispose();
    });

    it('grants a free provider to the first owner with a ttl-long lease', async () => {
      const lease = await leases.acquire(ACME, 'owner-1', harness.ttlMs);

      expect(lease).toMatchObject({ provider: 'acme', owner: 'owner-1' });
      expect((lease?.expiresAt ?? 0) - (lease?.acquiredAt ?? 0)).toBe(harness.ttlMs);
    });

    it('refuses a live lease to anyone, the same owner included', async () => {
      await leases.acquire(ACME, 'owner-1', harness.ttlMs);
      expect(await leases.acquire(ACME, 'owner-2', harness.ttlMs)).toBeNull();
      expect(await leases.acquire(ACME, 'owner-1', harness.ttlMs)).toBeNull();
    });

    it('keeps providers independent', async () => {
      await leases.acquire(ACME, 'owner-1', harness.ttlMs);
      expect(await leases.acquire(GLOBEX, 'owner-2', harness.ttlMs)).not.toBeNull();
    });

    it('frees the provider on release by its owner', async () => {
      const lease = await leases.acquire(ACME, 'owner-1', harness.ttlMs);

      if (lease) await leases.release(lease);

      expect(await leases.current(ACME)).toBeNull();
      expect(await leases.acquire(ACME, 'owner-2', harness.ttlMs)).not.toBeNull();
    });

    it('ignores a release by someone who is not the owner', async () => {
      const lease = await leases.acquire(ACME, 'owner-1', harness.ttlMs);

      if (lease) await leases.release({ ...lease, owner: 'intruder' });

      expect(await leases.acquire(ACME, 'owner-2', harness.ttlMs)).toBeNull();
    });

    it('lets an expired lease be acquired again', async () => {
      await leases.acquire(ACME, 'owner-1', harness.ttlMs);
      await expire();
      expect(await leases.acquire(ACME, 'owner-2', harness.ttlMs)).toMatchObject({
        owner: 'owner-2',
      });
    });

    it('never lets a late release of an expired lease free the new holder', async () => {
      const old = await leases.acquire(ACME, 'owner-1', harness.ttlMs);

      await expire();
      await leases.acquire(ACME, 'owner-2', harness.ttlMs);
      if (old) await leases.release(old);

      expect(await leases.current(ACME)).toMatchObject({ owner: 'owner-2' });
      expect(await leases.acquire(ACME, 'owner-3', harness.ttlMs)).toBeNull();
    });

    it('reports the live lease as current, and null when free or expired', async () => {
      expect(await leases.current(ACME)).toBeNull();
      const lease = await leases.acquire(ACME, 'owner-1', harness.ttlMs);

      expect(await leases.current(ACME)).toEqual(lease);
      await expire();
      expect(await leases.current(ACME)).toBeNull();
    });

    it('grants the lease to exactly one of several concurrent acquirers', async () => {
      const results = await Promise.all(
        Array.from({ length: 10 }, (_, i) => leases.acquire(ACME, `owner-${i}`, harness.ttlMs)),
      );

      expect(results.filter((lease) => lease !== null)).toHaveLength(1);
    });
  });
}

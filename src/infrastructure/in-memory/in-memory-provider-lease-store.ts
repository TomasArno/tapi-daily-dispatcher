import type { ProviderLease, ProviderLeaseStore } from '../../dispatch/index.js';
import type { Clock, ProviderId } from '../../shared/kernel/index.js';

/** Per-provider lease with expiry by the injected clock. */
export class InMemoryProviderLeaseStore implements ProviderLeaseStore {
  private readonly leases = new Map<ProviderId, ProviderLease>();

  constructor(private readonly clock: Clock) {}

  /** Takes the lease unless an unexpired one exists. */
  acquire(provider: ProviderId, owner: string, ttlMs: number): Promise<ProviderLease | null> {
    const now = this.clock.now();
    const existing = this.leases.get(provider);

    if (existing && existing.expiresAt > now) return Promise.resolve(null);

    const lease: ProviderLease = { provider, owner, acquiredAt: now, expiresAt: now + ttlMs };

    this.leases.set(provider, lease);

    return Promise.resolve(lease);
  }

  /** Frees the lease only if the caller still owns it. */
  release(lease: ProviderLease): Promise<void> {
    if (this.leases.get(lease.provider)?.owner === lease.owner) this.leases.delete(lease.provider);

    return Promise.resolve();
  }

  /** The unexpired lease of a provider, if any. */
  current(provider: ProviderId): Promise<ProviderLease | null> {
    const lease = this.leases.get(provider);

    return Promise.resolve(lease && lease.expiresAt > this.clock.now() ? lease : null);
  }
}

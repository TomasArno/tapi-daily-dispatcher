import type { ProviderId } from '../../../shared/kernel/index.js';
import type { ProviderLease } from '../../domain/types/provider-lease.types.js';

/**
 * Atomic, expiring mutual exclusion per provider. `acquire` returns null while a live lease
 * exists (even for the same owner); an expired lease can be acquired again. `release` deletes
 * only if `lease.owner` still holds it. `current` returns the live lease or null.
 */
export interface ProviderLeaseStore {
  /** Takes the provider's lease for `ttlMs`, or returns null when someone holds a live one. */
  acquire(provider: ProviderId, owner: string, ttlMs: number): Promise<ProviderLease | null>;
  /** Frees the lease if its owner still holds it; a late release never frees another's lease. */
  release(lease: ProviderLease): Promise<void>;
  /** The live lease of the provider, or null when nobody may be calling it. */
  current(provider: ProviderId): Promise<ProviderLease | null>;
}

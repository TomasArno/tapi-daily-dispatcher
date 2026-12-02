import type { ProviderId } from '../../../shared/kernel/index.js';

/** Exclusive, expiring permission to call a provider: the second barrier of I1. */
export interface ProviderLease {
  readonly provider: ProviderId;
  /** Unique per acquisition, so a late release can never free someone else's lease. */
  readonly owner: string;
  readonly acquiredAt: number;
  readonly expiresAt: number;
}

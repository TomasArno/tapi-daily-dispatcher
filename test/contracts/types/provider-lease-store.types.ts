import type { ProviderLeaseStore } from '../../../src/dispatch/index.js';

export interface ProviderLeaseStoreHarness {
  /** Starts with no leases for every test. */
  readonly leases: ProviderLeaseStore;
  /** TTL the tests acquire with; keep it short (a few hundred ms) for stores on real time. */
  readonly ttlMs: number;
  /** Extra wait past expiry to absorb clock skew between the test and the store (0 if virtual). */
  readonly settleMs: number;
  /** Lets time pass: advances a fake clock, or sleeps for stores on real time. */
  advance(ms: number): Promise<void>;
  /** Releases the store's resources and deletes what the test wrote. */
  dispose(): Promise<void>;
}

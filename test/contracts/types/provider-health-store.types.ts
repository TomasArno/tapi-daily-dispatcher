import type { ProviderHealthStore } from '../../../src/dispatch/index.js';

export interface ProviderHealthStoreHarness {
  /** Starts empty for every test. */
  readonly store: ProviderHealthStore;
  /** Releases the store's resources and deletes what the test wrote. */
  dispose(): Promise<void>;
}

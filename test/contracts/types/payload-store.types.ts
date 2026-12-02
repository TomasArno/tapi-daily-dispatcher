import type { PayloadStore } from '../../../src/dispatch/index.js';

export interface PayloadStoreHarness {
  /** Starts empty for every test. */
  readonly store: PayloadStore;
  /** Releases the store's resources and deletes what the test wrote. */
  dispose(): Promise<void>;
}

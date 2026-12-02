import type { ExecutionStore } from '../../../src/dispatch/index.js';
import type { BusinessDate, ProviderId } from '../../../src/shared/kernel/index.js';

export interface ExecutionStoreHarness {
  /** Starts empty for every test. */
  readonly store: ExecutionStore;
  /** Releases the store's resources and deletes what the test wrote. */
  dispose(): Promise<void>;
}

/** Fields a fixture execution is built from; everything else takes the fixture defaults. */
export interface Spec {
  readonly id: string;
  readonly date?: BusinessDate;
  readonly provider?: ProviderId;
  readonly startedAt?: number;
}

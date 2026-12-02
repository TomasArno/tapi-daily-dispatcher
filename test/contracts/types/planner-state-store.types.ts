import type { PlannerStateStore } from '../../../src/planning/index.js';

export interface PlannerStateStoreHarness {
  /** Starts empty for every test. */
  readonly store: PlannerStateStore;
  /** Releases the store's resources and deletes what the test wrote. */
  dispose(): Promise<void>;
}

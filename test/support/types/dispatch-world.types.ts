import type { DispatchPolicy } from '../../../src/dispatch/index.js';
import type { dispatchWorld } from '../dispatch-world.js';

/** Overrides for `dispatchWorld`; every field is optional and falls back to the scenario defaults. */
export interface WorldOptions {
  readonly policy?: Partial<DispatchPolicy>;
  readonly startAt?: number;
  readonly seed?: number;
}

/** Everything `dispatchWorld` builds: each port wired to its in-memory adapter. */
export type DispatchWorld = ReturnType<typeof dispatchWorld>;

import type { ProviderId } from '../../../src/shared/kernel/index.js';
import type { Faults } from './scenario.types.js';
import type { VirtualScheduler } from '../scheduler.js';
import type { CRASH_POINT } from '../constants/worker-ports.constants.js';
import type { FaultCounters } from '../worker-ports.js';

/** Where in a call a worker can die. */
export type CrashPoint = (typeof CRASH_POINT)[keyof typeof CRASH_POINT];

/** Runs one async port operation on behalf of a caller (e.g. delaying or killing it). */
export type Wrap = <R>(op: () => Promise<R>) => Promise<R>;

/** What the fault injectors of a worker need from the simulation. */
export interface InjectionContext {
  readonly seed: number;
  readonly scheduler: VirtualScheduler;
  readonly faults: Faults;
  readonly counters: FaultCounters;
  readonly providerIndex: ReadonlyMap<ProviderId, number>;
}

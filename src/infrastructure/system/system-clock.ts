import type { Clock } from '../../shared/kernel/index.js';

/** Wall clock of the machine; the only place `Date.now()` is allowed. */
export class SystemClock implements Clock {
  /** Current time in epoch milliseconds. */
  now(): number {
    return Date.now();
  }
}

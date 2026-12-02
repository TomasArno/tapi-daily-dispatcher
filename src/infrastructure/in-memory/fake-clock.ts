import type { Clock } from '../../shared/kernel/index.js';
import { AppError, ERROR_CODE } from '../../shared/kernel/index.js';

/** Virtual time: moves only when a test or the simulator says so. */
export class FakeClock implements Clock {
  private current: number;

  constructor(startMs = 0) {
    this.current = startMs;
  }

  /** Current virtual time in epoch milliseconds. */
  now(): number {
    return this.current;
  }

  /** Jumps to an absolute virtual time; unlike `advance` it may go backwards. */
  set(ms: number): void {
    this.current = ms;
  }

  /** Moves virtual time forward; refuses negative amounts so time never runs backwards by accident. */
  advance(ms: number): void {
    if (ms < 0) throw new AppError(ERROR_CODE.CLOCK_MOVED_BACKWARDS, { ms });

    this.current += ms;
  }
}

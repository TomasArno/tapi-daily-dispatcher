import type { Random } from '../../shared/kernel/index.js';

/** Real randomness for production; tests and the simulator use a seeded one. */
export class SystemRandom implements Random {
  /** Next value in [0, 1). */
  next(): number {
    return Math.random();
  }
}

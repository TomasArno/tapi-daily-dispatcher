import type { Clock, Logger } from '../../../shared/kernel/index.js';

/** One unit of planner work; steps run in order inside a tick. */
export interface TickStep {
  readonly name: string;
  /** Does the step's work; a rejection is logged by the tick and does not stop the others. */
  run(): Promise<unknown>;
}

/** Settings and collaborators of the planner loop. */
export interface PlannerLoopOptions {
  readonly steps: readonly TickStep[];
  /** Interval between tick starts, in milliseconds. */
  readonly tickMs: number;
  readonly clock: Clock;
  readonly logger: Logger;
  /** Called after every tick, failed steps included, to prove the loop is not hung. */
  readonly heartbeat?: () => void;
}

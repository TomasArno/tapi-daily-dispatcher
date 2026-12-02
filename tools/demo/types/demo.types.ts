import type { z } from 'zod';
import type { CallStatsSchema, CountsSchema, MockStatsSchema } from '../schemas/demo.schemas.js';

/** Where the demo's services listen and how long it waits for the day to finish. */
export interface DemoConfig {
  readonly mockUrl: string;
  readonly sqsUrl: string;
  readonly opsUrl: string;
  readonly opsKey: string;
  /** How long to wait for every execution to reach a terminal state, in ms. */
  readonly timeLimitMs: number;
  /** The business day being demonstrated, as `YYYY-MM-DD`. */
  readonly date: string;
}

/** The ops API's read-only summary of a day. */
export type Counts = z.infer<typeof CountsSchema>;

/** Calls the mock API saw, for one provider or for all of them. */
export type CallStats = z.infer<typeof CallStatsSchema>;

/** The mock API's own view of the calls it received. */
export type MockStats = z.infer<typeof MockStatsSchema>;

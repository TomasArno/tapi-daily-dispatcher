import type { z } from 'zod';
import type { SummarizeDay } from '../../../src/reconciliation/index.js';
import type { BusinessDate } from '../../../src/shared/kernel/index.js';
import type { CallStatsSchema, MockStatsSchema } from '../schemas/demo.schemas.js';

/** Where the demo's services listen and how long it waits for the day to finish. */
export interface DemoConfig {
  readonly mockUrl: string;
  readonly sqsUrl: string;
  /** The stack's Postgres as seen from the host, where the demo reads the day summary. */
  readonly databaseUrl: string;
  /** How long to wait for every execution to reach a terminal state, in ms. */
  readonly timeLimitMs: number;
  /** The business day being demonstrated, as `YYYY-MM-DD`. */
  readonly date: BusinessDate;
}

/** SummarizeDay wired to the stack's Postgres, and the way to release its connections. */
export interface DayReader {
  readonly summarizeDay: SummarizeDay;
  /** Ends the pool; call once, after the last summary. */
  close(): Promise<void>;
}

/** Calls the mock API saw, for one provider or for all of them. */
export type CallStats = z.infer<typeof CallStatsSchema>;

/** The mock API's own view of the calls it received. */
export type MockStats = z.infer<typeof MockStatsSchema>;

import { z } from 'zod';

/** The read-only summary of GET /v1/reports/:date (cheap to poll; it never expires anything). */
export const CountsSchema = z.object({
  totalRecords: z.number(),
  totalExecutions: z.number(),
  withoutExecution: z.number(),
  byStatus: z.record(z.string(), z.number()),
});

/** What the mock API counted for one provider, or in total. */
export const CallStatsSchema = z.object({
  calls: z.number(),
  byStatus: z.record(z.string(), z.number()),
  maxInFlight: z.number(),
  violations: z.number(),
});

/** Body of the mock API's `GET /__admin/stats`. */
export const MockStatsSchema = z.object({
  providers: z.record(z.string(), CallStatsSchema),
  totals: CallStatsSchema,
});

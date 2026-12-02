import { z } from 'zod';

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

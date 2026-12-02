import { z } from 'zod';

/** The heartbeat file as written by `FileHeartbeat.beat`; anything else counts as no beat. */
export const heartbeatRecordSchema = z.object({
  oldestBeatAt: z.number(),
  maxAgeMs: z.number().nonnegative(),
});

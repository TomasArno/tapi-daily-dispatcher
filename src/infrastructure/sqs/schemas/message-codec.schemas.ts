import { z } from 'zod';

/** Shape of a queue message body on the wire, before it becomes a domain message. */
export const wireSchema = z.object({
  recordId: z.string(),
  provider: z.string(),
  businessDate: z.string(),
  attempt: z.number().int().min(1),
});

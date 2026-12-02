import { z } from 'zod';
import { ATTEMPT_OUTCOME_KIND, RESULT_BODY_KIND, VERDICT } from '../../../dispatch/index.js';

/** One attempt as stored in the `attempts` JSONB column. */
export const attemptSchema = z.object({
  number: z.number().int(),
  startedAt: z.number(),
  finishedAt: z.number().nullable(),
  outcome: z.enum(ATTEMPT_OUTCOME_KIND).nullable(),
  verdict: z.enum(VERDICT).nullable(),
  httpStatus: z.number().nullable(),
  durationMs: z.number().nullable(),
});

/**
 * The stored result: its status and where the body lives. An inline body is plain `text`, or
 * `textParts` when the text contained NUL characters (see NUL).
 */
export const resultSchema = z.object({
  httpStatus: z.number(),
  body: z.union([
    z.object({ kind: z.literal(RESULT_BODY_KIND.INLINE), text: z.string() }),
    z.object({ kind: z.literal(RESULT_BODY_KIND.INLINE), textParts: z.array(z.string()).min(2) }),
    z.object({ kind: z.literal(RESULT_BODY_KIND.STORED), ref: z.string(), sizeBytes: z.number() }),
  ]),
});

/** The whole `attempts` JSONB column. */
export const attemptsSchema = z.array(attemptSchema);

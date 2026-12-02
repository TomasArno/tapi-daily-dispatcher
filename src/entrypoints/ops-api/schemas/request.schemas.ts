import { z } from 'zod';
import { parseBusinessDate, parseProviderId, parseRecordId } from '../../../shared/kernel/index.js';
import { INCLUDE_BODY_FLAG } from '../constants/request.constants.js';
import { domainString } from '../utils/request.utils.js';

/** Zod over the domain's own parsers, so the API and the domain agree on what a valid id is. */
const businessDate = domainString(parseBusinessDate);
const provider = domainString(parseProviderId);
const recordId = domainString(parseRecordId);

export const reportParams = z.object({ date: businessDate });
export const executionParams = z.object({ date: businessDate, recordId });
export const providerParams = z.object({ provider });

export const executionQuery = z.object({
  includeBody: z.enum(INCLUDE_BODY_FLAG).default(INCLUDE_BODY_FLAG.FALSE),
});

/** Longest pause accepted from an operator: one week. */
export const MAX_PAUSE_MS = 7 * 24 * 3_600_000;

/** Exactly one of `until` (ISO-8601 instant) or `forMs`. */
export const pauseBody = z
  .object({
    until: z.iso.datetime({ offset: true }).optional(),
    forMs: z.number().int().positive().max(MAX_PAUSE_MS).optional(),
  })
  .strict()
  .refine((body) => (body.until === undefined) !== (body.forMs === undefined), {
    error: 'provide exactly one of "until" or "forMs"',
  });

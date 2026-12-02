import { z } from 'zod';

const probability = z.number().min(0).max(1);
const range = z
  .tuple([z.number().min(0), z.number().min(0)])
  .refine(([min, max]) => min <= max, { error: 'range must be [min, max] with min <= max' });

/** A partial profile: any subset of the profile's fields, and nothing else. */
export const profilePatchSchema = z
  .object({
    stage1Ms: range,
    stage2Ms: range,
    p400: probability,
    p401: probability,
    p429: probability,
    p500: probability,
    p503: probability,
    pHang: probability,
    hangMs: z.number().int().min(0),
    retryAfterSeconds: z.number().int().min(0),
  })
  .partial()
  .strict();

/** Bodies of `POST /__admin/profiles`: a new default and/or per-provider overrides. */
export const profilesRequestSchema = z
  .object({
    default: profilePatchSchema.optional(),
    providers: z.record(z.string().min(1), profilePatchSchema).optional(),
  })
  .strict();

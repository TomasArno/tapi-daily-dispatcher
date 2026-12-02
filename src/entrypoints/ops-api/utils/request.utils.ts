import { z } from 'zod';
import type { InvalidValue, Result } from '../../../shared/kernel/index.js';
import { PROBLEM_CODE } from '../constants/problem.constants.js';
import { ApiProblem } from '../problem.js';
import { REQUEST_ROOT_PATH } from '../constants/request.constants.js';

/**
 * A Zod string schema over one of the domain's own parsers, so the API and the domain agree on
 * what a valid id is; the parser's reason becomes the validation issue message.
 */
export function domainString<T>(parse: (raw: string) => Result<T, InvalidValue>) {
  return z.string().transform((raw, ctx): T => {
    const parsed = parse(raw);

    if (!parsed.ok) {
      ctx.addIssue({ code: 'custom', message: parsed.error.reason });

      return z.NEVER;
    }

    return parsed.value;
  });
}

/**
 * Validates one part of the request (params, query or body). Only here does a validation failure
 * become a 400 that names the fields: the issues describe the caller's own input. A schema that
 * fails anywhere else (a stored row) is an internal error and answers the generic 500.
 */
export function parseRequest<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const parsed = schema.safeParse(value);

  if (parsed.success) return parsed.data;

  const detail = parsed.error.issues
    .map((issue) => `${issue.path.join('.') || REQUEST_ROOT_PATH}: ${issue.message}`)
    .join('; ');

  throw new ApiProblem(PROBLEM_CODE.VALIDATION_ERROR, detail);
}

import { SECONDS } from './constants/retry-after.constants.js';

/**
 * Retry-After as milliseconds from `nowMs`: delta-seconds or an HTTP-date. Anything else yields
 * undefined, and a date already in the past yields 0: it is only a hint, never an error.
 */
export function parseRetryAfter(value: string | null, nowMs: number): number | undefined {
  if (value === null) return undefined;

  const trimmed = value.trim();

  if (SECONDS.test(trimmed)) return Number(trimmed) * 1_000;
  // Date.parse is lenient (it reads "-5" as a year); a real HTTP-date always has letters.
  if (!/[a-z]/i.test(trimmed)) return undefined;

  const at = Date.parse(trimmed);

  if (Number.isNaN(at)) return undefined;

  return Math.max(0, at - nowMs);
}

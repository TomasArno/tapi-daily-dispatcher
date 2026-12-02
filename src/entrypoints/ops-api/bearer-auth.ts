import { createHash, timingSafeEqual } from 'node:crypto';
import { BEARER } from './constants/bearer-auth.constants.js';

/**
 * Compares SHA-256 digests with timingSafeEqual: both sides always have the same length, so the
 * comparison time depends on neither the token's length nor how many leading bytes match.
 */
export function tokenMatches(presented: string, expected: string): boolean {
  const a = createHash('sha256').update(presented).digest();
  const b = createHash('sha256').update(expected).digest();

  return timingSafeEqual(a, b);
}

/** The token of an `Authorization: Bearer <token>` header, or null. */
export function bearerToken(header: string | undefined): string | null {
  if (header === undefined) return null;

  return BEARER.exec(header)?.[1] ?? null;
}

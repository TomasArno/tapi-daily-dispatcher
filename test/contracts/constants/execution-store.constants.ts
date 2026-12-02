import { toBusinessDate, toProviderId } from '../../../src/shared/kernel/index.js';

/** The business day most fixtures run on. */
export const DAY = toBusinessDate('2026-11-30');
/** A second day, to prove that queries stay scoped to one date. */
export const OTHER_DAY = toBusinessDate('2026-12-01');
export const ACME = toProviderId('acme');
export const GLOBEX = toProviderId('globex');
/** Fixed epoch-ms origin for fixtures, so timestamps read as offsets from it. */
export const T0 = 1_764_460_800_000;
/** A deadline that never expires in these fixtures. */
export const FAR = Number.MAX_SAFE_INTEGER;

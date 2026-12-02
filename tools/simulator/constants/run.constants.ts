import { HOUR } from './time.constants.js';

/** Differences this close to the deadline are put down to timing and ignored when checking for duplication (I6). */
export const I6_TOLERANCE_MS = 2 * HOUR;

import { toBusinessDate } from '../../../src/shared/kernel/index.js';

export const DAY = toBusinessDate('2026-11-30');
/** The following day, to prove that each date keeps its own mark. */
export const NEXT_DAY = toBusinessDate('2026-12-01');

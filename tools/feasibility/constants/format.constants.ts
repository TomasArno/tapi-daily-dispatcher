import { CAPACITY_VERDICT } from './capacity.constants.js';
import type { Verdict } from '../types/capacity.types.js';

/** How each verdict is written in the report table. */
export const VERDICT_LABELS: Record<Verdict, string> = {
  [CAPACITY_VERDICT.FITS]: 'fits',
  [CAPACITY_VERDICT.TIGHT]: 'tight',
  [CAPACITY_VERDICT.DOES_NOT_FIT]: 'DOES NOT FIT',
};

/** Column headings of the per-provider table, aligned with the rows `formatAssessment` writes. */
export const TABLE_HEADER =
  '  provider            records   mean ms   required s   util   verdict        min conc   capacity@1';

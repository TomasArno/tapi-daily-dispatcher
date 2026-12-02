import type { Brand } from './brand.types.js';

/** 'YYYY-MM-DD' label of a business day (see BusinessCalendar for where the day starts). */
export type BusinessDate = Brand<string, 'BusinessDate'>;

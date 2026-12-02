import { describe, expect, it } from 'vitest';
import {
  businessDateOfEpochDay,
  epochDayOf,
  isBusinessDate,
  parseBusinessDate,
  toBusinessDate,
} from './business-date.js';

describe('BusinessDate', () => {
  it('accepts real calendar dates only', () => {
    expect(isBusinessDate('2024-02-29')).toBe(true);
    expect(isBusinessDate('2023-02-29')).toBe(false);
    expect(isBusinessDate('2026-1-01')).toBe(false);
    expect(parseBusinessDate('garbage').ok).toBe(false);
  });

  it('converts to and from epoch days', () => {
    expect(epochDayOf(toBusinessDate('1970-01-02'))).toBe(1);
    expect(businessDateOfEpochDay(epochDayOf(toBusinessDate('2026-11-30')))).toBe('2026-11-30');
  });
});

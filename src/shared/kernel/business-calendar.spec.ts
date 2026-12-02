import { describe, expect, it } from 'vitest';
import { AppError, ERROR_CODE, MINUTES_PER_DAY, toBusinessDate } from './index.js';
import { businessCalendar } from './business-calendar.js';

const utc = (iso: string): number => Date.parse(iso);

describe('BusinessCalendar with zero offset', () => {
  const calendar = businessCalendar(0);

  it('labels the day by the UTC date and counts slots from midnight', () => {
    expect(calendar.businessDateOf(utc('2026-11-30T00:00:00Z'))).toBe('2026-11-30');
    expect(calendar.slotOf(utc('2026-11-30T00:00:00Z'))).toBe(0);
    expect(calendar.slotOf(utc('2026-11-30T23:59:59.999Z'))).toBe(1439);
  });

  it('places the deadline at the start of the next day', () => {
    const date = toBusinessDate('2026-11-30');

    expect(calendar.startOf(date)).toBe(utc('2026-11-30T00:00:00Z'));
    expect(calendar.deadlineOf(date)).toBe(utc('2026-12-01T00:00:00Z'));
  });
});

describe('BusinessCalendar with a non-zero offset (180 min, Argentina midnight)', () => {
  const calendar = businessCalendar(180);

  it('keeps the previous business date until the offset has passed', () => {
    expect(calendar.businessDateOf(utc('2026-12-01T02:59:59.999Z'))).toBe('2026-11-30');
    expect(calendar.slotOf(utc('2026-12-01T02:59:59.999Z'))).toBe(1439);
  });

  it('rolls over to the next business date exactly at the offset', () => {
    expect(calendar.businessDateOf(utc('2026-12-01T03:00:00Z'))).toBe('2026-12-01');
    expect(calendar.slotOf(utc('2026-12-01T03:00:00Z'))).toBe(0);
    expect(calendar.slotOf(utc('2026-12-01T03:01:00Z'))).toBe(1);
  });

  it('rolls over across a year boundary', () => {
    expect(calendar.businessDateOf(utc('2027-01-01T02:00:00Z'))).toBe('2026-12-31');
    expect(calendar.businessDateOf(utc('2027-01-01T03:00:00Z'))).toBe('2027-01-01');
  });

  it('starts and ends the day at the offset', () => {
    const date = toBusinessDate('2026-11-30');

    expect(calendar.startOf(date)).toBe(utc('2026-11-30T03:00:00Z'));
    expect(calendar.deadlineOf(date)).toBe(utc('2026-12-01T03:00:00Z'));
  });

  it('maps every instant of a day back to that day', () => {
    const date = toBusinessDate('2026-03-15');

    expect(calendar.businessDateOf(calendar.startOf(date))).toBe(date);
    expect(calendar.businessDateOf(calendar.deadlineOf(date) - 1)).toBe(date);
  });
});

describe('BusinessCalendar with a negative offset', () => {
  it('starts the business day before UTC midnight', () => {
    const calendar = businessCalendar(-60);

    expect(calendar.businessDateOf(utc('2026-11-29T23:00:00Z'))).toBe('2026-11-30');
    expect(calendar.slotOf(utc('2026-11-29T23:30:00Z'))).toBe(30);
  });
});

describe('BusinessCalendar configuration', () => {
  it('rejects offsets that are not whole minutes within one day', () => {
    expect(() => businessCalendar(1.5)).toThrow(AppError);
    expect(() => businessCalendar(MINUTES_PER_DAY)).toThrow(
      expect.objectContaining({ code: ERROR_CODE.INVALID_UTC_OFFSET }),
    );
  });
});

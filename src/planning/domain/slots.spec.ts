import { describe, expect, it } from 'vitest';
import { businessDateOfEpochDay, epochDayOf, toBusinessDate } from '../../shared/kernel/index.js';
import {
  SLOTS_PER_DAY,
  SLOT_INTERVAL_MS,
  SLOT_ROTATION_STEP,
} from './constants/slots.constants.js';
import {
  baseSlotOf,
  daySlotOf,
  lastDueSlot,
  slotDueAfterMs,
  slotOfRecord,
  slotRotationOf,
} from './slots.js';

const HOUR = 3_600_000;
const DAY = toBusinessDate('2026-11-30');

/** Greatest common divisor, to check the rotation step against the slots of a day. */
const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

describe('slotOfRecord', () => {
  it('is stable for the same id', () => {
    expect(slotOfRecord('record-42')).toBe(slotOfRecord('record-42'));
  });

  it('always lands within the day', () => {
    for (let i = 0; i < 2000; i++) {
      const slot = slotOfRecord(`r-${i}`);

      expect(slot).toBeGreaterThanOrEqual(0);
      expect(slot).toBeLessThan(SLOTS_PER_DAY);
      expect(Number.isInteger(slot)).toBe(true);
    }
  });

  it('spreads sequential ids over many slots', () => {
    const slots = new Set(Array.from({ length: 5000 }, (_, i) => slotOfRecord(`r-${i}`)));

    expect(slots.size).toBeGreaterThan(1000);
  });

  it('matches the FNV-1a 32-bit reference for a known input', () => {
    // FNV-1a("a") = 0xe40c292c = 3826002220.
    expect(slotOfRecord('a')).toBe(3826002220 % SLOTS_PER_DAY);
  });
});

describe('slot rotation', () => {
  it('uses a step coprime with the slots of a day', () => {
    expect(gcd(SLOT_ROTATION_STEP, SLOTS_PER_DAY)).toBe(1);
  });

  it('moves every record by the step from one date to the next', () => {
    const next = businessDateOfEpochDay(epochDayOf(DAY) + 1);

    expect(daySlotOf(0, next)).toBe((daySlotOf(0, DAY) + SLOT_ROTATION_STEP) % SLOTS_PER_DAY);
    expect(slotRotationOf(DAY)).toBe((epochDayOf(DAY) * SLOT_ROTATION_STEP) % SLOTS_PER_DAY);
  });

  it('takes a record through every slot over 1440 consecutive dates', () => {
    const first = epochDayOf(DAY);
    const slots = new Set(
      Array.from({ length: SLOTS_PER_DAY }, (_, i) =>
        daySlotOf(slotOfRecord('record-42'), businessDateOfEpochDay(first + i)),
      ),
    );

    expect(slots.size).toBe(SLOTS_PER_DAY);
  });

  it('finds the base slot back from the slot of the day', () => {
    for (const base of [0, 1, 700, 1439]) expect(baseSlotOf(daySlotOf(base, DAY), DAY)).toBe(base);
  });

  it('keeps the slots of a date a partition of the day', () => {
    const bases = new Set(
      Array.from({ length: SLOTS_PER_DAY }, (_, slot) => baseSlotOf(slot, DAY)),
    );

    expect(bases.size).toBe(SLOTS_PER_DAY);
  });
});

describe('planning window', () => {
  it('spaces the slots 57.5 s apart', () => {
    expect(SLOT_INTERVAL_MS).toBe(57_500);
    expect(slotDueAfterMs(1439)).toBe(1439 * 57_500);
  });

  it('makes slot 0 due at the start and the last one before 23:00', () => {
    expect(lastDueSlot(0)).toBe(0);
    expect(lastDueSlot(SLOT_INTERVAL_MS - 1)).toBe(0);
    expect(lastDueSlot(SLOT_INTERVAL_MS)).toBe(1);
    expect(lastDueSlot(slotDueAfterMs(1439) - 1)).toBe(1438);
    expect(lastDueSlot(23 * HOUR - 1)).toBe(1439);
  });

  it('leaves the last hour with no new slot', () => {
    expect(lastDueSlot(23 * HOUR)).toBe(1439);
    expect(lastDueSlot(24 * HOUR - 1)).toBe(1439);
  });
});

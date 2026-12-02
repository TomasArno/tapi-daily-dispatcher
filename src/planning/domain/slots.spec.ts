import { describe, expect, it } from 'vitest';
import { SLOTS_PER_DAY } from './constants/slots.constants.js';
import { slotOfRecord } from './slots.js';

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

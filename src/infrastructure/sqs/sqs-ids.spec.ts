import { describe, expect, it } from 'vitest';
import { chunk, sqsId } from './sqs-ids.js';

describe('sqsId', () => {
  it('keeps a key SQS already accepts', () => {
    expect(sqsId('rec-1:2026-11-30:1:acme')).toBe('rec-1:2026-11-30:1:acme');
  });

  it('hashes a key longer than 128 characters to a valid id', () => {
    const key = `${'a'.repeat(64)}:2026-11-30:1:${'p'.repeat(40)}:1764460800000:${'x'.repeat(30)}`;
    const id = sqsId(key);

    expect(id).toMatch(/^sha256-[0-9a-f]{64}$/);
    expect(id.length).toBeLessThanOrEqual(128);
  });

  it('hashes a key with characters outside the allowed set', () => {
    expect(sqsId('rec 1')).toMatch(/^sha256-/);
    expect(sqsId('récord')).toMatch(/^sha256-/);
    // A provider name with a space is a legitimate group: it is hashed, deterministically.
    expect(sqsId('Mercado Pago')).toMatch(/^sha256-[0-9a-f]{64}$/);
    expect(sqsId('Mercado Pago')).toBe(sqsId('Mercado Pago'));
  });

  it('is deterministic and keeps different keys apart', () => {
    const long = (suffix: string): string => `${'a'.repeat(130)}${suffix}`;

    expect(sqsId(long('1'))).toBe(sqsId(long('1')));
    expect(sqsId(long('1'))).not.toBe(sqsId(long('2')));
  });

  it('accepts exactly 128 characters and hashes 129', () => {
    expect(sqsId('a'.repeat(128))).toBe('a'.repeat(128));
    expect(sqsId('a'.repeat(129))).toMatch(/^sha256-/);
  });
});

describe('chunk', () => {
  it('splits into batches of at most the size, keeping order', () => {
    const items = Array.from({ length: 25 }, (_, i) => i);
    const batches = chunk(items, 10);

    expect(batches.map((b) => b.length)).toEqual([10, 10, 5]);
    expect(batches.flat()).toEqual(items);
  });

  it('returns nothing for nothing and one batch for an exact fit', () => {
    expect(chunk([], 10)).toEqual([]);
    expect(chunk([1, 2], 2)).toEqual([[1, 2]]);
  });

  it('rejects a non-positive size', () => {
    expect(() => chunk([1], 0)).toThrow();
  });
});

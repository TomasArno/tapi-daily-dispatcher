import { describe, expect, it } from 'vitest';
import { toBusinessDate, toProviderId, toRecordId } from '../../shared/kernel/index.js';
import { queuedMessageOf } from './execution-message.js';

describe('queuedMessageOf', () => {
  it('groups by provider and deduplicates by record, date, attempt and provider', () => {
    const message = {
      recordId: toRecordId('rec-1'),
      provider: toProviderId('acme'),
      businessDate: toBusinessDate('2026-11-30'),
      attempt: 2,
    };

    expect(queuedMessageOf(message)).toEqual({
      message,
      groupKey: 'acme',
      dedupKey: 'rec-1:2026-11-30:2:acme',
    });
  });

  it('gives a re-send of the same attempt its own dedup key per schedule', () => {
    const message = {
      recordId: toRecordId('rec-1'),
      provider: toProviderId('acme'),
      businessDate: toBusinessDate('2026-11-30'),
      attempt: 1,
    };

    expect(queuedMessageOf(message, 1_000).dedupKey).toBe('rec-1:2026-11-30:1:acme:1000');
    expect(queuedMessageOf(message, 1_000).dedupKey).toBe(queuedMessageOf(message, 1_000).dedupKey);
    expect(queuedMessageOf(message, 2_000).dedupKey).not.toBe(queuedMessageOf(message).dedupKey);
  });

  it('never gives two different messages the same dedup key when ids contain ":"', () => {
    const date = toBusinessDate('2026-11-30');
    const keyOf = (recordId: string, provider: string, scheduledFor?: number): string =>
      queuedMessageOf(
        {
          recordId: toRecordId(recordId),
          provider: toProviderId(provider),
          businessDate: date,
          attempt: 1,
        },
        scheduledFor,
      ).dedupKey;

    expect(keyOf('x', 'p:5')).not.toBe(keyOf('x', 'p', 5));
    expect(keyOf('a:2026-11-30:1:b', 'p')).not.toBe(keyOf('a', 'b:2026-11-30:1:p'));
  });

  it('percent-encodes the ids inside the dedup key and leaves plain ids unchanged', () => {
    const message = {
      recordId: toRecordId('Mercado Pago 1'),
      provider: toProviderId('Mercado Pago'),
      businessDate: toBusinessDate('2026-11-30'),
      attempt: 1,
    };

    expect(queuedMessageOf(message)).toMatchObject({
      groupKey: 'Mercado Pago',
      dedupKey: 'Mercado%20Pago%201:2026-11-30:1:Mercado%20Pago',
    });
  });
});

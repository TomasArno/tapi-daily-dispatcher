import { describe, expect, it } from 'vitest';
import { toBusinessDate, toProviderId, toRecordId } from '../../shared/kernel/index.js';
import { decodeMessage, encodeMessage } from './message-codec.js';

const message = {
  recordId: toRecordId('rec-1'),
  provider: toProviderId('acme'),
  businessDate: toBusinessDate('2026-11-30'),
  attempt: 2,
};

describe('message codec', () => {
  it('round-trips a message', () => {
    expect(decodeMessage(encodeMessage(message))).toEqual({ ok: true, value: message });
  });

  it.each([
    ['not JSON', 'nope{'],
    ['an array', '[]'],
    ['a missing field', '{"recordId":"a","provider":"p","businessDate":"2026-11-30"}'],
    ['attempt zero', '{"recordId":"a","provider":"p","businessDate":"2026-11-30","attempt":0}'],
    [
      'a fractional attempt',
      '{"recordId":"a","provider":"p","businessDate":"2026-11-30","attempt":1.5}',
    ],
    ['an invalid date', '{"recordId":"a","provider":"p","businessDate":"2026-13-45","attempt":1}'],
    ['an empty id', '{"recordId":"","provider":"p","businessDate":"2026-11-30","attempt":1}'],
    ['an empty body', ''],
  ])('rejects %s without throwing', (_label, body) => {
    expect(decodeMessage(body).ok).toBe(false);
  });

  it('never echoes the body in the error', () => {
    const result = decodeMessage('{"secret":"do-not-leak"}');

    expect(JSON.stringify(result)).not.toContain('do-not-leak');
  });
});

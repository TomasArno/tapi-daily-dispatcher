import { describe, expect, it } from 'vitest';
import { MAX_BODY_BYTES } from './constants/query-record.constants.js';
import { queryRecordOf, recordRefOf } from './query-record.js';

const row = { id: 'rec-1', provider: 'acme', endpoint: '/v1/q/1' };

describe('queryRecordOf', () => {
  it('accepts a body of exactly the cap', () => {
    const body = 'x'.repeat(MAX_BODY_BYTES);

    expect(queryRecordOf({ ...row, body })).toMatchObject({ ok: true, value: { body } });
  });

  it('refuses a body one byte over the cap', () => {
    expect(queryRecordOf({ ...row, body: 'x'.repeat(MAX_BODY_BYTES + 1) })).toEqual({
      ok: false,
      error: 'body: too large',
    });
  });

  it('measures the cap in bytes', () => {
    // Fewer characters than the cap, more bytes: "ñ" takes two in UTF-8.
    const body = 'ñ'.repeat(MAX_BODY_BYTES / 2 + 1);

    expect(queryRecordOf({ ...row, body })).toEqual({ ok: false, error: 'body: too large' });
  });

  it('never quotes the body in the reason', () => {
    const result = queryRecordOf({ ...row, body: `{"secret":"s3"}${' '.repeat(MAX_BODY_BYTES)}` });

    expect(result).toEqual({ ok: false, error: 'body: too large' });
  });
});

describe('recordRefOf', () => {
  it('refuses a listed row whose body is over the cap', () => {
    expect(recordRefOf({ ...row, hasBody: true, bodyBytes: MAX_BODY_BYTES + 1 })).toEqual({
      ok: false,
      error: 'body: too large',
    });
  });

  it('accepts a listed row when the adapter does not report a size', () => {
    expect(recordRefOf({ ...row, hasBody: true })).toMatchObject({ ok: true });
  });
});

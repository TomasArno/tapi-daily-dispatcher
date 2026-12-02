import { describe, expect, it } from 'vitest';
import { Execution } from '../../dispatch/index.js';
import { toBusinessDate, toProviderId, toRecordId } from '../../shared/kernel/index.js';
import { rowToSnapshot, snapshotToParams } from './execution-row.js';
import { quoteIdent } from './sql.js';
import { slotExpression, slotIndexDdl } from './slot-expression.js';

const execution = Execution.startFirstAttempt({
  recordId: toRecordId('rec-1'),
  businessDate: toBusinessDate('2026-11-30'),
  provider: toProviderId('acme'),
  now: 1_764_460_800_000,
  maxAttempts: 5,
});

describe('execution row mapping', () => {
  it('writes the last attempt start so stuck executions can be found by index', () => {
    const params = snapshotToParams(execution.toSnapshot());

    expect(params[8]).toBe(1_764_460_800_000);
  });

  it('reads back what it wrote, with BIGINT columns arriving as strings', () => {
    const snapshot = { ...execution.toSnapshot(), version: 3 };
    const params = snapshotToParams(snapshot);
    const row = {
      business_date: params[0],
      record_id: params[1],
      provider: params[2],
      status: params[3],
      attempts_started: params[4],
      attempts: JSON.parse(params[5]) as unknown,
      next_attempt_at: params[6] === null ? null : String(params[6]),
      retry_enqueued_at: params[7],
      result: params[9],
      created_at: String(params[10]),
      updated_at: String(params[11]),
      version: 3,
    };

    expect(rowToSnapshot(row)).toEqual(snapshot);
  });

  it('rejects a row whose status is not a known one', () => {
    expect(() => rowToSnapshot({ status: 'weird' })).toThrow();
  });
});

describe('slot expression', () => {
  it('is the exact expression the index is built on', () => {
    expect(slotIndexDdl('public')).toContain(slotExpression());
    expect(slotExpression()).toBe('((hashtext(id::text) & 2147483647) % 1440)');
  });
});

describe('quoteIdent', () => {
  it('quotes plain identifiers and refuses anything else', () => {
    expect(quoteIdent('dispatcher')).toBe('"dispatcher"');
    expect(() => quoteIdent('x"; DROP TABLE y; --')).toThrow();
    expect(() => quoteIdent('Upper')).toThrow();
    expect(() => quoteIdent('')).toThrow();
  });
});

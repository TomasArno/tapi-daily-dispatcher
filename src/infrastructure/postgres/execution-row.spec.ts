import { describe, expect, it } from 'vitest';
import { Execution } from '../../dispatch/index.js';
import type { ExecutionResult } from '../../dispatch/index.js';
import { toBusinessDate, toProviderId, toRecordId } from '../../shared/kernel/index.js';
import {
  resultOfStored,
  rowToSnapshot,
  snapshotToParams,
  storedResultOf,
} from './execution-row.js';
import { resultSchema } from './schemas/execution-row.schemas.js';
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

describe('result mapping', () => {
  const answered = (text: string): ExecutionResult => ({
    httpStatus: 200,
    body: { kind: 'inline', text },
  });

  it('writes no NUL character into the JSONB text', () => {
    const json = JSON.stringify(storedResultOf(answered('a\u0000b\u0000\u0000c')));

    expect(json).not.toContain('\u0000');
    expect(json).not.toContain('\\u0000');
  });

  it('reads back a body with NUL characters exactly', () => {
    for (const text of ['\u0000', 'a\u0000', '\u0000b', 'a\u0000\u0000b', '{"x":"\u0000"}']) {
      const stored: unknown = JSON.parse(JSON.stringify(storedResultOf(answered(text))));

      expect(resultOfStored(resultSchema.parse(stored))).toEqual(answered(text));
    }
  });

  it('keeps a body without NUL characters as it was', () => {
    expect(storedResultOf(answered('{"ok":true}'))).toEqual(answered('{"ok":true}'));
    expect(
      storedResultOf({ httpStatus: 200, body: { kind: 'stored', ref: 'r', sizeBytes: 9 } }),
    ).toEqual({ httpStatus: 200, body: { kind: 'stored', ref: 'r', sizeBytes: 9 } });
  });

  it('round-trips a result with a NUL character through the row', () => {
    const done = Execution.startFirstAttempt({
      recordId: toRecordId('rec-2'),
      businessDate: toBusinessDate('2026-11-30'),
      provider: toProviderId('acme'),
      now: 1_764_460_800_000,
      maxAttempts: 5,
    });

    done.completeAttempt(
      {
        attempt: 1,
        finishedAt: 1_764_460_801_000,
        outcome: 'http',
        verdict: 'success',
        httpStatus: 200,
        durationMs: 1_000,
        result: answered('before\u0000after'),
      },
      { maxAttempts: 5, deadline: 1_764_547_200_000, nextAttemptAt: 0 },
    );
    const snapshot = { ...done.toSnapshot(), version: 1 };
    const params = snapshotToParams(snapshot);
    const row = {
      business_date: params[0],
      record_id: params[1],
      provider: params[2],
      status: params[3],
      attempts_started: params[4],
      attempts: JSON.parse(params[5]) as unknown,
      next_attempt_at: params[6],
      retry_enqueued_at: params[7],
      result: params[9] === null ? null : (JSON.parse(params[9]) as unknown),
      created_at: params[10],
      updated_at: params[11],
      version: 1,
    };

    expect(params[9]).not.toContain('\\u0000');
    expect(rowToSnapshot(row)).toEqual(snapshot);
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

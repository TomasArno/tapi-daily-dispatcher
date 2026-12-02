import { describe, expect, it } from 'vitest';
import type {
  AttemptRecord,
  ExecutionSnapshot,
  ExecutionStatus,
} from '../../src/dispatch/index.js';
import type { DayReport } from '../../src/reconciliation/index.js';
import type { ExecutionId, ProviderId, RecordId } from '../../src/shared/kernel/index.js';
import {
  businessCalendar,
  executionIdOf,
  toBusinessDate,
  toProviderId,
  toRecordId,
} from '../../src/shared/kernel/index.js';
import type { FinalState } from './types/checkers.types.js';
import { checkI1, checkI2, checkI3, checkI4, checkI5, compareFinalStates } from './checkers.js';
import type { ApiCall, ReconcileObservation, SaveEvent } from './types/observe.types.js';

const DATE = toBusinessDate('2026-01-05');
const calendar = businessCalendar(0);
const DEADLINE = calendar.deadlineOf(DATE);
const P = toProviderId('prov-00');
const Q = toProviderId('prov-01');
const idOf = (record: string): ExecutionId => executionIdOf(toRecordId(record), DATE);
const LEASE_TTL_MS = 45_000;

let seq = 0;

function call(
  record: string,
  attempt: number,
  start: number,
  serverEnd: number,
  extra: { provider?: ProviderId; clientEnd?: number | null } = {},
): ApiCall {
  return {
    seq: seq++,
    provider: extra.provider ?? P,
    executionId: idOf(record),
    businessDate: DATE,
    attempt,
    worker: 'w0',
    start,
    serverEnd,
    clientEnd: extra.clientEnd === undefined ? serverEnd : extra.clientEnd,
    outcome: '200',
  };
}

function attempt(number: number, startedAt: number, finishedAt: number | null): AttemptRecord {
  return {
    number,
    startedAt,
    finishedAt,
    outcome: finishedAt === null ? null : 'http',
    verdict: finishedAt === null ? null : 'success',
    httpStatus: finishedAt === null ? null : 200,
    durationMs: null,
  };
}

function snapshot(
  record: string,
  status: ExecutionStatus,
  version: number,
  attempts: AttemptRecord[] = [],
): ExecutionSnapshot {
  return {
    recordId: toRecordId(record),
    businessDate: DATE,
    provider: P,
    status,
    attemptsStarted: attempts.length,
    attempts,
    nextAttemptAt: null,
    retryEnqueuedAt: null,
    result: null,
    createdAt: 0,
    updatedAt: 0,
    version,
  };
}

/** Saves in order, the way ObservedExecutionStore records them. */
function saves(
  ...steps: [record: string, readVersion: number, next: ExecutionSnapshot][]
): SaveEvent[] {
  const latest = new Map<ExecutionId, ExecutionSnapshot>();

  return steps.map(([record, readVersion, next], index) => {
    const id = idOf(record);
    const previous = latest.get(id) ?? null;

    latest.set(id, next);

    return { at: index * 1_000, id, previous, readVersion, next };
  });
}

describe('I1 checker', () => {
  it('passes back-to-back calls that only touch', () => {
    const result = checkI1([call('a', 1, 0, 1_000), call('b', 1, 1_000, 2_000)]);

    expect(result).toMatchObject({ status: 'pass', checked: 2 });
  });

  it('fails when a call arrives while another of the same provider is in flight', () => {
    const result = checkI1([call('a', 1, 0, 1_000), call('b', 1, 999, 2_000)]);

    expect(result).toMatchObject({ status: 'fail', violations: 1 });
    expect(result.samples[0]).toContain('overlap 1 ms');
  });

  it('counts the API still working after the client gave up (timeout, crash)', () => {
    const timedOut = call('a', 1, 0, 30_000, { clientEnd: 10_000 });

    expect(checkI1([timedOut, call('b', 1, 20_000, 21_000)]).status).toBe('fail');
  });

  it('ignores overlap across different providers', () => {
    const result = checkI1([call('a', 1, 0, 1_000), call('b', 1, 500, 2_000, { provider: Q })]);

    expect(result.status).toBe('pass');
  });

  it('compares against the longest call in flight, not just the previous one', () => {
    const result = checkI1([
      call('a', 1, 0, 10_000),
      call('b', 1, 1, 2),
      call('c', 1, 5_000, 6_000),
    ]);

    expect(result.violations).toBe(2);
  });
});

describe('I2 checker', () => {
  it('passes a normal life cycle', () => {
    const log = saves(
      ['a', 0, snapshot('a', 'in_progress', 1, [attempt(1, 0, null)])],
      ['a', 1, snapshot('a', 'succeeded', 2, [attempt(1, 0, 900)])],
    );

    expect(checkI2(log)).toMatchObject({ status: 'pass', checked: 1 });
  });

  it('fails when a terminal execution is saved again', () => {
    const log = saves(
      ['a', 0, snapshot('a', 'failed', 1)],
      ['a', 1, snapshot('a', 'succeeded', 2)],
    );
    const result = checkI2(log);

    expect(result.status).toBe('fail');
    expect(result.samples.join('\n')).toContain('terminal failed overwritten as succeeded');
  });

  it('fails on a second terminal result after a reopen', () => {
    const log = saves(
      ['a', 0, snapshot('a', 'failed', 1)],
      ['a', 1, snapshot('a', 'in_progress', 2)],
      ['a', 2, snapshot('a', 'succeeded', 3)],
    );
    const result = checkI2(log);

    expect(result.samples.join('\n')).toContain('terminal failed overwritten as in_progress');
    expect(result.samples.join('\n')).toContain('terminal result #2');
  });

  it('fails when a second execution is created for the same (record, date)', () => {
    const log = saves(
      ['a', 0, snapshot('a', 'in_progress', 1)],
      ['a', 0, snapshot('a', 'in_progress', 1)],
    );

    expect(checkI2(log).samples[0]).toContain('a second execution was created');
  });

  it('fails on a lost update (a write over a version it did not read)', () => {
    const log = saves(
      ['a', 0, snapshot('a', 'in_progress', 1)],
      ['a', 1, snapshot('a', 'retry_scheduled', 2)],
      ['a', 1, snapshot('a', 'retry_scheduled', 3)],
    );

    expect(checkI2(log).samples[0]).toContain('lost update');
  });
});

describe('I3 checker', () => {
  it('passes consecutive attempts, each after the previous ended', () => {
    const result = checkI3([call('a', 1, 0, 1_000), call('a', 2, 5_000, 6_000)], [], 5);

    expect(result.status).toBe('pass');
  });

  it('fails when attempt N starts before attempt N-1 ended', () => {
    const result = checkI3([call('a', 1, 0, 9_000), call('a', 2, 5_000, 6_000)], [], 5);

    expect(result.samples[0]).toContain('started while attempt 1 was in flight');
  });

  it('fails when an attempt number is called twice or out of order', () => {
    const result = checkI3([call('a', 2, 0, 1_000), call('a', 1, 2_000, 3_000)], [], 5);

    expect(result.samples[0]).toContain('called after attempt 2');
  });

  it('fails above maxAttempts, from the calls and from the saved state', () => {
    const attempts = [1, 2, 3].map((n) => attempt(n, n * 10, n * 10 + 5));
    const result = checkI3(
      [call('a', 3, 0, 1)],
      saves(['a', 0, snapshot('a', 'exhausted', 1, attempts)]),
      2,
    );

    expect(result.violations).toBe(3);
  });

  it('fails on non-consecutive attempt numbers in a saved state', () => {
    const result = checkI3(
      [],
      saves(['a', 0, snapshot('a', 'in_progress', 1, [attempt(2, 0, null)])]),
      5,
    );

    expect(result.samples.join('\n')).toContain('not consecutive');
  });
});

describe('I4 checker', () => {
  it('passes a call just before the deadline and fails one exactly at it', () => {
    expect(checkI4([call('a', 1, DEADLINE - 1, DEADLINE + 500)], calendar).status).toBe('pass');
    expect(checkI4([call('a', 1, DEADLINE, DEADLINE + 500)], calendar).status).toBe('fail');
  });
});

function reconcile(
  catalog: string[],
  statuses: [string, ExecutionStatus][],
  missing: string[],
  unprocessed: string[] = [],
): ReconcileObservation {
  const report = {
    date: DATE,
    missing: { count: missing.length, sampleIds: missing.map(toRecordId) },
    unprocessed: { count: unprocessed.length, sampleIds: unprocessed.map(toRecordId) },
  } as unknown as DayReport;

  return {
    date: DATE,
    at: DEADLINE + 600_000,
    report,
    catalog: catalog.map(toRecordId),
    statuses: new Map(
      statuses.map(([id, status]): [RecordId, ExecutionStatus] => [toRecordId(id), status]),
    ),
  };
}

describe('I5 checker', () => {
  it('passes when every record is terminal or reported missing', () => {
    const observation = reconcile(['a', 'b'], [['a', 'succeeded']], ['b']);

    expect(checkI5([DATE], [observation], [], new Map(), LEASE_TTL_MS).status).toBe('pass');
  });

  it('passes when a record without execution is reported unprocessed', () => {
    const observation = reconcile(['a', 'b', 'c'], [['a', 'succeeded']], ['b'], ['c']);

    expect(checkI5([DATE], [observation], [], new Map(), LEASE_TTL_MS).status).toBe('pass');
  });

  it('fails for a record without execution that the report does not mention', () => {
    const observation = reconcile(['a', 'b'], [['a', 'succeeded']], []);
    const result = checkI5([DATE], [observation], [], new Map(), LEASE_TTL_MS);

    expect(result.samples.join('\n')).toContain('b has no execution and is not reported');
    expect(result.samples.join('\n')).toContain(
      'report says 0 without execution, the observer counts 1',
    );
  });

  it('fails for an execution left open after reconciliation', () => {
    const observation = reconcile(['a'], [['a', 'retry_scheduled']], []);

    expect(checkI5([DATE], [observation], [], new Map(), LEASE_TTL_MS).samples[0]).toContain(
      'left retry_scheduled',
    );
  });

  it('accepts an attempt left open because it started less than a lease ago', () => {
    const startedAt = DEADLINE - 10_000;
    const save: SaveEvent = {
      at: startedAt,
      id: idOf('a'),
      previous: null,
      readVersion: 0,
      next: snapshot('a', 'in_progress', 1, [attempt(1, startedAt, null)]),
    };
    const early = { ...reconcile(['a'], [['a', 'in_progress']], []), at: DEADLINE + 1 };
    const late = { ...early, at: startedAt + LEASE_TTL_MS };

    expect(checkI5([DATE], [early], [save], new Map(), LEASE_TTL_MS).status).toBe('pass');
    expect(checkI5([DATE], [late], [save], new Map(), LEASE_TTL_MS).samples[0]).toContain(
      'left in_progress',
    );
  });

  it('fails when a date was never reconciled', () => {
    expect(checkI5([DATE], [], [], new Map(), LEASE_TTL_MS).samples[0]).toContain(
      'never completed',
    );
  });
});

describe('I6 comparison', () => {
  const state = (overrides: Partial<FinalState> = {}): FinalState => ({
    status: 'succeeded',
    attemptsStarted: 1,
    httpStatus: 200,
    calls: 1,
    lastActivity: DEADLINE - 10 * 3_600_000,
    deadline: DEADLINE,
    ...overrides,
  });

  it('passes identical final states', () => {
    const states = new Map([[idOf('a'), state()]]);

    expect(compareFinalStates(states, new Map(states), 3_600_000).status).toBe('pass');
  });

  it('fails when a duplicate caused an extra call or a different status', () => {
    const baseline = new Map([
      [idOf('a'), state()],
      [idOf('b'), state()],
    ]);
    const duplicated = new Map([
      [idOf('a'), state({ calls: 2 })],
      [idOf('b'), state({ status: 'failed', httpStatus: 400 })],
    ]);

    expect(compareFinalStates(baseline, duplicated, 3_600_000).violations).toBe(2);
  });

  it('tolerates differences near the deadline, where timing legitimately decides', () => {
    const baseline = new Map([[idOf('a'), state({ lastActivity: DEADLINE - 60_000 })]]);
    const duplicated = new Map([[idOf('a'), state({ status: 'expired', httpStatus: null })]]);
    const result = compareFinalStates(baseline, duplicated, 3_600_000);

    expect(result.status).toBe('pass');
    expect(result.note).toContain('1 near-deadline difference');
  });

  it('fails when an execution exists in only one of the runs', () => {
    const result = compareFinalStates(new Map(), new Map([[idOf('a'), state()]]), 3_600_000);

    expect(result.status).toBe('fail');
  });
});

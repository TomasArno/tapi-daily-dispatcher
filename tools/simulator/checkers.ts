import type { ExecutionSnapshot, ExecutionStatus } from '../../src/dispatch/index.js';
import { EXECUTION_STATUS, isTerminalStatus } from '../../src/dispatch/index.js';
import type { BusinessCalendar, BusinessDate, ExecutionId } from '../../src/shared/kernel/index.js';
import { executionIdOf } from '../../src/shared/kernel/index.js';
import { CHECK_STATUS, MAX_SAMPLES, TITLES } from './constants/checkers.constants.js';
import type { FinalState, InvariantResult } from './types/checkers.types.js';
import type { ApiCall, ReconcileObservation, SaveEvent } from './types/observe.types.js';
import type { InvariantId } from './types/scenario.types.js';

/** Counts violations and keeps the first few as samples, then builds the invariant's result. */
class Collector {
  private count = 0;
  private readonly kept: string[] = [];

  /** Counts a violation; keeps its text only while under the sample quota. */
  add(text: string): void {
    this.count += 1;
    if (this.kept.length < MAX_SAMPLES) this.kept.push(text);
  }

  /** The result for `id`: pass when nothing was added, fail otherwise. */
  result(id: InvariantId, checked: number, note?: string): InvariantResult {
    return {
      id,
      title: TITLES[id],
      status: this.count === 0 ? CHECK_STATUS.PASS : CHECK_STATUS.FAIL,
      checked,
      violations: this.count,
      samples: this.kept,
      ...(note === undefined ? {} : { note }),
    };
  }
}

/** A result for an invariant that could not be checked in this run, with the reason. */
export function notApplicable(id: InvariantId, note: string): InvariantResult {
  return {
    id,
    title: TITLES[id],
    status: CHECK_STATUS.NOT_APPLICABLE,
    checked: 0,
    violations: 0,
    samples: [],
    note,
  };
}

/** Epoch milliseconds as ISO text cut at the milliseconds, without the trailing Z. */
const iso = (ms: number): string => new Date(ms).toISOString().slice(0, 23);
/** Identifies a call in a violation message: execution, attempt, worker and start time. */
const describeCall = (call: ApiCall): string =>
  `${call.executionId}#${call.attempt} (${call.worker}, ${iso(call.start)})`;

/**
 * I1 on the API side. A call arriving while the API is still working on another call of the same
 * provider. "Working" runs until the lambdas stop (`serverEnd`), which after a client timeout or
 * a client crash is later than when the client stopped waiting.
 */
export function checkI1(calls: readonly ApiCall[]): InvariantResult {
  const violations = new Collector();
  const busy = new Map<string, ApiCall>();
  const ordered = [...calls].sort((a, b) => a.start - b.start || a.seq - b.seq);

  for (const call of ordered) {
    const current = busy.get(call.provider);

    if (current !== undefined && call.start < current.serverEnd) {
      violations.add(
        `${call.provider}: ${describeCall(call)} started while ${describeCall(current)} ` +
          `was in flight until ${iso(current.serverEnd)} (overlap ${current.serverEnd - call.start} ms)`,
      );
    }

    if (current === undefined || call.serverEnd > current.serverEnd) busy.set(call.provider, call);
  }

  return violations.result('I1', calls.length);
}

/** I2 over every successful save, against the observer's own record of the previous state. */
export function checkI2(saves: readonly SaveEvent[]): InvariantResult {
  const violations = new Collector();
  const terminalResults = new Map<ExecutionId, number>();

  for (const save of saves) {
    const { previous, next } = save;
    const at = iso(save.at);

    if (executionIdOf(next.recordId, next.businessDate) !== save.id) {
      violations.add(
        `${save.id}: saved under a different identity (${next.recordId}, ${next.businessDate})`,
      );
    }

    if (previous !== null && save.readVersion === 0) {
      violations.add(`${save.id}: a second execution was created at ${at} (one already existed)`);
    }

    if (previous !== null && save.readVersion !== 0 && save.readVersion !== previous.version) {
      violations.add(
        `${save.id}: saved at ${at} over version ${previous.version} after reading version ${save.readVersion} (lost update)`,
      );
    }

    if (previous !== null && isTerminalStatus(previous.status)) {
      violations.add(
        `${save.id}: terminal ${previous.status} overwritten as ${next.status} at ${at}`,
      );
    }

    if (
      isTerminalStatus(next.status) &&
      (previous === null || !isTerminalStatus(previous.status))
    ) {
      const results = (terminalResults.get(save.id) ?? 0) + 1;

      terminalResults.set(save.id, results);
      if (results > 1)
        violations.add(`${save.id}: terminal result #${results} (${next.status}) at ${at}`);
    }
  }

  return violations.result('I2', new Set(saves.map((save) => save.id)).size);
}

/** The first thing wrong with an execution's attempt list, or null when it is well formed. */
function attemptShapeProblems(snapshot: ExecutionSnapshot, maxAttempts: number): string | null {
  if (snapshot.attemptsStarted !== snapshot.attempts.length)
    return `attemptsStarted ${snapshot.attemptsStarted} but ${snapshot.attempts.length} attempts recorded`;
  if (snapshot.attemptsStarted > maxAttempts)
    return `${snapshot.attemptsStarted} attempts > maxAttempts ${maxAttempts}`;

  for (const [index, attempt] of snapshot.attempts.entries()) {
    if (attempt.number !== index + 1)
      return `attempt numbers not consecutive (${attempt.number} at position ${index + 1})`;
    if (attempt.finishedAt === null && index !== snapshot.attempts.length - 1)
      return `attempt ${attempt.number} still open while a later one exists`;
  }

  return null;
}

/** I3 from both sides, covering the calls the API received and every saved state. */
export function checkI3(
  calls: readonly ApiCall[],
  saves: readonly SaveEvent[],
  maxAttempts: number,
): InvariantResult {
  const violations = new Collector();
  const lastCall = new Map<ExecutionId, ApiCall>();
  const ordered = [...calls].sort((a, b) => a.start - b.start || a.seq - b.seq);

  for (const call of ordered) {
    if (call.attempt > maxAttempts)
      violations.add(`${describeCall(call)}: attempt > maxAttempts ${maxAttempts}`);

    const previous = lastCall.get(call.executionId);

    if (previous !== undefined) {
      if (call.attempt <= previous.attempt) {
        violations.add(
          `${describeCall(call)} called after attempt ${previous.attempt} was already called`,
        );
      }

      const previousEnd = previous.clientEnd ?? previous.serverEnd;

      if (call.start < previousEnd) {
        violations.add(
          `${describeCall(call)} started while attempt ${previous.attempt} was in flight until ${iso(previousEnd)}`,
        );
      }
    }

    lastCall.set(call.executionId, call);
  }

  for (const save of saves) {
    const problem = attemptShapeProblems(save.next, maxAttempts);

    if (problem !== null) violations.add(`${save.id} saved at ${iso(save.at)}: ${problem}`);

    const before = save.previous?.attemptsStarted ?? 0;

    if (save.next.attemptsStarted > before + 1) {
      violations.add(
        `${save.id}: jumped from ${before} to ${save.next.attemptsStarted} attempts at ${iso(save.at)}`,
      );
    }
  }

  const executions = new Set([...calls.map((c) => c.executionId), ...saves.map((s) => s.id)]);

  return violations.result('I3', executions.size);
}

/** I4 says the API never sees a call for a date at or after that date's real deadline. */
export function checkI4(calls: readonly ApiCall[], calendar: BusinessCalendar): InvariantResult {
  const violations = new Collector();

  for (const call of calls) {
    const deadline = calendar.deadlineOf(call.businessDate);

    if (call.start >= deadline) {
      violations.add(
        `${describeCall(call)} started ${call.start - deadline} ms after the deadline of ${call.businessDate}`,
      );
    }
  }

  return violations.result('I4', calls.length);
}

/**
 * True when the execution's latest save up to `at` is an attempt that started less than a lease
 * TTL earlier. ReconcileDay leaves such an attempt open on purpose, because its call may still
 * answer; the end-of-run check still requires it to finish.
 */
function hasLiveAttempt(
  saves: readonly SaveEvent[],
  id: ExecutionId,
  at: number,
  leaseTtlMs: number,
): boolean {
  const latest = saves.filter((save) => save.id === id && save.at <= at).at(-1)?.next;
  const startedAt = latest?.attempts.at(-1)?.startedAt;

  return (
    latest?.status === EXECUTION_STATUS.IN_PROGRESS &&
    startedAt !== undefined &&
    at - startedAt < leaseTtlMs
  );
}

/**
 * I5 holds right after ReconcileDay. Every record of the catalog has a terminal execution or is in
 * one of the report's lists of records without one (missing or unprocessed), every execution of
 * the date is terminal unless its attempt is younger than a lease, and the report's counts add up
 * to what the observer saw. Afterwards nothing of that date may be created or left open.
 */
export function checkI5(
  dates: readonly BusinessDate[],
  reconciles: readonly ReconcileObservation[],
  saves: readonly SaveEvent[],
  finalStates: ReadonlyMap<ExecutionId, ExecutionSnapshot>,
  leaseTtlMs: number,
): InvariantResult {
  const violations = new Collector();
  let checked = 0;
  const reconciledAt = new Map<BusinessDate, number>();

  for (const date of dates) {
    const observation = reconciles.find((r) => r.date === date);

    if (observation === undefined) {
      violations.add(`${date}: ReconcileDay never completed`);
      continue;
    }

    reconciledAt.set(date, observation.at);
    const { report, statuses } = observation;
    const reported = new Set<string>([
      ...report.missing.sampleIds,
      ...report.unprocessed.sampleIds,
    ]);
    const reportedCount = report.missing.count + report.unprocessed.count;
    let withoutExecution = 0;

    for (const id of observation.catalog) {
      checked += 1;
      const status: ExecutionStatus | undefined = statuses.get(id);

      if (status === undefined) {
        withoutExecution += 1;
        if (!reported.has(id))
          violations.add(`${date}: ${id} has no execution and is not reported missing`);
      }
    }

    for (const [id, status] of statuses) {
      const liveAttempt = hasLiveAttempt(
        saves,
        executionIdOf(id, date),
        observation.at,
        leaseTtlMs,
      );

      if (!isTerminalStatus(status) && !liveAttempt)
        violations.add(`${date}: ${id} left ${status} after reconciliation`);
    }

    if (reportedCount !== withoutExecution) {
      violations.add(
        `${date}: report says ${reportedCount} without execution, the observer counts ${withoutExecution}`,
      );
    }
  }

  for (const save of saves) {
    const at = reconciledAt.get(save.next.businessDate);

    if (at !== undefined && save.at > at && save.previous === null) {
      violations.add(`${save.id}: created at ${iso(save.at)}, after its date was reconciled`);
    }
  }

  for (const [id, snapshot] of finalStates) {
    if (reconciledAt.has(snapshot.businessDate) && !isTerminalStatus(snapshot.status)) {
      violations.add(`${id}: ${snapshot.status} at the end of the run, after reconciliation`);
    }
  }

  return violations.result('I5', checked);
}

/** Reduces the observed saves and calls to the final state of every execution (input of I6). */
export function finalStates(
  saves: readonly SaveEvent[],
  calls: readonly ApiCall[],
  calendar: BusinessCalendar,
): Map<ExecutionId, FinalState> {
  const callCount = new Map<ExecutionId, { count: number; last: number }>();

  for (const call of calls) {
    const entry = callCount.get(call.executionId) ?? { count: 0, last: 0 };

    callCount.set(call.executionId, {
      count: entry.count + 1,
      last: Math.max(entry.last, call.start),
    });
  }

  const states = new Map<ExecutionId, FinalState>();

  for (const save of saves) {
    const called = callCount.get(save.id);
    const first = save.next.attempts[0];

    states.set(save.id, {
      status: save.next.status,
      attemptsStarted: save.next.attemptsStarted,
      httpStatus: save.next.result?.httpStatus ?? null,
      calls: called?.count ?? 0,
      lastActivity: Math.max(save.at, called?.last ?? 0, first?.startedAt ?? 0),
      deadline: calendar.deadlineOf(save.next.businessDate),
    });
  }

  return states;
}

/** Final state in a violation message. */
const describeState = (state: FinalState | undefined): string =>
  state === undefined
    ? 'no execution'
    : `${state.status}, ${state.attemptsStarted} attempts, ${state.calls} calls, http ${state.httpStatus ?? '-'}`;

/**
 * I6 holds when the run with duplicated messages and ticks ends every execution exactly like the run of the
 * same seed without them. Differences are tolerated only where timing can legitimately decide the
 * outcome. That covers an execution that expired, or was still active within `toleranceMs` of its deadline.
 */
export function compareFinalStates(
  baseline: ReadonlyMap<ExecutionId, FinalState>,
  duplicated: ReadonlyMap<ExecutionId, FinalState>,
  toleranceMs: number,
): InvariantResult {
  const violations = new Collector();
  let tolerated = 0;
  const ids = [...new Set([...baseline.keys(), ...duplicated.keys()])].sort();

  for (const id of ids) {
    const a = baseline.get(id);
    const b = duplicated.get(id);
    const same =
      a !== undefined &&
      b !== undefined &&
      a.status === b.status &&
      a.attemptsStarted === b.attemptsStarted &&
      a.httpStatus === b.httpStatus &&
      a.calls === b.calls;

    if (same) continue;

    /** True when timing can legitimately explain a difference: expired, or active near the deadline. */
    const nearDeadline = (state: FinalState | undefined): boolean =>
      state !== undefined &&
      (state.status === EXECUTION_STATUS.EXPIRED ||
        state.deadline - state.lastActivity <= toleranceMs);

    if (nearDeadline(a) || nearDeadline(b)) {
      tolerated += 1;
      continue;
    }

    violations.add(
      `${id}: without duplicates ${describeState(a)}; with duplicates ${describeState(b)}`,
    );
  }

  return violations.result(
    'I6',
    ids.length,
    `compared with the same seed without duplication; ${tolerated} near-deadline difference(s) tolerated`,
  );
}

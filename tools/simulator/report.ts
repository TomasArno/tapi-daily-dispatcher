import { EXECUTION_STATUSES, emptyStatusCounts } from '../../src/dispatch/index.js';
import { daySlotOf, slotDueAfterMs, slotOfRecord } from '../../src/planning/index.js';
import type { BusinessCalendar } from '../../src/shared/kernel/index.js';
import { bump, sortedRecord } from './utils/collections.utils.js';
import type { Observations } from './observe.js';
import type { ApiCall } from './types/observe.types.js';
import { DISPOSITION_KEY, MARKS, STATUS_COLUMN_MIN_WIDTH } from './constants/report.constants.js';
import type { DaySummary, ProviderSummary, Report } from './types/report.types.js';
import { pad, percentile, seconds } from './utils/report.utils.js';
import type { ScenarioOutcome } from './types/run.types.js';
import { HOUR, MINUTE } from './constants/time.constants.js';
import { SKEW_KIND, LOG_LEVEL } from '../../src/shared/kernel/index.js';

/** Summary of one business day from the observer's latest states and its reconciliation. */
function summariseDay(observations: Observations, date: string): DaySummary {
  const ofDate = [...observations.latest.values()].filter((s) => s.businessDate === date);
  const byStatus = ofDate.reduce((counts, snapshot) => {
    counts[snapshot.status] += 1;

    return counts;
  }, emptyStatusCounts());
  const reconcile = observations.reconciles.find((r) => r.date === date);

  return {
    date,
    catalogRecords: reconcile?.catalog.length ?? 0,
    executions: ofDate.length,
    byStatus,
    missing: reconcile?.report.missing.count ?? 0,
    unprocessed: reconcile?.report.unprocessed.count ?? 0,
    expiredByReconcile: reconcile?.report.expiredNow ?? 0,
    completionRate: Math.round((reconcile?.report.completionRate ?? 0) * 10_000) / 10_000,
  };
}

/**
 * Queue lag per provider, measured from the saves that open an attempt.
 *
 * @returns Two lists. `first` holds the lags of first attempts (from the record's slot or due time to the attempt
 * starting), and `retry` holds the worst lag of a retry (from its `nextAttemptAt` to the attempt starting).
 */
function queueLag(
  observations: Observations,
  calendar: BusinessCalendar,
): { first: Map<string, number[]>; retry: Map<string, number> } {
  const first = new Map<string, number[]>();
  const retry = new Map<string, number>();
  const openings = observations.saves.filter(
    (save) => save.next.attemptsStarted > (save.previous?.attemptsStarted ?? 0),
  );

  for (const save of openings) {
    const opened = save.next.attempts.at(-1);

    if (opened === undefined) continue;

    const provider = save.next.provider;

    if (save.next.attemptsStarted === 1) {
      const { businessDate, recordId } = save.next;
      const slotStart =
        calendar.startOf(businessDate) +
        slotDueAfterMs(daySlotOf(slotOfRecord(recordId), businessDate));
      const due = save.previous?.nextAttemptAt ?? slotStart;

      first.set(provider, [...(first.get(provider) ?? []), Math.max(0, opened.startedAt - due)]);
    } else {
      const due = save.previous?.nextAttemptAt ?? opened.startedAt;

      retry.set(provider, Math.max(retry.get(provider) ?? 0, opened.startedAt - due));
    }
  }

  return { first, retry };
}

/** Calls per minute, per outcome and per provider (count and API busy time). */
function callStatistics(calls: readonly ApiCall[]): {
  perMinute: Map<number, number>;
  outcomes: Map<string, number>;
  perProvider: Map<string, { calls: number; busyMs: number }>;
} {
  const perMinute = new Map<number, number>();
  const outcomes = new Map<string, number>();
  const perProvider = new Map<string, { calls: number; busyMs: number }>();

  for (const call of calls) {
    bump(perMinute, Math.floor(call.start / MINUTE));
    bump(outcomes, call.outcome);
    const stats = perProvider.get(call.provider) ?? { calls: 0, busyMs: 0 };

    perProvider.set(call.provider, {
      calls: stats.calls + 1,
      busyMs: stats.busyMs + call.serverEnd - call.start,
    });
  }

  return { perMinute, outcomes, perProvider };
}

/** Assembles the report of a scenario run from what the observer recorded. */
export function buildReport(outcome: ScenarioOutcome): Report {
  const { scenario, result, invariants, verdict } = outcome;
  const { observations, calendar } = result;
  const simulatedMs = result.dates.length * 24 * HOUR;

  const days = result.dates.map((date) => summariseDay(observations, date));
  const lag = queueLag(observations, calendar);
  const { perMinute, outcomes, perProvider } = callStatistics(observations.calls);

  const providers = result.providers.map((info): ProviderSummary => {
    const stats = perProvider.get(info.id) ?? { calls: 0, busyMs: 0 };
    const lags = lag.first.get(info.id) ?? [];

    return {
      provider: info.id,
      records: info.records,
      calls: stats.calls,
      callsPerHour: Math.round((stats.calls / simulatedMs) * HOUR * 10) / 10,
      utilisation: Math.round((stats.busyMs / simulatedMs) * 1000) / 1000,
      meanCallMs: stats.calls === 0 ? 0 : Math.round(stats.busyMs / stats.calls),
      maxFirstAttemptLagMs: lags.length === 0 ? 0 : Math.max(...lags),
      p95FirstAttemptLagMs: percentile(lags, 0.95),
      maxRetryLagMs: lag.retry.get(info.id) ?? 0,
    };
  });

  const histogram = new Map<string, number>();

  for (const snapshot of observations.latest.values()) {
    bump(histogram, String(snapshot.attemptsStarted));
  }

  const dispositions = [...result.metrics.counts].flatMap(([key, count]): [string, number][] => {
    const outcomeName = DISPOSITION_KEY.exec(key)?.[1];

    return outcomeName === undefined ? [] : [[outcomeName, count]];
  });
  const problems = [...result.logger.counts].filter(
    ([key]) => key.startsWith(`${LOG_LEVEL.WARN} `) || key.startsWith(`${LOG_LEVEL.ERROR} `),
  );

  return {
    scenario: {
      name: scenario.name,
      description: scenario.description,
      seed: scenario.seed,
      days: scenario.days,
      records: scenario.records,
      providers: scenario.providers,
      workers: scenario.workers,
      plannerTickMs: scenario.plannerTickMs,
      skew:
        scenario.skew.kind === SKEW_KIND.ZIPF
          ? `${SKEW_KIND.ZIPF}:${scenario.skew.exponent}`
          : SKEW_KIND.UNIFORM,
      expectedViolations: scenario.expect.violated,
    },
    verdict: {
      ok: verdict.ok,
      unexpected: verdict.unexpected,
      notDemonstrated: verdict.notDemonstrated,
      crashedTasks: verdict.crashedTasks,
    },
    days,
    providers,
    totals: {
      calls: observations.calls.length,
      peakCallsPerMinute: Math.max(0, ...perMinute.values()),
      averageCallsPerSecond:
        Math.round((observations.calls.length / (simulatedMs / 1000)) * 1000) / 1000,
      attemptsHistogram: sortedRecord(histogram),
      outcomes: sortedRecord(outcomes),
    },
    invariants,
    faultsInjected: result.faults,
    system: {
      deadLetters: result.deadLetters,
      messagesLeftInQueue: result.pendingMessages,
      staleSaves: observations.staleSaves,
      dispositions: sortedRecord(dispositions),
      warningsAndErrors: sortedRecord(problems),
      samples: result.logger.samples.map(
        (s) => `${s.level} ${s.message} ${JSON.stringify(s.fields)}`,
      ),
      crashedTasks: result.taskFailures.map(
        (f) => `${f.task} at ${new Date(f.at).toISOString()}: ${f.error}`,
      ),
      timersFired: result.timersFired,
    },
  };
}

/** The entries of a record as `key<separator>value` pairs joined by spaces. */
function pairs(record: Record<string, number>, separator = '='): string {
  return Object.entries(record)
    .map(([key, value]) => `${key}${separator}${value}`)
    .join(' ');
}

/** Width of the column of a status in the days table. */
function statusWidth(status: string): number {
  return Math.max(STATUS_COLUMN_MIN_WIDTH, status.length);
}

/** Header lines of the report, naming the scenario and what it is for. */
function scenarioSection(s: Report['scenario']): string[] {
  return [
    `scenario ${s.name} — seed ${s.seed}, ${s.days} day(s), ${s.records} records, ${s.providers} providers (${s.skew}), ${s.workers} workers, tick ${s.plannerTickMs} ms`,
    `  ${s.description}`,
  ];
}

/** The days table, with executions per status, records without one and completion rate. */
function daysSection(days: readonly DaySummary[]): string[] {
  const statusHeader = EXECUTION_STATUSES.map((status) => pad(status, statusWidth(status))).join(
    ' ',
  );

  return [
    'days',
    `  date       records  ${statusHeader}  missing  unprocessed  completion`,
    ...days.map((day) => {
      const counts = EXECUTION_STATUSES.map((status) =>
        pad(day.byStatus[status], statusWidth(status)),
      ).join(' ');

      return `  ${day.date} ${pad(day.catalogRecords, 7)}  ${counts}  ${pad(day.missing, 7)}  ${pad(day.unprocessed, 11)}  ${pad((day.completionRate * 100).toFixed(2), 9)}%`;
    }),
  ];
}

/** The providers table, with load, utilisation and queue lag. */
function providersSection(providers: readonly ProviderSummary[]): string[] {
  return [
    'providers',
    '  provider    records   calls  calls/h  util   mean call  max lag 1st  p95 lag 1st  max retry lag',
    ...providers.map(
      (p) =>
        `  ${p.provider.padEnd(10)} ${pad(p.records, 7)} ${pad(p.calls, 7)} ${pad(p.callsPerHour, 8)} ${pad(p.utilisation.toFixed(3), 5)} ${pad(seconds(p.meanCallMs), 10)} ${pad(seconds(p.maxFirstAttemptLagMs), 12)} ${pad(seconds(p.p95FirstAttemptLagMs), 12)} ${pad(seconds(p.maxRetryLagMs), 14)}`,
    ),
  ];
}

/** The totals, covering calls, outcomes and the attempts histogram. */
function totalsSection(t: Report['totals']): string[] {
  return [
    `calls ${t.calls}, ${t.averageCallsPerSecond} req/s average, peak ${t.peakCallsPerMinute}/min`,
    `outcomes ${pairs(t.outcomes)}`,
    `attempts per execution ${pairs(t.attemptsHistogram, ':')}`,
  ];
}

/** The faults the simulator injected, or `none`. */
function faultsSection(injected: Record<string, number>): string[] {
  return [
    'faults injected',
    Object.keys(injected).length === 0 ? '  none' : `  ${pairs(injected)}`,
  ];
}

/** The system's own counters, covering dead letters, dispositions, warnings and crashed tasks. */
function systemSection(sys: Report['system']): string[] {
  return [
    `system  dead letters ${sys.deadLetters}, left in queue ${sys.messagesLeftInQueue}, stale saves ${sys.staleSaves}`,
    `  dispositions ${pairs(sys.dispositions)}`,
    ...Object.entries(sys.warningsAndErrors).map(([key, count]) => `  ${key}: ${count}`),
    ...sys.crashedTasks.map((task) => `  CRASHED TASK ${task}`),
  ];
}

/** One line per invariant, with its note and violation samples underneath. */
function invariantsSection(report: Report): string[] {
  return [
    'invariants',
    ...report.invariants.flatMap((inv) => {
      const expected = report.scenario.expectedViolations.includes(inv.id)
        ? ' (expected: known limit)'
        : '';

      return [
        `  ${MARKS[inv.status]} ${inv.id} ${inv.title} — ${inv.violations} violation(s) over ${inv.checked} checked${expected}`,
        ...(inv.note === undefined ? [] : [`       ${inv.note}`]),
        ...inv.samples.map((sample) => `       - ${sample}`),
      ];
    }),
  ];
}

/** The final RESULT line, with the reasons when the run failed. */
function verdictSection(report: Report): string[] {
  const v = report.verdict;
  const expected = report.scenario.expectedViolations;

  if (v.ok) {
    return [
      expected.length > 0
        ? `RESULT ok: known limit demonstrated (${expected.join(', ')} violated as expected)`
        : 'RESULT ok: every invariant held',
    ];
  }

  const reasons = [
    ...(v.unexpected.length > 0 ? [`unexpected violation of ${v.unexpected.join(', ')}`] : []),
    ...(v.notDemonstrated.length > 0
      ? [`expected violation of ${v.notDemonstrated.join(', ')} did not happen`]
      : []),
    ...(v.crashedTasks > 0 ? [`${v.crashedTasks} simulated process(es) threw`] : []),
  ];

  return [`RESULT FAIL: ${reasons.join('; ')}`];
}

/** Renders the report as text: one block per section, separated by blank lines. */
export function formatReport(report: Report): string {
  const sections = [
    scenarioSection(report.scenario),
    daysSection(report.days),
    providersSection(report.providers),
    totalsSection(report.totals),
    faultsSection(report.faultsInjected),
    systemSection(report.system),
    invariantsSection(report),
    verdictSection(report),
  ];

  return sections.map((lines) => lines.join('\n')).join('\n\n');
}

import { EXECUTION_STATUSES } from '../../dispatch/index.js';
import type { DayReport } from '../../reconciliation/index.js';

/** Pads a cell to the column width: numbers (right-aligned) and labels (left-aligned). */
function pad(cell: string, width: number, right: boolean): string {
  return right ? cell.padStart(width) : cell.padEnd(width);
}

/** Plain-text table: header, a dashed rule and rows, columns separated by two spaces. */
function table(header: readonly string[], rows: readonly (readonly string[])[]): string {
  const widths = header.map((h, column) =>
    Math.max(h.length, ...rows.map((row) => row[column]?.length ?? 0)),
  );
  /** One table row, the first column left-aligned and the rest right-aligned. */
  const line = (cells: readonly string[]): string =>
    cells.map((cell, column) => pad(cell, widths[column] ?? 0, column > 0)).join('  ');

  return [line(header), widths.map((w) => '-'.repeat(w)).join('  '), ...rows.map(line)].join('\n');
}

/** The DayReport as plain-text tables: a summary and one row per provider. */
export function formatDayReport(report: DayReport): string {
  const percent =
    report.completionRate === null ? 'n/a' : `${(report.completionRate * 100).toFixed(2)}%`;
  const summary = [
    `Reconciliation of ${report.date}${report.dayClosed ? '' : ' (day still open: nothing expired)'}`,
    `  records ${report.totalRecords}   executions ${report.totalExecutions}   missing ${report.missing.count}   unprocessed ${report.unprocessed.count}   completion ${percent}`,
    `  expired by this run ${report.expiredNow}`,
    ...(report.invalidRecords > 0
      ? [`  invalid rows ${report.invalidRecords} (never planned)`]
      : []),
    ...(report.missing.count > 0
      ? [`  missing sample (never planned): ${report.missing.sampleIds.join(', ')}`]
      : []),
    ...(report.unprocessed.count > 0
      ? [`  unprocessed sample (planned, no execution): ${report.unprocessed.sampleIds.join(', ')}`]
      : []),
  ];
  const providers = report.byProvider.map((p) => [
    p.provider,
    String(p.records),
    ...EXECUTION_STATUSES.map((status) => String(p.byStatus[status])),
    String(p.missing),
    String(p.unprocessed),
  ]);
  const totals = [
    'TOTAL',
    String(report.totalRecords),
    ...EXECUTION_STATUSES.map((status) => String(report.byStatus[status])),
    String(report.missing.count),
    String(report.unprocessed.count),
  ];

  return [
    ...summary,
    '',
    table(
      ['provider', 'records', ...EXECUTION_STATUSES, 'missing', 'unprocessed'],
      [...providers, totals],
    ),
  ].join('\n');
}

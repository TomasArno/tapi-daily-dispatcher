import { MOCK_TABLE_HEADER } from './constants/demo.constants.js';
import type { CallStats, MockStats } from './types/demo.types.js';

/** Writes one table row: a label and the counts the mock API saw. */
function formatRow(label: string, stats: CallStats): string {
  return `${label.padEnd(12)} ${String(stats.calls).padStart(6)} ${String(stats.maxInFlight).padStart(12)} ${String(stats.violations).padStart(11)}  ${JSON.stringify(stats.byStatus)}`;
}

/** Renders what the mock API itself saw, per provider and in total (the oracle for I1). */
export function formatMockStats(stats: MockStats): string {
  return [
    '\nMock API view (what the API itself saw):',
    MOCK_TABLE_HEADER,
    ...Object.entries(stats.providers).map(([name, s]) => formatRow(name, s)),
    formatRow('TOTAL', stats.totals),
  ].join('\n');
}

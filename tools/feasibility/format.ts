import type { Assessment, ProviderAssessment } from './types/capacity.types.js';
import { TABLE_HEADER, VERDICT_LABELS } from './constants/format.constants.js';
import { fixed, int, pad } from './utils/format.utils.js';

/** Writes one row of the per-provider table. */
function formatRow(p: ProviderAssessment): string {
  return `  ${p.provider.padEnd(16)} ${pad(int(p.records), 10)} ${pad(fixed(p.meanLatencyMs, 0), 9)} ${pad(int(p.requiredSeconds), 12)} ${pad(fixed(p.utilisation, 3), 6)}   ${VERDICT_LABELS[p.verdict].padEnd(14)} ${pad(p.minConcurrency, 8)} ${pad(int(p.capacityRecords), 12)}`;
}

/** What the numbers below assume, so a reader can tell which inputs to challenge. */
function assumptionLines({ options }: Assessment): string[] {
  return [
    `  assumes: one call in flight per provider; its lane is busy from receiving the message to ` +
      `deleting it, so each call costs the mean API latency plus ${options.overheadMs} ms of queue ` +
      `and database round trips;`,
    `           ${options.callsPerRecord} call(s) per record (1 + expected retries); ` +
      `${int(options.daySeconds)} s in a day; the ${options.utilisationTarget} target leaves the ` +
      `rest for retries, jitter and pauses`,
  ];
}

/** Renders an assessment as the text report: a title line, the provider table and the totals. */
export function formatAssessment(
  title: string,
  assessment: Assessment,
  top: number | null,
): string {
  const { options, providers, totals } = assessment;
  const shown = top === null ? providers : providers.slice(0, top);
  const hidden = providers.length - shown.length;

  return [
    `${title}: ${int(totals.records)} records over ${totals.providers} providers — ` +
      `utilisation target ${options.utilisationTarget}, overhead ${options.overheadMs} ms/call, ` +
      `${options.callsPerRecord} call(s)/record`,
    ...assumptionLines(assessment),
    TABLE_HEADER,
    ...shown.map(formatRow),
    ...(hidden > 0 ? [`  … ${hidden} more provider(s), all at lower utilisation`] : []),
    `  totals: ${int(totals.requiredSeconds)} s of calls/day, ${fixed(totals.averageRps, 2)} req/s average, ` +
      `${fixed(totals.peakRps, 2)} req/s peak (every provider busy)`,
    `          ${totals.fits} fit, ${totals.tight} tight, ${totals.doesNotFit} do not fit; ` +
      `max utilisation ${fixed(totals.maxUtilisation, 3)}; ` +
      `${totals.totalMinConcurrency} lanes needed in total (${totals.providers} available at concurrency 1)`,
  ].join('\n');
}

import type { ProviderLoad } from './types/capacity.types.js';
import { FIELDS, NUMERIC_FIELDS, OPTIONAL_NUMERIC_FIELD } from './constants/input.constants.js';
import type { Parsed } from './types/input.types.js';

/**
 * Validates one row and turns it into a load. When the row is wrong it adds the reason to
 * `problems` (prefixed with `where`) and returns null, so a file reports every bad row at once.
 */
function toLoad(raw: unknown, where: string, problems: string[]): ProviderLoad | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    problems.push(`${where}: must be an object`);

    return null;
  }

  const row = raw as Record<string, unknown>;
  const provider = row['provider'];
  const numbers: Record<string, number> = {};

  for (const field of NUMERIC_FIELDS) {
    const value = row[field];
    const number = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;

    if (field === OPTIONAL_NUMERIC_FIELD && (value === undefined || value === '')) continue;

    if (typeof number !== 'number' || !Number.isFinite(number) || number < 0) {
      problems.push(`${where}: ${field} must be a non-negative number`);

      return null;
    }

    numbers[field] = number;
  }

  if (typeof provider !== 'string' || provider.trim() === '') {
    problems.push(`${where}: provider is required`);

    return null;
  }

  const records = numbers['records'] ?? 0;

  if (!Number.isInteger(records)) {
    problems.push(`${where}: records must be an integer`);

    return null;
  }

  const p50 = numbers['p50LatencyMs'] ?? 0;
  const p95 = numbers['p95LatencyMs'] ?? p50;

  if (p95 < p50) {
    problems.push(`${where}: p95LatencyMs must be ≥ p50LatencyMs`);

    return null;
  }

  return { provider: provider.trim(), records, p50LatencyMs: p50, p95LatencyMs: p95 };
}

/** Converts every row, in order; the result is the loads, or all the problems if any row failed. */
function toLoads(rows: readonly { readonly raw: unknown; readonly where: string }[]): Parsed {
  const problems: string[] = [];
  const loads = rows.flatMap(({ raw, where }) => toLoad(raw, where, problems) ?? []);

  return problems.length > 0 ? { ok: false, problems } : { ok: true, loads };
}

/** `provider,records,p50LatencyMs,p95LatencyMs` with a header row; p95 may be empty. */
export function parseCsv(text: string): Parsed {
  const [headerLine, ...lines] = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'));
  const header = headerLine?.split(',').map((cell) => cell.trim());

  if (header === undefined) return { ok: false, problems: ['the CSV is empty'] };

  const missing = FIELDS.slice(0, 3).filter((field) => !header.includes(field));

  if (missing.length > 0) {
    return {
      ok: false,
      problems: [`the CSV header must name ${FIELDS.join(',')} (missing ${missing.join(', ')})`],
    };
  }

  return toLoads(
    lines.map((line, index) => {
      const cells = line.split(',').map((cell) => cell.trim());

      return {
        raw: Object.fromEntries(header.map((name, i) => [name, cells[i] ?? ''])),
        where: `line ${index + 2}`,
      };
    }),
  );
}

/** An array of `{ provider, records, p50LatencyMs, p95LatencyMs }`. */
export function parseJson(text: string): Parsed {
  let data: unknown;

  try {
    data = JSON.parse(text);
  } catch (error) {
    return {
      ok: false,
      problems: [`invalid JSON: ${error instanceof Error ? error.message : String(error)}`],
    };
  }

  if (!Array.isArray(data))
    return { ok: false, problems: ['the JSON must be an array of providers'] };

  return toLoads((data as unknown[]).map((raw, index) => ({ raw, where: `item ${index}` })));
}

/** Picks the parser by file extension. `.json` is read as JSON, and anything else as CSV. */
export function parseInput(fileName: string, text: string): Parsed {
  return fileName.toLowerCase().endsWith('.json') ? parseJson(text) : parseCsv(text);
}

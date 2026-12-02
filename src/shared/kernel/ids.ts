import { InvalidValueError } from './brand.js';
import {
  INVALID_VALUE_KIND,
  INVALID_VALUE_REASON,
  VALUE_TYPE,
} from './constants/brand.constants.js';
import type { InvalidValue } from './types/brand.types.js';
import { parseBusinessDate } from './business-date.js';
import type { BusinessDate } from './types/business-date.types.js';
import {
  FORBIDDEN,
  MAX_PROVIDER_ID_LENGTH,
  MAX_RECORD_ID_LENGTH,
} from './constants/ids.constants.js';
import type { ExecutionId, ExecutionKey, ProviderId, RecordId } from './types/ids.types.js';
import { err, ok } from './result.js';
import type { Result } from './types/result.types.js';

/** Shared validation of an id token: non-empty, short (in code points) and free of control characters. */
function parseToken<T extends string>(
  type: string,
  raw: string,
  maxLength: number,
): Result<T, InvalidValue> {
  /** Builds the rejection for this parse, keeping the raw input for the error report. */
  const invalid = (reason: string): Result<never, InvalidValue> =>
    err({ kind: INVALID_VALUE_KIND, type, raw, reason });

  if (raw.trim().length === 0) return invalid(INVALID_VALUE_REASON.EMPTY);
  // Counts code points rather than UTF-16 units, so one accented letter counts once.
  if (Array.from(raw).length > maxLength)
    return invalid(`${INVALID_VALUE_REASON.TOO_LONG} ${maxLength}`);
  if (FORBIDDEN.test(raw)) return invalid(INVALID_VALUE_REASON.CONTROL_CHARACTERS);

  // SAFETY: validated above (non-empty, within maxLength, no control characters); T is the brand this parser is called for.
  return ok(raw as T);
}

/** Unwraps a parse result for trusted sources. */
function orThrow<T>(result: Result<T, InvalidValue>): T {
  if (!result.ok) throw new InvalidValueError(result.error);

  return result.value;
}

/** A record id is a key of the source table: validated, never rewritten. */
export function parseRecordId(raw: string): Result<RecordId, InvalidValue> {
  return parseToken<RecordId>(VALUE_TYPE.RECORD_ID, raw, MAX_RECORD_ID_LENGTH);
}

/** Type guard form of `parseRecordId`. */
export function isRecordId(raw: string): raw is RecordId {
  return parseRecordId(raw).ok;
}

/**
 * For trusted sources (tests, already validated rows).
 *
 * @throws InvalidValueError when `raw` is not a record id.
 */
export function toRecordId(raw: string): RecordId {
  return orThrow(parseRecordId(raw));
}

/**
 * The canonical spelling of a provider name: trimmed, Unicode NFC and lower case.
 *
 * "Acme", " acme" and "ACME" are one provider for grouping and mutual exclusion. Folding two
 * different providers into one lane only costs throughput. Splitting one real provider into two
 * lanes lets two calls reach it at once.
 */
function canonicalProviderName(raw: string): string {
  return raw.trim().normalize('NFC').toLowerCase();
}

/** Parses a provider name from the source table into its canonical form. */
export function parseProviderId(raw: string): Result<ProviderId, InvalidValue> {
  const parsed = parseToken<ProviderId>(
    VALUE_TYPE.PROVIDER_ID,
    canonicalProviderName(raw),
    MAX_PROVIDER_ID_LENGTH,
  );

  return parsed.ok ? parsed : err({ ...parsed.error, raw });
}

/** True only for the canonical form (what parseProviderId returns). */
export function isProviderId(raw: string): raw is ProviderId {
  const parsed = parseProviderId(raw);

  return parsed.ok && parsed.value === raw;
}

/**
 * For trusted sources (tests, already validated rows).
 *
 * @throws InvalidValueError when `raw` is not a provider id.
 */
export function toProviderId(raw: string): ProviderId {
  return orThrow(parseProviderId(raw));
}

/**
 * Unambiguous although record ids may contain ':': the business date is the fixed-format suffix
 * after the LAST ':', and a date never contains one.
 */
export function executionIdOf(recordId: RecordId, date: BusinessDate): ExecutionId {
  // SAFETY: recordId is a validated RecordId and date a BusinessDate (fixed YYYY-MM-DD, no ':'), so the composed id has the ExecutionId shape.
  return `${recordId}:${date}` as ExecutionId;
}

/** Splits an execution id back into its record id and business date, validating both parts. */
export function parseExecutionId(raw: string): Result<ExecutionKey, InvalidValue> {
  const separator = raw.lastIndexOf(':');
  /** Builds the rejection for this parse, keeping the raw input for the error report. */
  const invalid = (reason: string): Result<never, InvalidValue> =>
    err({ kind: INVALID_VALUE_KIND, type: VALUE_TYPE.EXECUTION_ID, raw, reason });

  if (separator <= 0) return invalid(INVALID_VALUE_REASON.EXPECTED_EXECUTION_ID_SHAPE);

  const recordId = parseRecordId(raw.slice(0, separator));

  if (!recordId.ok) return invalid(recordId.error.reason);

  const date = parseBusinessDate(raw.slice(separator + 1));

  if (!date.ok) return invalid(date.error.reason);

  return ok({ recordId: recordId.value, businessDate: date.value });
}

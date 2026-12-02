import { z } from 'zod';
import type { ExecutionResult, ExecutionSnapshot, ResultBody } from '../../dispatch/index.js';
import { EXECUTION_STATUSES, RESULT_BODY_KIND } from '../../dispatch/index.js';
import { toBusinessDate, toProviderId, toRecordId } from '../../shared/kernel/index.js';
import { NUL, SPLIT_BODY_FIELD } from './constants/execution-row.constants.js';
import { attemptsSchema, resultSchema } from './schemas/execution-row.schemas.js';
import type {
  ExecutionParams,
  StoredResult,
  StoredResultBody,
} from './types/execution-row.types.js';
import { toNullableNumber, toNumber, toText } from './sql.js';
import type { Row } from './types/sql.types.js';

/** Pure translation between row and aggregate. The aggregate already made every decision. */
export function snapshotToParams(snapshot: ExecutionSnapshot): ExecutionParams {
  return [
    snapshot.businessDate,
    snapshot.recordId,
    snapshot.provider,
    snapshot.status,
    snapshot.attemptsStarted,
    JSON.stringify(snapshot.attempts),
    snapshot.nextAttemptAt,
    snapshot.retryEnqueuedAt,
    snapshot.attempts.at(-1)?.startedAt ?? null,
    snapshot.result === null ? null : JSON.stringify(storedResultOf(snapshot.result)),
    snapshot.createdAt,
    snapshot.updatedAt,
  ];
}

/** Rebuilds a snapshot from a row, validating every column instead of trusting the driver. */
export function rowToSnapshot(row: Row): ExecutionSnapshot {
  const status = z.enum(EXECUTION_STATUSES).parse(row.status);

  return {
    recordId: toRecordId(toText(row.record_id)),
    businessDate: toBusinessDate(toText(row.business_date)),
    provider: toProviderId(toText(row.provider)),
    status,
    attemptsStarted: toNumber(row.attempts_started),
    attempts: attemptsSchema.parse(row.attempts),
    nextAttemptAt: toNullableNumber(row.next_attempt_at),
    retryEnqueuedAt: toNullableNumber(row.retry_enqueued_at),
    result: row.result === null ? null : resultOfStored(resultSchema.parse(row.result)),
    createdAt: toNumber(row.created_at),
    updatedAt: toNumber(row.updated_at),
    version: toNumber(row.version),
  };
}

/**
 * The result as the JSONB column can hold it. jsonb rejects the NUL character (SQLSTATE 22P05),
 * and an answer carrying one would fail every save and be called again until its attempts ran
 * out. Such an inline body is split around each NUL; `resultOfStored` joins it back.
 */
export function storedResultOf(result: ExecutionResult): StoredResult {
  return { httpStatus: result.httpStatus, body: storedBodyOf(result.body) };
}

/** Inverse of `storedResultOf`: the result exactly as the aggregate had it. */
export function resultOfStored(stored: StoredResult): ExecutionResult {
  return { httpStatus: stored.httpStatus, body: bodyOfStored(stored.body) };
}

/** Splits an inline text around its NUL characters; any other body is stored as it is. */
function storedBodyOf(body: ResultBody): StoredResultBody {
  if (body.kind === RESULT_BODY_KIND.INLINE && body.text.includes(NUL))
    return { kind: body.kind, textParts: body.text.split(NUL) };

  return body;
}

/** Joins a split inline text back with the NUL characters it was split around. */
function bodyOfStored(body: StoredResultBody): ResultBody {
  return SPLIT_BODY_FIELD in body ? { kind: body.kind, text: body.textParts.join(NUL) } : body;
}

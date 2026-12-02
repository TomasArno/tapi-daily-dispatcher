import { z } from 'zod';
import type { ExecutionSnapshot } from '../../dispatch/index.js';
import { EXECUTION_STATUSES } from '../../dispatch/index.js';
import { toBusinessDate, toProviderId, toRecordId } from '../../shared/kernel/index.js';
import { attemptsSchema, resultSchema } from './schemas/execution-row.schemas.js';
import type { ExecutionParams } from './types/execution-row.types.js';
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
    snapshot.result === null ? null : JSON.stringify(snapshot.result),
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
    result: row.result === null ? null : resultSchema.parse(row.result),
    createdAt: toNumber(row.created_at),
    updatedAt: toNumber(row.updated_at),
    version: toNumber(row.version),
  };
}

import { createHash } from 'node:crypto';
import { AppError, ERROR_CODE } from '../../shared/kernel/index.js';
import { HASHED_ID_PREFIX, SQS_ID } from './constants/sqs-ids.constants.js';

/**
 * Keeps a key as it is when SQS accepts it, so logs and the console stay readable, and hashes it
 * otherwise (too long, or characters outside the allowed set). The mapping is deterministic, so
 * deduplication and grouping behave exactly as they would with the raw key.
 */
export function sqsId(key: string): string {
  if (SQS_ID.test(key)) return key;

  return `${HASHED_ID_PREFIX}${createHash('sha256').update(key, 'utf8').digest('hex')}`;
}

/** Splits a list into consecutive groups of at most `size` items, keeping their order. */
export function chunk<T>(items: readonly T[], size: number): T[][] {
  if (!Number.isInteger(size) || size < 1)
    throw new AppError(ERROR_CODE.INVALID_CHUNK_SIZE, { size });

  return Array.from({ length: Math.ceil(items.length / size) }, (_unused, index) =>
    items.slice(index * size, (index + 1) * size),
  );
}

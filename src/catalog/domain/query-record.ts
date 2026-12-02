import type { Result } from '../../shared/kernel/index.js';
import { err, ok, parseProviderId, parseRecordId } from '../../shared/kernel/index.js';
import {
  MAX_BODY_BYTES,
  RECORD_REJECTION,
  TEXT_ENCODER,
} from './constants/query-record.constants.js';
import type { QueryRecord, RecordRef, SourceRow } from './types/query-record.types.js';

/** The body's size in UTF-8 bytes. A text longer than the cap is over it whatever its characters. */
function bodyBytesOf(body: string): number {
  return body.length > MAX_BODY_BYTES ? body.length : TEXT_ENCODER.encode(body).byteLength;
}

/**
 * What makes a row a usable record, in one place so every adapter skips the same rows. The
 * reason names the failing column only, never its value (the row may hold customer data).
 * A listing passes `hasBody` and the body's size in bytes without loading the body; `findById`
 * validates the body itself with `queryRecordOf`.
 */
export function recordRefOf(
  row: SourceRow & { readonly hasBody: boolean; readonly bodyBytes?: number | undefined },
): Result<RecordRef, string> {
  if (typeof row.id !== 'string') return err(RECORD_REJECTION.ID_NOT_TEXT);

  const id = parseRecordId(row.id);

  if (!id.ok) return err(RECORD_REJECTION.INVALID_COLUMN('id', id.error.reason));
  if (typeof row.provider !== 'string') return err(RECORD_REJECTION.PROVIDER_MISSING);

  const provider = parseProviderId(row.provider);

  if (!provider.ok) return err(RECORD_REJECTION.INVALID_COLUMN('provider', provider.error.reason));

  if (typeof row.endpoint !== 'string' || row.endpoint.trim().length === 0) {
    return err(RECORD_REJECTION.ENDPOINT_EMPTY);
  }

  if (!row.hasBody) return err(RECORD_REJECTION.BODY_MISSING);
  if ((row.bodyBytes ?? 0) > MAX_BODY_BYTES) return err(RECORD_REJECTION.BODY_TOO_LARGE);

  return ok({ id: id.value, provider: provider.value });
}

/** Turns a full source row into a `QueryRecord`, or the name of the first column that rules it out. */
export function queryRecordOf(
  row: SourceRow & { readonly body: unknown },
): Result<QueryRecord, string> {
  const ref = recordRefOf({
    ...row,
    hasBody: typeof row.body === 'string',
    bodyBytes: typeof row.body === 'string' ? bodyBytesOf(row.body) : undefined,
  });

  if (!ref.ok) return ref;
  // Both checked by recordRefOf; repeated so the compiler sees the narrowing.
  if (typeof row.endpoint !== 'string' || typeof row.body !== 'string')
    return err(RECORD_REJECTION.ROW_MALFORMED);

  return ok({ ...ref.value, endpoint: row.endpoint, body: row.body });
}

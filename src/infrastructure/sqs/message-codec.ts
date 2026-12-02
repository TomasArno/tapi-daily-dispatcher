import type { ExecutionMessage } from '../../dispatch/index.js';
import type { Result } from '../../shared/kernel/index.js';
import { DECODE_ERROR } from './constants/message-codec.constants.js';
import { wireSchema } from './schemas/message-codec.schemas.js';
import {
  err,
  ok,
  parseBusinessDate,
  parseProviderId,
  parseRecordId,
} from '../../shared/kernel/index.js';

/** Serialises a message to the JSON body sent to the queue. */
export function encodeMessage(message: ExecutionMessage): string {
  return JSON.stringify({
    recordId: message.recordId,
    provider: message.provider,
    businessDate: message.businessDate,
    attempt: message.attempt,
  });
}

/** The queue is a trust boundary: the body is validated before it becomes a domain message. */
export function decodeMessage(body: string): Result<ExecutionMessage, string> {
  let json: unknown;

  try {
    json = JSON.parse(body);
  } catch {
    return err(DECODE_ERROR.NOT_JSON);
  }

  const wire = wireSchema.safeParse(json);

  if (!wire.success) return err(DECODE_ERROR.SCHEMA_MISMATCH);

  const recordId = parseRecordId(wire.data.recordId);
  const provider = parseProviderId(wire.data.provider);
  const businessDate = parseBusinessDate(wire.data.businessDate);

  if (!recordId.ok || !provider.ok || !businessDate.ok) return err(DECODE_ERROR.INVALID_ID);

  return ok({
    recordId: recordId.value,
    provider: provider.value,
    businessDate: businessDate.value,
    attempt: wire.data.attempt,
  });
}

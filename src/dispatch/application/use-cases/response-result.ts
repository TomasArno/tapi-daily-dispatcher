import type { ExecutionId } from '../../../shared/kernel/index.js';
import { CALL_OUTCOME_KIND } from '../../domain/constants/call-outcome.constants.js';
import type { CallOutcome } from '../../domain/types/call-outcome.types.js';
import type { Verdict } from '../../domain/types/classify-outcome.types.js';
import { RESULT_BODY_KIND } from '../../domain/constants/execution-snapshot.constants.js';
import { VERDICT } from '../../domain/constants/outcome-class.constants.js';
import type { ExecutionResult } from '../../domain/types/execution-snapshot.types.js';
import type { PayloadStore } from '../ports/payload-store.js';
import { TEXT_ENCODER } from './constants/response-result.constants.js';

/**
 * The result kept for a final HTTP answer; bodies above the limit go to the PayloadStore.
 * Returns null for anything that is not a final answer (non-HTTP outcomes and retryable ones).
 */
export async function responseResult(
  outcome: CallOutcome,
  verdict: Verdict,
  key: { readonly executionId: ExecutionId; readonly attempt: number },
  payloads: PayloadStore,
  maxInlineBytes: number,
): Promise<ExecutionResult | null> {
  if (outcome.kind !== CALL_OUTCOME_KIND.HTTP || verdict === VERDICT.RETRYABLE) return null;

  const bytes = TEXT_ENCODER.encode(outcome.body);

  if (bytes.byteLength <= maxInlineBytes) {
    return {
      httpStatus: outcome.status,
      body: { kind: RESULT_BODY_KIND.INLINE, text: outcome.body },
    };
  }

  const ref = await payloads.put(`${key.executionId}/${key.attempt}`, bytes);

  return {
    httpStatus: outcome.status,
    body: { kind: RESULT_BODY_KIND.STORED, ref, sizeBytes: bytes.byteLength },
  };
}

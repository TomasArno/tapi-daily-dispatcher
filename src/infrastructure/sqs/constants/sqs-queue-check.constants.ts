import { DEPENDENCY_PROBLEM } from '../../../shared/kernel/index.js';
import type { DependencyProblem } from '../../../shared/kernel/index.js';

/**
 * SQS error names that waiting will not fix, and what each means. The SDK names the same error
 * differently by protocol (JSON on AWS, query on ElasticMQ), so both spellings are listed. Any
 * other error counts as unreachable and transient.
 */
export const PERMANENT_SQS_ERROR: Readonly<Record<string, DependencyProblem>> = {
  QueueDoesNotExist: DEPENDENCY_PROBLEM.QUEUE_NOT_FOUND,
  'AWS.SimpleQueueService.NonExistentQueue': DEPENDENCY_PROBLEM.QUEUE_NOT_FOUND,
  AccessDenied: DEPENDENCY_PROBLEM.ACCESS_DENIED,
  AccessDeniedException: DEPENDENCY_PROBLEM.ACCESS_DENIED,
  InvalidClientTokenId: DEPENDENCY_PROBLEM.ACCESS_DENIED,
  UnrecognizedClientException: DEPENDENCY_PROBLEM.ACCESS_DENIED,
  SignatureDoesNotMatch: DEPENDENCY_PROBLEM.ACCESS_DENIED,
};

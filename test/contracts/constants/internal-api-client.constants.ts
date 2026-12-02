import {
  executionIdOf,
  toBusinessDate,
  toProviderId,
  toRecordId,
} from '../../../src/shared/kernel/index.js';

export const ACME = toProviderId('acme');
/** The idempotency key of every request: one execution of a fixture record on the test day. */
export const ID = executionIdOf(toRecordId('rec-1'), toBusinessDate('2026-11-30'));

/** Discriminants of `ScriptedResponse`: how the scripted API answers the next call. */
export const SCRIPTED_RESPONSE_KIND = {
  STATUS: 'status',
  /** The API never answers, so the client's timeout fires. */
  HANG: 'hang',
  /** The API closes the connection before answering. */
  DROP: 'drop',
} as const;

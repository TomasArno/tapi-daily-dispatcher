import type { Brand } from './brand.types.js';
import type { BusinessDate } from './business-date.types.js';

/** Key of a row of the source table. */
export type RecordId = Brand<string, 'RecordId'>;
/** Name of the provider a record is sent to; the unit of mutual exclusion. */
export type ProviderId = Brand<string, 'ProviderId'>;
/** `<recordId>:<businessDate>`: one execution per record per business day. */
export type ExecutionId = Brand<string, 'ExecutionId'>;

/** The two parts an `ExecutionId` is made of. */
export interface ExecutionKey {
  readonly recordId: RecordId;
  readonly businessDate: BusinessDate;
}

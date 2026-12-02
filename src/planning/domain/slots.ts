import {
  FNV_OFFSET_BASIS,
  FNV_PRIME,
  SLOTS_PER_DAY,
  encoder,
} from './constants/slots.constants.js';

/**
 * Stable slot of a record, for adapters without a native hash. Postgres uses its own
 * expression index (hashtext) instead; both only need to be stable per adapter.
 */
export function slotOfRecord(recordId: string): number {
  let hash = FNV_OFFSET_BASIS;

  for (const byte of encoder.encode(recordId)) {
    hash ^= byte;
    hash = Math.imul(hash, FNV_PRIME);
  }

  return (hash >>> 0) % SLOTS_PER_DAY;
}

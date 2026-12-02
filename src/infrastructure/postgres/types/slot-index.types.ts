import type { SLOT_INDEX_OUTCOME } from '../constants/slot-index.constants.js';

/** What `ensureSlotIndex` found: already valid, newly built, or dropped as INVALID and rebuilt. */
export type SlotIndexOutcome = (typeof SLOT_INDEX_OUTCOME)[keyof typeof SLOT_INDEX_OUTCOME];

/** Where the source table lives and how often to retry the build lock. */
export interface SlotIndexOptions {
  /** Schema of the source table `queries`. */
  readonly sourceSchema: string;
  /** Pause between tries for the build lock. */
  readonly lockPollMs?: number;
}

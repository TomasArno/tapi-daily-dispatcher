import { MS_PER_MINUTE } from '../../../shared/kernel/index.js';

/** Slots a business day is divided into. Each record gets one per day. */
export const SLOTS_PER_DAY = 1440;

/**
 * Minutes from the start of the business day within which every slot falls due. The 1440 slots are
 * spread over the first 23 hours, so even the last one has an hour to run and retry before the
 * deadline; that hour also absorbs planner lag.
 */
export const PLANNING_WINDOW_MINUTES = 1380;

/** Time between two consecutive slots: 1380 min × 60,000 ms / 1440 slots = 57,500 ms. */
export const SLOT_INTERVAL_MS = (PLANNING_WINDOW_MINUTES * MS_PER_MINUTE) / SLOTS_PER_DAY;

/**
 * How far the slot of every record moves from one business date to the next. It is coprime with
 * 1440 (889 = 7 × 127, 1440 = 2⁵ × 3² × 5), so a record goes through every slot of the day before
 * any repeats. 889 is the nearest such step to 1440 / φ: by the three-distance theorem, the slots a
 * record takes on consecutive days stay far apart. A record moves 889 slots later or 551 earlier
 * each day, so a provider that cannot finish its day starves a different tail every day, and a
 * record never falls in a tail of up to 551 slots two days in a row. The cost is the gap
 * between two queries of a record, which ranges from about 15.2 h to 38.2 h instead of a fixed 24 h.
 */
export const SLOT_ROTATION_STEP = 889;

/**
 * Most slots one planner run plans. A planner that starts with no mark or comes back after an
 * outage spreads its backlog instead of enqueuing it in one go. At 1M records a slot holds about
 * 694 messages, so a run enqueues at most about 6,940 (about 6 s at the 1,170 msg/s measured
 * against ElasticMQ, well inside the 50 s run budget). With one run per minute (Lambda) the mark
 * gains 10 − 60 / 57.5 ≈ 8.96 slots a minute: a planner starting at 14:00 with no mark (876 slots
 * behind) catches up in about 98 minutes instead of enqueuing some 610,000 messages within a few
 * ticks, and a whole day of backlog (1440 slots) takes about 2.7 h. With 15 s ticks the same day
 * takes about 37 minutes.
 *
 * The limit applies while slots are still falling due. In the last hour of the day the planner
 * plans whatever is left in one go, bounded only by its time budget.
 */
export const MAX_SLOTS_PER_RUN = 10;

/** FNV-1a 32-bit offset basis. */
export const FNV_OFFSET_BASIS = 0x811c9dc5;

/** FNV-1a 32-bit prime. */
export const FNV_PRIME = 0x01000193;

/** Encodes record ids to UTF-8 so the hash is the same on every runtime. */
export const encoder = new TextEncoder();

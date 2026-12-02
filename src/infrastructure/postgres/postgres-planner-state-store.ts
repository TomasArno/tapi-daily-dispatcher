import type { Pool } from 'pg';
import type { PlannerMark, PlannerStateStore } from '../../planning/index.js';
import { START_OF_DAY_MARK, isSameMark } from '../../planning/index.js';
import type { BusinessDate } from '../../shared/kernel/index.js';
import { DEFAULT_SCHEMA } from './constants/sql.constants.js';
import { qualified, toNumber, toText, run } from './sql.js';
import type { PostgresOptions } from './types/sql.types.js';

/** Planner mark per business day, one row each: the last planned slot and the cursor inside the next. */
export class PostgresPlannerStateStore implements PlannerStateStore {
  private readonly table: string;

  constructor(
    private readonly pool: Pool,
    options: PostgresOptions = {},
  ) {
    this.table = qualified(options.schema ?? DEFAULT_SCHEMA, 'planner_state');
  }

  /** Mark of the day, or the start-of-day mark when there is no row. */
  async get(date: BusinessDate): Promise<PlannerMark> {
    const { rows } = await run(
      this.pool,
      `SELECT last_planned_slot, slot_cursor FROM ${this.table} WHERE business_date = $1`,
      [date],
    );
    const row = rows[0];

    if (!row) return START_OF_DAY_MARK;

    return {
      lastPlannedSlot: toNumber(row.last_planned_slot),
      cursor: row.slot_cursor === null ? null : toText(row.slot_cursor),
    };
  }

  /**
   * The mark is conditional in the statement itself: whoever's WHERE still holds wins. The first
   * advance of a day inserts the row; `IS NOT DISTINCT FROM` lets a null cursor match a null one.
   */
  async advance(date: BusinessDate, from: PlannerMark, to: PlannerMark): Promise<boolean> {
    const result = isSameMark(from, START_OF_DAY_MARK)
      ? await run(
          this.pool,
          `INSERT INTO ${this.table} AS s (business_date, last_planned_slot, slot_cursor)
           VALUES ($1, $2, $3)
           ON CONFLICT (business_date) DO UPDATE
             SET last_planned_slot = EXCLUDED.last_planned_slot, slot_cursor = EXCLUDED.slot_cursor
           WHERE s.last_planned_slot = $4 AND s.slot_cursor IS NULL`,
          [date, to.lastPlannedSlot, to.cursor, START_OF_DAY_MARK.lastPlannedSlot],
        )
      : await run(
          this.pool,
          `UPDATE ${this.table} SET last_planned_slot = $2, slot_cursor = $3
           WHERE business_date = $1 AND last_planned_slot = $4
             AND slot_cursor IS NOT DISTINCT FROM $5::text`,
          [date, to.lastPlannedSlot, to.cursor, from.lastPlannedSlot, from.cursor],
        );

    return result.rowCount === 1;
  }
}

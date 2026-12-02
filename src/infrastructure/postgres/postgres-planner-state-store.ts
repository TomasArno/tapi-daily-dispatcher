import type { Pool } from 'pg';
import type { PlannerStateStore } from '../../planning/index.js';
import type { BusinessDate } from '../../shared/kernel/index.js';
import { DEFAULT_SCHEMA } from './constants/sql.constants.js';
import { qualified, toNumber, run } from './sql.js';
import type { PostgresOptions } from './types/sql.types.js';

/** Planner cursor per business day, one row each. */
export class PostgresPlannerStateStore implements PlannerStateStore {
  private readonly table: string;

  constructor(
    private readonly pool: Pool,
    options: PostgresOptions = {},
  ) {
    this.table = qualified(options.schema ?? DEFAULT_SCHEMA, 'planner_state');
  }

  /** Last slot planned for the day, or -1 when none. */
  async get(date: BusinessDate): Promise<number> {
    const { rows } = await run(
      this.pool,
      `SELECT last_planned_slot FROM ${this.table} WHERE business_date = $1`,
      [date],
    );
    const row = rows[0];

    return row ? toNumber(row.last_planned_slot) : -1;
  }

  /** The mark is conditional in the statement itself: whoever's WHERE still holds wins. */
  async advance(date: BusinessDate, fromSlot: number, toSlot: number): Promise<boolean> {
    const result =
      fromSlot === -1
        ? await run(
            this.pool,
            `INSERT INTO ${this.table} AS s (business_date, last_planned_slot)
             VALUES ($1, $2)
             ON CONFLICT (business_date) DO UPDATE SET last_planned_slot = EXCLUDED.last_planned_slot
             WHERE s.last_planned_slot = -1`,
            [date, toSlot],
          )
        : await run(
            this.pool,
            `UPDATE ${this.table} SET last_planned_slot = $2
             WHERE business_date = $1 AND last_planned_slot = $3`,
            [date, toSlot, fromSlot],
          );

    return result.rowCount === 1;
  }
}

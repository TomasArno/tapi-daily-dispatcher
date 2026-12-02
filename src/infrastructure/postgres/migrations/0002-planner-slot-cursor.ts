import { qualified } from '../sql.js';
import type { Migration } from './types/migration.types.js';

/**
 * Adds the cursor inside the slot being planned, so a planner that runs out of time halfway
 * through a slot resumes from that page. Nullable: every existing mark points at a slot boundary.
 */
export const migration0002: Migration = {
  version: 2,
  name: 'planner-slot-cursor',
  statements: ({ schema }) => [
    `ALTER TABLE ${qualified(schema, 'planner_state')} ADD COLUMN IF NOT EXISTS slot_cursor TEXT`,
  ],
};

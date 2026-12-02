import { migration0001 } from './0001-init.js';
import { migration0002 } from './0002-planner-slot-cursor.js';
import type { Migration } from './types/migration.types.js';

export const MIGRATIONS: readonly Migration[] = [migration0001, migration0002];

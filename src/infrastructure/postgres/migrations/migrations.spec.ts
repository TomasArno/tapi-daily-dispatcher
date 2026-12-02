import { describe, expect, it } from 'vitest';
import { SLOT_INDEX_NAME } from '../constants/slot-expression.constants.js';
import { SOURCE_ID_TYPE } from './constants/migration.constants.js';
import { MIGRATIONS } from './index.js';

describe('MIGRATIONS', () => {
  it('never build the slot index on the source table inside a transaction', () => {
    for (const idType of Object.values(SOURCE_ID_TYPE)) {
      const statements = MIGRATIONS.flatMap((m) =>
        m.statements({ schema: 'dispatcher', sourceSchema: 'public', sourceIdType: idType }),
      );

      for (const statement of statements) {
        expect(statement).not.toContain(SLOT_INDEX_NAME);
        expect(statement).not.toContain('hashtext');
      }
    }
  });

  it('have strictly increasing versions', () => {
    const versions = MIGRATIONS.map((m) => m.version);

    expect([...versions].sort((a, b) => a - b)).toEqual(versions);
    expect(new Set(versions).size).toBe(versions.length);
  });
});

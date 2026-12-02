import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CatalogPage, QueryCatalog, QueryRecord, RecordRef } from '../../src/catalog/index.js';
import { SLOTS_PER_DAY, baseSlotOf } from '../../src/planning/index.js';
import type { RecordId } from '../../src/shared/kernel/index.js';
import { toBusinessDate, toProviderId, toRecordId } from '../../src/shared/kernel/index.js';
import { OVERSIZED_BODY, SPREAD } from './constants/query-catalog.constants.js';
import type { QueryCatalogHarness, SourceRowInput } from './types/query-catalog.types.js';

export type { QueryCatalogHarness, SourceRowInput } from './types/query-catalog.types.js';

/**
 * Bodies are written in the canonical text form of a JSONB column, so every adapter returns them
 * byte for byte whatever its storage normalises.
 */
const recordsFor = (harness: QueryCatalogHarness, numbers: readonly number[]): QueryRecord[] =>
  numbers.map((n) => ({
    id: harness.idFor(n),
    provider: toProviderId(n % 2 === 0 ? 'acme' : 'globex'),
    endpoint: `/v1/q/${n}`,
    body: `{"n": ${n}}`,
  }));

/** The numbers 1 to `count`, used as record numbers for a catalog of that size. */
const firstN = (count: number): number[] => Array.from({ length: count }, (_, i) => i + 1);

/**
 * Reads every page of a paginated listing, following cursors until the last page, and returns the
 * records, the invalid row count and the pages themselves.
 */
async function collect(
  list: (cursor: string | null) => Promise<CatalogPage>,
): Promise<{ refs: RecordRef[]; invalidRows: number; pages: CatalogPage[] }> {
  const refs: RecordRef[] = [];
  const pages: CatalogPage[] = [];
  let invalidRows = 0;
  let cursor: string | null = null;

  for (let guard = 0; guard < 10_000; guard++) {
    const page = await list(cursor);

    pages.push(page);
    refs.push(...page.items);
    invalidRows += page.invalidRows;
    if (page.nextCursor === null) return { refs, invalidRows, pages };

    cursor = page.nextCursor;
  }

  throw new Error('pagination did not terminate');
}

/**
 * Lists every slot of the day and groups the records by slot, so tests can check the partition.
 * Slots with no records are left out of the map.
 */
async function slotsOf(
  catalog: QueryCatalog,
  pageSize = 1_000,
): Promise<{ bySlot: Map<number, RecordRef[]>; invalidRows: number }> {
  const bySlot = new Map<number, RecordRef[]>();
  let invalidRows = 0;

  for (let slot = 0; slot < SLOTS_PER_DAY; slot++) {
    const listed = await collect((cursor) => catalog.listBySlot(slot, cursor, pageSize));

    invalidRows += listed.invalidRows;
    if (listed.refs.length > 0) bySlot.set(slot, listed.refs);
  }

  return { bySlot, invalidRows };
}

/** Sorted record ids, so two listings can be compared regardless of the order they came in. */
const idsOf = (refs: readonly { id: RecordId }[]): string[] => refs.map((r) => r.id).sort();

/** Semantics of spec §8 for QueryCatalog. */
export function queryCatalogContract(makeHarness: () => Promise<QueryCatalogHarness>): void {
  describe('QueryCatalog contract', () => {
    let harness: QueryCatalogHarness;

    beforeEach(async () => {
      harness = await makeHarness();
    });
    afterEach(async () => {
      await harness.dispose();
    });

    it('finds a record by id with every field, and null for an unknown id', async () => {
      const seeded = recordsFor(harness, [1]);

      await harness.seed(seeded);
      expect(await harness.catalog.findById(harness.idFor(1))).toEqual(seeded[0]);
      expect(await harness.catalog.findById(harness.idFor(2))).toBeNull();
      // Ids of another shape or out of a numeric column's range are simply not found.
      expect(await harness.catalog.findById(toRecordId('not a number'))).toBeNull();
      expect(await harness.catalog.findById(toRecordId('99999999999999999999'))).toBeNull();
    });

    it('returns the body text untouched, including big integers and trailing zeros', async () => {
      const body = '{"big": 12345678901234567890, "price": 1.10}';
      const [record] = recordsFor(harness, [7]);

      if (record === undefined) throw new Error('unreachable');

      await harness.seed([{ ...record, body }]);
      expect((await harness.catalog.findById(harness.idFor(7)))?.body).toBe(body);
    });

    it('counts the records', async () => {
      await harness.seed(recordsFor(harness, firstN(7)));
      expect(await harness.catalog.count()).toBe(7);
    });

    it('returns an empty last page for an empty catalog', async () => {
      expect(await harness.catalog.listAll(null, 10)).toEqual({
        items: [],
        nextCursor: null,
        invalidRows: 0,
      });
      expect(await harness.catalog.count()).toBe(0);
    });

    it('pages through every record once by key, even when ids sort differently as text', async () => {
      const seeded = recordsFor(harness, SPREAD);

      await harness.seed(seeded);
      const listed = await collect((cursor) => harness.catalog.listAll(cursor, 4));

      expect(listed.pages.length).toBeGreaterThan(1);
      expect(listed.pages.every((page) => page.items.length <= 4)).toBe(true);
      expect(listed.refs).toHaveLength(seeded.length);
      expect(idsOf(listed.refs)).toEqual(idsOf(seeded));
      expect(listed.refs).toEqual(
        expect.arrayContaining(seeded.map(({ id, provider }) => ({ id, provider }))),
      );
    });

    it('partitions the catalog into slots, each record in exactly one', async () => {
      const seeded = recordsFor(harness, firstN(200));

      await harness.seed(seeded);
      const { bySlot } = await slotsOf(harness.catalog);
      const ids = [...bySlot.values()].flat();

      expect(ids).toHaveLength(seeded.length);
      expect(idsOf(ids)).toEqual(idsOf(seeded));

      for (const slot of bySlot.keys()) {
        expect(slot).toBeGreaterThanOrEqual(0);
        expect(slot).toBeLessThan(SLOTS_PER_DAY);
      }
    });

    it('keeps each record in the same slot across reads', async () => {
      await harness.seed(recordsFor(harness, firstN(50)));
      const first = await slotsOf(harness.catalog);
      const second = await slotsOf(harness.catalog);

      expect(second.bySlot).toEqual(first.bySlot);
    });

    it('lists every record once when the day slots of a date are asked by base slot', async () => {
      const seeded = recordsFor(harness, firstN(200));
      const date = toBusinessDate('2026-11-30');
      const listed: RecordRef[] = [];

      await harness.seed(seeded);

      for (let daySlot = 0; daySlot < SLOTS_PER_DAY; daySlot++) {
        const page = await collect((cursor) =>
          harness.catalog.listBySlot(baseSlotOf(daySlot, date), cursor, 1_000),
        );

        listed.push(...page.refs);
      }

      expect(idsOf(listed)).toEqual(idsOf(seeded));
    });

    it('pages within a slot without repeating or skipping records', async () => {
      // Enough records that some slot holds several, with ids of different digit counts.
      await harness.seed(recordsFor(harness, firstN(3_000)));
      const { bySlot } = await slotsOf(harness.catalog);
      const [slot, refs] = [...bySlot.entries()].sort((a, b) => b[1].length - a[1].length)[0] ?? [
        0,
        [],
      ];

      expect(refs.length).toBeGreaterThan(1);
      const paged = await collect((cursor) => harness.catalog.listBySlot(slot, cursor, 1));

      expect(paged.refs).toHaveLength(refs.length);
      expect(idsOf(paged.refs)).toEqual(idsOf(refs));
    });

    describe('with rows that do not make a valid record', () => {
      /** Five raw rows that fail validation: empty provider, blank provider, empty endpoint, control char, oversized body. */
      const invalidRows = (h: QueryCatalogHarness): SourceRowInput[] => [
        { id: h.idFor(6), provider: '', endpoint: '/v1/q/6', body: '{}' },
        { id: h.idFor(7), provider: '   ', endpoint: '/v1/q/7', body: '{}' },
        { id: h.idFor(8), provider: 'acme', endpoint: '', body: '{}' },
        { id: h.idFor(9), provider: 'ac\u0007me', endpoint: '/v1/q/9', body: '{}' },
        { id: h.idFor(11), provider: 'acme', endpoint: '/v1/q/11', body: OVERSIZED_BODY },
      ];

      /** Seeds five valid records plus one with a space in its provider, then the invalid rows; returns the valid ones. */
      const seedMixed = async (h: QueryCatalogHarness): Promise<QueryRecord[]> => {
        const valid = [
          ...recordsFor(h, [1, 2, 3, 4, 5]),
          {
            id: h.idFor(10),
            provider: toProviderId('Mercado Pago'),
            endpoint: '/v1/q/10',
            body: '{}',
          },
        ];

        await h.seed(valid);
        await h.seedRows(invalidRows(h));

        return valid;
      };

      it('accepts provider names with spaces', async () => {
        await seedMixed(harness);
        expect((await harness.catalog.findById(harness.idFor(10)))?.provider).toBe('mercado pago');
      });

      it('reads a provider name in its canonical form', async () => {
        const id = harness.idFor(11);

        await harness.seedRows([{ id, provider: ' Mercado PAGO ', endpoint: '/v1/q', body: '{}' }]);

        expect((await harness.catalog.findById(id))?.provider).toBe('mercado pago');
      });

      it('skips them in listAll, counts them and keeps paging past them', async () => {
        const valid = await seedMixed(harness);

        for (const pageSize of [1, 2, 3, 100]) {
          const listed = await collect((cursor) => harness.catalog.listAll(cursor, pageSize));

          expect(idsOf(listed.refs)).toEqual(idsOf(valid));
          expect(listed.invalidRows).toBe(5);
        }
      });

      it('skips them in listBySlot and counts them', async () => {
        const valid = await seedMixed(harness);
        const { bySlot, invalidRows: invalid } = await slotsOf(harness.catalog, 1);

        expect(idsOf([...bySlot.values()].flat())).toEqual(idsOf(valid));
        expect(invalid).toBe(5);
      });

      it('finds nothing for them by id', async () => {
        await seedMixed(harness);

        for (const n of [6, 7, 8, 9, 11]) {
          expect(await harness.catalog.findById(harness.idFor(n))).toBeNull();
        }
      });

      it('still counts them as rows of the table', async () => {
        await seedMixed(harness);
        expect(await harness.catalog.count()).toBe(11);
      });
    });
  });
}

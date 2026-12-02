import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PayloadStoreHarness } from './types/payload-store.types.js';

export type { PayloadStoreHarness } from './types/payload-store.types.js';

/** Encodes a test string as UTF-8 bytes, the form payloads are stored in. */
const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

/** Semantics of spec §8 for PayloadStore. */
export function payloadStoreContract(makeHarness: () => Promise<PayloadStoreHarness>): void {
  describe('PayloadStore contract', () => {
    let harness: PayloadStoreHarness;

    beforeEach(async () => {
      harness = await makeHarness();
    });
    afterEach(async () => {
      await harness.dispose();
    });

    it('returns a reference that reads back the exact bytes', async () => {
      const binary = new Uint8Array(300_000).map((_, i) => i % 256);
      const ref = await harness.store.put('rec-1:2026-11-30/1', binary);

      expect(await harness.store.get(ref)).toEqual(binary);
    });

    it('returns null for a reference it never handed out', async () => {
      expect(await harness.store.get('no-such-reference')).toBeNull();
    });

    it('overwrites on a second put with the same key', async () => {
      await harness.store.put('k', bytes('first'));
      const ref = await harness.store.put('k', bytes('second'));

      expect(await harness.store.get(ref)).toEqual(bytes('second'));
    });

    it('is not affected by later changes to the caller’s buffer', async () => {
      const buffer = bytes('original');
      const ref = await harness.store.put('k', buffer);

      buffer.fill(0);
      expect(await harness.store.get(ref)).toEqual(bytes('original'));
    });
  });
}

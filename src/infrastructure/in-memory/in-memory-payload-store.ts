import type { PayloadStore } from '../../dispatch/index.js';

import { PREFIX } from './constants/in-memory-payload-store.constants.js';

/** Keeps payloads in a Map, for tests and the simulator. */
export class InMemoryPayloadStore implements PayloadStore {
  private readonly blobs = new Map<string, Uint8Array>();

  /** Stores a copy of the bytes so later mutation by the caller cannot change them. */
  put(key: string, bytes: Uint8Array): Promise<string> {
    this.blobs.set(key, bytes.slice());

    return Promise.resolve(`${PREFIX}${key}`);
  }

  /** Returns a copy of the stored bytes, or null for a foreign or unknown reference. */
  get(ref: string): Promise<Uint8Array | null> {
    if (!ref.startsWith(PREFIX)) return Promise.resolve(null);

    return Promise.resolve(this.blobs.get(ref.slice(PREFIX.length))?.slice() ?? null);
  }
}

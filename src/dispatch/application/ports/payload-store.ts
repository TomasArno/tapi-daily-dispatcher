/** Blob storage for responses too large to keep inline. `put` with the same key overwrites. */
export interface PayloadStore {
  /** Stores the bytes under `key` and returns the reference to keep in the execution. */
  put(key: string, bytes: Uint8Array): Promise<string>;
  /** Reads the bytes behind a reference, or null if it no longer exists. */
  get(ref: string): Promise<Uint8Array | null>;
}

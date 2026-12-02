/**
 * Builds a record from key/value pairs ordered by key, so reports and counters print the same
 * way on every run whatever order they were filled in.
 *
 * @param entries - Pairs to collect; keys are unique, as they come from a map.
 */
export function sortedRecord(entries: Iterable<[string, number]>): Record<string, number> {
  return Object.fromEntries([...entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/**
 * Adds `by` to the tally stored under `key`, starting from zero when the key is new.
 *
 * @param counts - Map of tallies, mutated in place.
 */
export function bump<K>(counts: Map<K, number>, key: K, by = 1): void {
  counts.set(key, (counts.get(key) ?? 0) + by);
}

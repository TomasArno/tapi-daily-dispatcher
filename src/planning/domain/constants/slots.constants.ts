/** One slot per minute of the business day. */
export const SLOTS_PER_DAY = 1440;

/** FNV-1a 32-bit offset basis. */
export const FNV_OFFSET_BASIS = 0x811c9dc5;

/** FNV-1a 32-bit prime. */
export const FNV_PRIME = 0x01000193;

/** Encodes record ids to UTF-8 so the hash is the same on every runtime. */
export const encoder = new TextEncoder();

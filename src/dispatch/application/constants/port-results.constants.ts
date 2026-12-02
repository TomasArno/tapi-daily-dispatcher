/** Result of a conditional save: it was stored, or someone saved first. */
export const SAVE_RESULT_KIND = {
  SAVED: 'saved',
  STALE: 'stale',
} as const;

/** What to do with a message once it was handled (discriminant of `Disposition`). */
export const DISPOSITION_KIND = {
  /** Delete the message; its work is done or was dropped on purpose. */
  ACK: 'ack',
  /** Keep it invisible for a while; it blocks its whole group until then. */
  HOLD: 'hold',
} as const;

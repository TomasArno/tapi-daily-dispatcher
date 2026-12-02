/**
 * Ids come from a table we do not own, so they accept what real data holds (spaces, accents,
 * ':'). What the system needs is only that they are short, visible and safe to log: no control
 * characters, no line/paragraph separators and no lone surrogates. Adapters with stricter
 * alphabets (SQS group and dedup ids, HTTP headers, metric dimensions) encode or hash on their
 * side.
 */
export const FORBIDDEN = /[\p{Cc}\p{Zl}\p{Zp}\p{Cs}]/u;

/** Longest record id accepted, in code points. */
export const MAX_RECORD_ID_LENGTH = 128;

/** Longest provider id accepted, in code points. */
export const MAX_PROVIDER_ID_LENGTH = 128;

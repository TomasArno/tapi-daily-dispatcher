/** Why a queue body could not become a domain message. */
export const DECODE_ERROR = {
  NOT_JSON: 'body is not JSON',
  SCHEMA_MISMATCH: 'body does not match the message schema',
  INVALID_ID: 'body has an invalid id',
} as const;

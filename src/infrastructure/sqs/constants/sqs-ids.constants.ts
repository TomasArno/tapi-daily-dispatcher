/** Prefix of an id that is the hash of a key SQS would not accept. */
export const HASHED_ID_PREFIX = 'sha256-';

/** SQS group and deduplication ids: 1 to 128 characters of letters, digits and punctuation. */
export const SQS_ID = /^[A-Za-z0-9!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]{1,128}$/;

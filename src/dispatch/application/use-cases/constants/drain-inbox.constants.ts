/**
 * A lane takes one message per receive. With more, the messages of a receive would wait for the
 * slowest of them before the lane asks for the next, and one slow provider would hold back the
 * others.
 */
export const MESSAGES_PER_RECEIVE = 1;

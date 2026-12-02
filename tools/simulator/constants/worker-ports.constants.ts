/** Where in the life of one call an injected worker crash can strike. */
export const CRASH_POINT = {
  BEFORE_CALL: 'before_call',
  DURING_CALL: 'during_call',
  AFTER_ANSWER: 'after_answer',
} as const;

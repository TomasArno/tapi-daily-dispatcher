import { CALL_OUTCOME_KIND } from '../../../dispatch/index.js';
import { HTTP_STATUS } from '../../../shared/kernel/index.js';
import type { FakeResponse } from '../types/fake-internal-api-client.types.js';

/** What the fake answers when nothing is scripted. A 200 with a tiny JSON body. */
export const OK: FakeResponse = {
  outcome: {
    kind: CALL_OUTCOME_KIND.HTTP,
    status: HTTP_STATUS.OK,
    body: '{"ok":true}',
    durationMs: 0,
  },
};

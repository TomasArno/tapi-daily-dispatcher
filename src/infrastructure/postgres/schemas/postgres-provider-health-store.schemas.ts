import { z } from 'zod';
import { BLOCK_REASON } from '../../../dispatch/index.js';

/** Why a provider is blocked; NULL in the column means it is not. */
export const blockReason = z.enum(BLOCK_REASON).nullable();

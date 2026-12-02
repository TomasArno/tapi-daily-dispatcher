import {
  BEARER_SCHEME,
  HTTP_HEADER,
  HTTP_METHOD,
  jsonHeaders,
} from '../../src/infrastructure/http/index.js';
import { AppError, ERROR_CODE } from '../../src/shared/kernel/index.js';
import { OPS_API_LABEL } from './constants/demo.constants.js';
import { CountsSchema, MockStatsSchema } from './schemas/demo.schemas.js';
import type { Counts, DemoConfig, MockStats } from './types/demo.types.js';

/** POSTs a JSON body and throws when the answer is not a success. */
export async function postJson(url: string, body: unknown): Promise<void> {
  const response = await fetch(url, {
    method: HTTP_METHOD.POST,
    headers: jsonHeaders(),
    body: JSON.stringify(body),
  });

  if (!response.ok)
    throw new AppError(ERROR_CODE.UNEXPECTED_HTTP_STATUS, {
      target: url,
      status: response.status,
    });
}

/** Reads the ops API's summary of the demo day; throws while the API is not answering. */
export async function fetchCounts(config: DemoConfig): Promise<Counts> {
  const response = await fetch(`${config.opsUrl}/v1/reports/${config.date}`, {
    headers: { [HTTP_HEADER.AUTHORIZATION]: `${BEARER_SCHEME} ${config.opsKey}` },
  });

  if (!response.ok)
    throw new AppError(ERROR_CODE.UNEXPECTED_HTTP_STATUS, {
      target: OPS_API_LABEL,
      status: response.status,
    });

  return CountsSchema.parse(await response.json());
}

/** Reads the mock API's own count of the calls it received. */
export async function fetchMockStats(config: DemoConfig): Promise<MockStats> {
  return MockStatsSchema.parse(await (await fetch(`${config.mockUrl}/__admin/stats`)).json());
}

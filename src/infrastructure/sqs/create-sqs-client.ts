import type { SQSClientConfig } from '@aws-sdk/client-sqs';
import { SQSClient } from '@aws-sdk/client-sqs';
import {
  SQS_CONNECTION_TIMEOUT_MS,
  SQS_MAX_ATTEMPTS,
  SQS_REQUEST_TIMEOUT_MS,
} from './constants/create-sqs-client.constants.js';
import type { SqsClientOptions } from './types/create-sqs-client.types.js';

/**
 * With an endpoint (a local emulator that ignores credentials) fixed dummy credentials are used
 * so the default AWS provider chain is never consulted; on AWS the chain applies as usual.
 */
export function createSqsClient(options: SqsClientOptions): SQSClient {
  const config: SQSClientConfig = {
    region: options.region,
    maxAttempts: options.maxAttempts ?? SQS_MAX_ATTEMPTS,
    requestHandler: {
      connectionTimeout: SQS_CONNECTION_TIMEOUT_MS,
      requestTimeout: options.requestTimeoutMs ?? SQS_REQUEST_TIMEOUT_MS,
      // Without this the handler only logs a warning and keeps waiting.
      throwOnRequestTimeout: true,
    },
  };

  if (options.endpoint === undefined) return new SQSClient(config);

  return new SQSClient({
    ...config,
    endpoint: options.endpoint,
    credentials: { accessKeyId: 'local', secretAccessKey: 'local' },
  });
}

/** Region, optional local endpoint and test overrides for the client. */
export interface SqsClientOptions {
  readonly region: string;
  /** Set for ElasticMQ and other local emulators; leave unset for AWS. */
  readonly endpoint?: string;
  /** Overrides for tests; production uses the constants above. */
  readonly requestTimeoutMs?: number;
  readonly maxAttempts?: number;
}

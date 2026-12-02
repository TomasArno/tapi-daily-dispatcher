/** Endpoint of the local ElasticMQ emulator; SQS_ENDPOINT overrides it. */
export const SQS_ENDPOINT = process.env.SQS_ENDPOINT ?? 'http://localhost:9324';

import { Queue } from 'bullmq';
import { redisConnection } from './connection.js';
import { env } from '../config/env.js';
export const QUEUE_NAME = 'standards-ingestion';
export const standardsQueue = new Queue(QUEUE_NAME, {
 connection: redisConnection,
 defaultJobOptions: {
  attempts: env.maxAttempts,
  backoff: { type: 'exponential', delay: 3000 },
  removeOnComplete: false,
  removeOnFail: false
 }
});

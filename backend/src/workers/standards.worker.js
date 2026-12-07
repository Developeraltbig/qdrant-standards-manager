import { Worker } from 'bullmq';
import { redisConnection } from '../queue/connection.js';
import { QUEUE_NAME } from '../queue/standards.queue.js';
import { ingestStandard } from '../services/ingest.service.js';
import { ensureCollection } from '../services/qdrant.service.js';
import { env } from '../config/env.js';
console.log(`[worker] Starting dedicated standards worker; concurrency=${env.pdfConcurrency}; max attempts=${env.maxAttempts}`);
const heartbeatKey = 'standards:worker:heartbeat';
const writeHeartbeat = () => redisConnection.set(heartbeatKey, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }), 'PX', 15000).catch(err => console.error('[worker heartbeat]', err.message));
await writeHeartbeat();
const heartbeatTimer = setInterval(writeHeartbeat, 5000);
await ensureCollection();
const worker = new Worker(QUEUE_NAME, ingestStandard, {
 connection: redisConnection,
 concurrency: env.pdfConcurrency,
 limiter: { max: env.pdfConcurrency, duration: 1000 },
 lockDuration: 10 * 60 * 1000,
 stalledInterval: 60 * 1000,
 maxStalledCount: 2
});
worker.on('ready', () => console.log('[worker] Ready and listening for persisted Redis jobs'));
worker.on('active', (job) => console.log(`[worker] ACTIVE ${job.id} row=${job.data.standardRowId}`));
worker.on('completed', (job, result) => console.log(`[worker] COMPLETED ${job.id}`, result));
worker.on('failed', (job, error) => console.error(`[worker] FAILED ${job?.id}: ${error.message}`));
worker.on('error', error => console.error('[worker] error:', error));
const shutdown = async signal => { console.log(`[worker] ${signal}: closing gracefully`); clearInterval(heartbeatTimer); await redisConnection.del(heartbeatKey); await worker.close(); await redisConnection.quit(); process.exit(0); };
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

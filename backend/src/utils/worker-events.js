import IORedis from 'ioredis';
import { env } from '../config/env.js';
const publisher = new IORedis(env.redisUrl, { maxRetriesPerRequest: null });
export async function emitWorkerEvent(payload) {
 try { await publisher.publish('standards:events', JSON.stringify(payload)); }
 catch (error) { console.error('[worker event publish]', error.message); }
}

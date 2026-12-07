import { QdrantClient } from '@qdrant/js-client-rest';
import { env } from '../config/env.js';
export const qdrant = new QdrantClient({ url: env.qdrantUrl, apiKey: env.qdrantApiKey });
export async function ensureCollection() {
 const exists = await qdrant.collectionExists(env.collection);
 if (!exists.exists) {
  await qdrant.createCollection(env.collection, {
   vectors: { [env.vectorName]: { size: env.embeddingDimension, distance: 'Cosine' } },
   optimizers_config: { default_segment_number: 2 }
  });
 }
 const indexes = [
  ['fileName', 'keyword'], ['standardId', 'keyword'], ['release', 'keyword'],
  ['normativity', 'keyword'], ['batchId', 'keyword'], ['contentHash', 'keyword']
 ];
 for (const [field_name, field_schema] of indexes) {
  try { await qdrant.createPayloadIndex(env.collection, { field_name, field_schema, wait: true }); }
  catch (e) { if (!String(e.message).toLowerCase().includes('already exists')) console.warn('[Qdrant index]', field_name, e.message); }
 }
}

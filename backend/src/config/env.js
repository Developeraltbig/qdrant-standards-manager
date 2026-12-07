import dotenv from 'dotenv';
dotenv.config();
export const env = {
  port: Number(process.env.PORT || 5000),
  frontendOrigin: process.env.FRONTEND_ORIGIN || 'http://localhost:5173',
  redisUrl: process.env.REDIS_URL || 'redis://127.0.0.1:6379',
  qdrantUrl: process.env.QDRANT_URL || 'http://127.0.0.1:6333',
  qdrantApiKey: process.env.QDRANT_API_KEY || undefined,
  collection: process.env.QDRANT_COLLECTION || 'permanent_standard_chunks',
  vectorName: process.env.QDRANT_VECTOR_NAME || 'embeddings',
  embeddingProvider: process.env.EMBEDDING_PROVIDER || 'cohere',
  cohereApiKey: process.env.COHERE_API_KEY || '',
  embedModel: process.env.COHERE_EMBED_MODEL || 'embed-v4.0',
  embeddingDimension: Number(process.env.EMBEDDING_DIMENSION || 1536),
  chunkWords: Number(process.env.CHUNK_WORDS || 450),
  chunkOverlap: Number(process.env.CHUNK_OVERLAP || 70),
  pdfConcurrency: Number(process.env.PDF_CONCURRENCY || 2),
  maxAttempts: Math.min(5, Math.max(1, Number(process.env.MAX_ATTEMPTS || 5))),
  sqlitePath: process.env.SQLITE_PATH || './data/standards.sqlite',
  uploadDir: process.env.UPLOAD_DIR || './data/uploads'
};
if (!['cohere'].includes(env.embeddingProvider)) throw new Error('Only Cohere embedding provider is implemented.');

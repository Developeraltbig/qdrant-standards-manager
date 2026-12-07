import { env } from '../config/env.js';
export async function embedTexts(texts) {
 if (!env.cohereApiKey) throw new Error('COHERE_API_KEY is missing in backend .env');
 const response = await fetch('https://api.cohere.com/v2/embed', {
  method: 'POST',
  headers: { Authorization: `Bearer ${env.cohereApiKey}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ model: env.embedModel, input_type: 'search_document', embedding_types: ['float'], output_dimension: env.embeddingDimension, texts })
 });
 const body = await response.json();
 if (!response.ok) throw new Error(`Cohere ${response.status}: ${body.message || JSON.stringify(body)}`);
 const vectors = body.embeddings?.float;
 if (!Array.isArray(vectors) || vectors.length !== texts.length) throw new Error('Cohere returned an unexpected embeddings response.');
 for (const vector of vectors) if (vector.length !== env.embeddingDimension) throw new Error(`Embedding dimension mismatch: expected ${env.embeddingDimension}, received ${vector.length}`);
 return vectors;
}

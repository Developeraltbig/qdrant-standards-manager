import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { env } from '../config/env.js';
import { db, now, updateStandard } from '../db/database.js';
import { downloadPdf, extractPdf, makeChunks } from './pdf.service.js';
import { embedTexts } from './embedding.service.js';
import { qdrant } from './qdrant.service.js';
import { emitWorkerEvent } from '../utils/worker-events.js';
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const deterministicUuid = value => {
 const hex = hash(value).slice(0, 32).split('');
 hex[12] = '5'; hex[16] = ((parseInt(hex[16], 16) & 3) | 8).toString(16);
 return `${hex.slice(0,8).join('')}-${hex.slice(8,12).join('')}-${hex.slice(12,16).join('')}-${hex.slice(16,20).join('')}-${hex.slice(20).join('')}`;
};
export async function ingestStandard(job) {
 const { standardRowId } = job.data;
 const row = db.prepare('SELECT * FROM standards WHERE id = ?').get(standardRowId);
 if (!row) throw new Error(`Standards row ${standardRowId} not found in SQLite.`);
 const started = Date.now();
 const attempt = job.attemptsMade + 1;
 updateStandard(row.id, { status: 'processing', attempts: attempt, error: null, started_at: now(), finished_at: null });
 const log = (message, extra = {}) => emitWorkerEvent({ type: 'log', level: 'info', standardRowId: row.id, fileName: row.file_name || row.source_url, message, at: now(), ...extra });
 try {
  await log(`Attempt ${attempt}/${env.maxAttempts}: downloading PDF`);
  const filename = row.file_name || path.basename(new URL(row.source_url).pathname) || `${row.standard_id || row.id}.pdf`;
  const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
  const pdfPath = path.resolve(env.uploadDir, row.batch_id, safeName);
  const buffer = await downloadPdf(row.source_url, pdfPath);
  await log(`Downloaded ${(buffer.length / 1024 / 1024).toFixed(2)} MB; extracting PDF text`);
  const extracted = await extractPdf(buffer);
  const chunks = makeChunks(extracted.pages);
  if (!chunks.length) throw new Error('PDF extraction returned zero text chunks.');
  await log(`Extracted ${extracted.pageCount} pages and created ${chunks.length} chunks`);
  const points = [];
  const batchSize = 48;
  for (let offset = 0; offset < chunks.length; offset += batchSize) {
   const group = chunks.slice(offset, offset + batchSize);
   const embeddings = await embedTexts(group.map(c => c.text));
   for (let i = 0; i < group.length; i++) {
    const chunk = group[i];
    const contentHash = hash(`${row.id}|${chunk.pageNumber}|${chunk.chunkIndex}|${chunk.text}`);
    points.push({
     id: deterministicUuid(contentHash),
     vector: { [env.vectorName]: embeddings[i] },
     payload: {
      batchId: row.batch_id, standardId: row.standard_id || filename.replace(/\.pdf$/i, ''),
      release: row.release_name || null, fileName: filename, sourceUrl: row.source_url,
      pageNumber: chunk.pageNumber, chunkIndex: chunk.chunkIndex, globalOrder: points.length,
      text: chunk.text, textWordCount: chunk.textWordCount, contentHash,
      normativity: 'informative', createdAt: now()
     }
    });
   }
   await log(`Embedded ${Math.min(offset + group.length, chunks.length)}/${chunks.length} chunks`);
   await job.updateProgress({ phase: 'embedding', completed: Math.min(offset + group.length, chunks.length), total: chunks.length, fileName: filename });
  }
  await log(`Writing ${points.length} points to Qdrant (${env.collection}, vector: ${env.vectorName})`);
  for (let i = 0; i < points.length; i += 128) await qdrant.upsert(env.collection, { wait: true, points: points.slice(i, i + 128) });
  const duration = Date.now() - started;
  updateStandard(row.id, { status: 'completed', page_count: extracted.pageCount, chunk_count: points.length, duration_ms: duration, finished_at: now(), error: null, file_name: filename });
  await log(`Stored successfully: ${points.length} chunks; elapsed ${(duration / 1000).toFixed(1)} sec`, { level: 'success', durationMs: duration });
  emitWorkerEvent({ type: 'standard-updated', standardRowId: row.id });
  return { success: true, fileName: filename, pageCount: extracted.pageCount, chunkCount: points.length, durationMs: duration };
 } catch (error) {
  const duration = Date.now() - started;
  const terminal = attempt >= env.maxAttempts;
  updateStandard(row.id, { status: terminal ? 'failed' : 'retrying', duration_ms: duration, error: error.message, finished_at: terminal ? now() : null });
  await log(`Attempt ${attempt} failed: ${error.message}${terminal ? ' (maximum attempts reached)' : ' (will retry)'}`, { level: 'error', durationMs: duration });
  emitWorkerEvent({ type: 'standard-updated', standardRowId: row.id });
  throw error;
 }
}

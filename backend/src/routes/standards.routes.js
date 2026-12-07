import { Router } from 'express';
import multer from 'multer';
import ExcelJS from 'exceljs';
import crypto from 'node:crypto';
import { db, now, updateStandard } from '../db/database.js';
import { standardsQueue } from '../queue/standards.queue.js';
import { env } from '../config/env.js';
import { redisConnection } from '../queue/connection.js';
import { emitEvent } from '../utils/events.js';
const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });
const clean = value => String(value ?? '').trim();
const findValue = (row, headers, aliases) => {
 for (const alias of aliases) { const index = headers.findIndex(h => h.toLowerCase().replace(/[^a-z0-9]/g, '') === alias); if (index >= 0) return row[index]; }
 return '';
};
router.post('/upload', upload.single('file'), async (req, res, next) => {
 try {
  if (!req.file) return res.status(400).json({ message: 'Upload an .xlsx file.' });
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(req.file.buffer);
  const sheet = workbook.worksheets[0];
  if (!sheet || sheet.rowCount < 2) return res.status(400).json({ message: 'Excel file has no data rows.' });
  const headers = sheet.getRow(1).values.slice(1).map(clean);
  const batchId = crypto.randomUUID(); const created = now();
  const rows = [];
  for (let r = 2; r <= sheet.rowCount; r++) {
   const values = sheet.getRow(r).values.slice(1);
   const source = clean(findValue(values, headers, ['source', 'url', 'pdfurl', 'link']));
   if (!source) continue;
   let parsed; try { parsed = new URL(source); } catch { continue; }
   if (!['http:', 'https:'].includes(parsed.protocol)) continue;
   rows.push({ id: crypto.randomUUID(), batch_id: batchId, row_number: r, standard_id: clean(findValue(values, headers, ['sn', 'standardid', 'specification', 'number'])) || null, release_name: clean(findValue(values, headers, ['release', 'releasename'])) || null, source_url: source, file_name: parsed.pathname.split('/').pop() || null, status: 'queued', attempts: 0, max_attempts: env.maxAttempts, created_at: created, updated_at: created });
  }
  if (!rows.length) return res.status(400).json({ message: 'No valid PDF URLs found. Expected a Source/URL column.' });
  db.prepare('INSERT INTO batches (id,file_name,total,status,created_at,updated_at) VALUES (?,?,?,?,?,?)').run(batchId, req.file.originalname, rows.length, 'queued', created, created);
  const insert = db.prepare(`INSERT INTO standards (id,batch_id,row_number,standard_id,release_name,source_url,file_name,status,attempts,max_attempts,created_at,updated_at) VALUES (@id,@batch_id,@row_number,@standard_id,@release_name,@source_url,@file_name,@status,@attempts,@max_attempts,@created_at,@updated_at)`);
  const transaction = db.transaction(items => items.forEach(item => insert.run(item)));
  transaction(rows);
  for (const row of rows) await standardsQueue.add('ingest-standard', { standardRowId: row.id }, { jobId: `standard-${row.id}` });
  emitEvent('batch-updated', { batchId });
  res.status(201).json({ batchId, total: rows.length, message: `Queued ${rows.length} PDF records. Start the worker with npm run worker.` });
 } catch (error) { next(error); }
});
router.get('/status', async (req, res, next) => {
 try {
  const [counts, waiting, active, delayed, failed, paused, heartbeat] = await Promise.all([
   db.prepare(`SELECT status, COUNT(*) count FROM standards GROUP BY status`).all(),
   standardsQueue.getWaitingCount(), standardsQueue.getActiveCount(), standardsQueue.getDelayedCount(), standardsQueue.getFailedCount(), standardsQueue.isPaused(), redisConnection.get('standards:worker:heartbeat')
  ]);
  const batches = db.prepare('SELECT * FROM batches ORDER BY created_at DESC LIMIT 20').all();
  const total = db.prepare('SELECT COUNT(*) count FROM standards').get().count;
  res.json({ counts: Object.fromEntries(counts.map(x => [x.status, x.count])), queue: { waiting, active, delayed, failed, paused }, workerOnline: Boolean(heartbeat), batches, total });
 } catch (error) { next(error); }
});
router.get('/items', (req, res) => {
 const page = Math.max(1, Number(req.query.page || 1)); const limit = Math.min(200, Math.max(1, Number(req.query.limit || 100)));
 const status = clean(req.query.status); const batchId = clean(req.query.batchId);
 const where = []; const params = {};
 if (status) { where.push('status = @status'); params.status = status; }
 if (batchId) { where.push('batch_id = @batchId'); params.batchId = batchId; }
 const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
 const items = db.prepare(`SELECT * FROM standards ${clause} ORDER BY created_at DESC, row_number LIMIT @limit OFFSET @offset`).all({ ...params, limit, offset: (page - 1) * limit });
 const total = db.prepare(`SELECT COUNT(*) count FROM standards ${clause}`).get(params).count;
 res.json({ items, total, page, limit });
});
router.post('/queue/start', async (req, res, next) => { try { await standardsQueue.resume(); emitEvent('queue-state', { paused: false }); res.json({ success: true, message: 'Queue resumed. Ensure npm run worker is running in its separate terminal.' }); } catch (e) { next(e); } });
router.post('/queue/stop', async (req, res, next) => { try { await standardsQueue.pause(); emitEvent('queue-state', { paused: true }); res.json({ success: true, message: 'Queue paused. Jobs remain persisted in Redis.' }); } catch (e) { next(e); } });
router.post('/retry-failed', async (req, res, next) => {
 try {
  const rows = db.prepare("SELECT * FROM standards WHERE status = 'failed' ORDER BY created_at").all();
  for (const row of rows) {
   updateStandard(row.id, { status: 'queued', attempts: 0, error: null, started_at: null, finished_at: null });
   await standardsQueue.add('ingest-standard', { standardRowId: row.id }, { jobId: `standard-${row.id}-manual-${Date.now()}` });
  }
  emitEvent('batch-updated', {}); res.json({ success: true, retried: rows.length, message: `Re-queued ${rows.length} failed records.` });
 } catch (e) { next(e); }
});
router.post('/:id/retry', async (req, res, next) => {
 try {
  const row = db.prepare('SELECT * FROM standards WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ message: 'Record not found.' });
  updateStandard(row.id, { status: 'queued', attempts: 0, error: null, started_at: null, finished_at: null });
  await standardsQueue.add('ingest-standard', { standardRowId: row.id }, { jobId: `standard-${row.id}-manual-${Date.now()}` });
  emitEvent('standard-updated', { standardRowId: row.id }); res.json({ success: true, message: 'Record queued again.' });
 } catch (e) { next(e); }
});
router.get('/logs', async (req, res, next) => {
 try {
  const jobs = await standardsQueue.getJobs(['waiting', 'active', 'delayed', 'failed', 'completed'], 0, 99, true);
  res.json({ jobs: jobs.map(j => ({ id: j.id, name: j.name, data: j.data, progress: j.progress, attemptsMade: j.attemptsMade, failedReason: j.failedReason, timestamp: j.timestamp, processedOn: j.processedOn, finishedOn: j.finishedOn })) });
 } catch (e) { next(e); }
});
export default router;

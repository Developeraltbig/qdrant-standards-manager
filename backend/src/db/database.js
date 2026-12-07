import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { env } from '../config/env.js';
const dbPath = path.resolve(env.sqlitePath);
fs.mkdirSync(path.dirname(dbPath), { recursive: true });
export const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.exec(`
CREATE TABLE IF NOT EXISTS batches (
 id TEXT PRIMARY KEY, file_name TEXT NOT NULL, total INTEGER NOT NULL DEFAULT 0,
 status TEXT NOT NULL DEFAULT 'queued', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS standards (
 id TEXT PRIMARY KEY, batch_id TEXT NOT NULL, row_number INTEGER NOT NULL,
 standard_id TEXT, release_name TEXT, source_url TEXT NOT NULL, file_name TEXT,
 status TEXT NOT NULL DEFAULT 'queued', attempts INTEGER NOT NULL DEFAULT 0,
 max_attempts INTEGER NOT NULL DEFAULT 5, error TEXT, page_count INTEGER DEFAULT 0,
 chunk_count INTEGER DEFAULT 0, duration_ms INTEGER DEFAULT 0,
 started_at TEXT, finished_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
 UNIQUE(batch_id, row_number), FOREIGN KEY(batch_id) REFERENCES batches(id)
);
CREATE INDEX IF NOT EXISTS idx_standards_status ON standards(status);
CREATE INDEX IF NOT EXISTS idx_standards_batch ON standards(batch_id);
`);
export function now() { return new Date().toISOString(); }
export function updateStandard(id, patch) {
 const keys = Object.keys(patch); if (!keys.length) return;
 const sql = `UPDATE standards SET ${keys.map(k => `${k} = @${k}`).join(', ')}, updated_at = @updated_at WHERE id = @id`;
 db.prepare(sql).run({ ...patch, updated_at: now(), id });
}

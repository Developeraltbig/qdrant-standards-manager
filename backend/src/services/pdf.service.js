import axios from 'axios';
import fs from 'node:fs/promises';
import path from 'node:path';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { env } from '../config/env.js';
export async function downloadPdf(url, destination) {
 const parsed = new URL(url);
 if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('Only HTTP/HTTPS PDF URLs are accepted.');
 const response = await axios.get(url, { responseType: 'arraybuffer', timeout: 120000, maxContentLength: 100 * 1024 * 1024, headers: { 'User-Agent': 'StandardsIngestion/2.0' } });
 const buffer = Buffer.from(response.data);
 if (buffer.subarray(0, 5).toString() !== '%PDF-') throw new Error('Source URL did not return a valid PDF file.');
 await fs.mkdir(path.dirname(destination), { recursive: true });
 await fs.writeFile(destination, buffer);
 return buffer;
}
export async function extractPdf(buffer) {
 const task = getDocument({ data: new Uint8Array(buffer), useSystemFonts: true, isEvalSupported: false });
 const pdf = await task.promise;
 const pages = [];
 for (let pageNo = 1; pageNo <= pdf.numPages; pageNo++) {
  const page = await pdf.getPage(pageNo);
  const content = await page.getTextContent();
  const text = content.items.map(item => item.str || '').join(' ').replace(/\s+/g, ' ').trim();
  if (text) pages.push({ pageNumber: pageNo, text });
 }
 if (!pages.length) throw new Error('PDF has no extractable text. It may be scanned/image-only; OCR is not included.');
 return { pageCount: pdf.numPages, pages };
}
export function makeChunks(pages) {
 const chunks = []; const max = env.chunkWords; const overlap = Math.min(env.chunkOverlap, max - 1);
 for (const page of pages) {
  const words = page.text.split(/\s+/).filter(Boolean);
  for (let start = 0; start < words.length; start += max - overlap) {
   const slice = words.slice(start, start + max); if (!slice.length) break;
   chunks.push({ pageNumber: page.pageNumber, text: slice.join(' '), textWordCount: slice.length, chunkIndex: chunks.filter(c => c.pageNumber === page.pageNumber).length });
   if (start + max >= words.length) break;
  }
 }
 return chunks;
}

import { parentPort, workerData } from 'node:worker_threads';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createSearchExpression, searchText } from '../shared/search.mjs';

async function run() {
  const { directory, query, options, pattern, recursive } = workerData;
  createSearchExpression(query, options);
  const root = await fs.realpath(directory);
  const patterns = String(pattern || '*.md;*.markdown;*.txt').split(';').map((glob) => new RegExp(`^${glob.trim().replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i'));
  const results = [];
  let files = 0;
  let skipped = 0;
  let bytes = 0;
  let truncated = false;
  const excluded = new Set(['.git', 'node_modules', 'data', 'dist', 'release']);
  async function scan(folder) {
    for (const entry of await fs.readdir(folder, { withFileTypes: true })) {
      if (files >= 10000 || bytes >= 64 * 1024 * 1024 || results.length >= 2000) { truncated = true; return; }
      if (entry.isSymbolicLink()) continue;
      const filePath = path.join(folder, entry.name);
      if (entry.isDirectory()) {
        if (recursive && !excluded.has(entry.name)) {
          try { await scan(filePath); } catch { skipped++; }
        }
        continue;
      }
      if (!entry.isFile() || !patterns.some((pattern) => pattern.test(entry.name))) continue;
      try {
        const canonical = await fs.realpath(filePath);
        const relative = path.relative(root, canonical);
        if (relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) continue;
        const info = await fs.stat(canonical);
        if (info.size > 5 * 1024 * 1024) { skipped++; continue; }
        const buffer = await fs.readFile(canonical);
        bytes += buffer.length;
        const text = new TextDecoder('utf-8', { fatal: true }).decode(buffer).replace(/\r\n?/g, '\n');
        if (text.includes('\0')) { skipped++; continue; }
        files++;
        const version = createHash('sha256').update(text).digest('hex');
        for (const match of searchText(text, query, options, 2000 - results.length)) results.push({ ...match, filePath: canonical, name: path.relative(root, canonical), version });
      } catch { skipped++; }
    }
  }
  await scan(root);
  return { directory: root, results, files, skipped, truncated };
}

run().then((result) => parentPort.postMessage(result)).catch((error) => parentPort.postMessage({ error: error.message }));

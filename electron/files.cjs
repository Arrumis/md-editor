const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');

const fingerprint = (bytes) => createHash('sha256').update(bytes).digest('hex');
const normalize = (text) => text.replace(/\r\n?/g, '\n');

async function readDocument(filePath) {
  const resolvedPath = await fs.realpath(filePath);
  const info = await fs.stat(resolvedPath);
  if (!info.isFile()) throw new Error('ファイルを選択してください。');
  if (info.size > 5 * 1024 * 1024) throw new Error('試作版で開けるファイルは5MBまでです。');
  const bytes = await fs.readFile(resolvedPath);
  if (bytes.length > 5 * 1024 * 1024) throw new Error('試作版で開けるファイルは5MBまでです。');
  let decoded;
  try {
    decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new Error('UTF-8以外の文字コードの可能性があります。試作版はUTF-8に対応しています。');
  }
  if (decoded.includes('\0')) throw new Error('テキストとして開けないファイルです。');
  return {
    path: resolvedPath,
    name: path.basename(filePath),
    text: normalize(decoded),
    kind: /\.(md|markdown)$/i.test(filePath) ? 'markdown' : 'text',
    bom: bytes.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])),
    eol: decoded.includes('\r\n') ? '\r\n' : '\n',
    hash: fingerprint(bytes),
    bytes,
  };
}

function publicDocument(document) {
  const { bytes, hash, ...result } = document;
  return result;
}

async function saveDocument(document, targetPath, text, expectedHash, { backup = false } = {}) {
  const normalized = normalize(text);
  const bytes = normalized === document.text && document.bytes
    ? document.bytes
    : Buffer.from((document.bom ? '\uFEFF' : '') + normalized.replace(/\n/g, document.eol), 'utf8');
  if (bytes.length > 5 * 1024 * 1024) throw new Error('試作版で保存できるファイルは5MBまでです。');
  // Resolve existing links so replacing a file does not replace the link itself.
  let resolvedPath = path.resolve(targetPath);
  try {
    resolvedPath = await fs.realpath(resolvedPath);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  let mode;
  let previousBytes;
  try {
    const current = await fs.readFile(resolvedPath);
    if (expectedHash === null || fingerprint(current) !== expectedHash) {
      throw new Error('ファイルが外部で変更されました。「名前を付けて保存」で別の場所に保存してください。');
    }
    mode = (await fs.stat(resolvedPath)).mode;
    previousBytes = current;
    await fs.access(resolvedPath, require('node:fs').constants.W_OK);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    if (expectedHash !== null) throw new Error('元のファイルが見つかりません。別の名前で保存してください。');
  }
  if (previousBytes?.equals(bytes)) return readDocument(resolvedPath);
  const temporaryPath = path.join(path.dirname(resolvedPath), `.${path.basename(resolvedPath)}.${randomUUID()}.tmp`);
  try {
    const handle = await fs.open(temporaryPath, 'wx', mode);
    try {
      await handle.writeFile(bytes);
      await handle.sync();
    } finally {
      await handle.close();
    }
    // Check again after writing the temporary file to catch intervening updates.
    let latest = null;
    try { latest = fingerprint(await fs.readFile(resolvedPath)); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (latest !== expectedHash) throw new Error('保存中にファイルが変更されました。別の名前で保存してください。');
    if (backup && previousBytes) {
      const backupPath = `${resolvedPath}.bak`;
      const backupTemporary = `${temporaryPath}.bak`;
      try {
        try {
          if ((await fs.lstat(backupPath)).isSymbolicLink()) throw new Error('バックアップ先がリンクになっています。保存先を確認してください。');
        } catch (error) { if (error.code !== 'ENOENT') throw error; }
        await fs.writeFile(backupTemporary, previousBytes, { flag: 'wx', mode });
        await fs.rename(backupTemporary, backupPath);
      } finally { await fs.rm(backupTemporary, { force: true }); }
      if (fingerprint(await fs.readFile(resolvedPath)) !== expectedHash) throw new Error('バックアップ中に元のファイルが変更されました。');
    }
    await fs.rename(temporaryPath, resolvedPath);
  } finally {
    await fs.rm(temporaryPath, { force: true });
  }
  return readDocument(resolvedPath);
}

module.exports = { readDocument, saveDocument, publicDocument, fingerprint };

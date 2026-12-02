const { BrowserWindow, dialog } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const escape = (text) => text.replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);

async function printDocument(parent, document, html, mode) {
  if (typeof html !== 'string' || Buffer.byteLength(html) > 12 * 1024 * 1024 || !['pdf', 'printer'].includes(mode)) throw new Error('印刷内容を確認してください。');
  let target;
  if (mode === 'pdf') {
    const result = await dialog.showSaveDialog(parent, { defaultPath: `${document.path || document.name}`.replace(/\.[^.\\/]+$/, '') + '.pdf', filters: [{ name: 'PDF', extensions: ['pdf'] }] });
    if (result.canceled) return null;
    target = /\.pdf$/i.test(result.filePath) ? result.filePath : `${result.filePath}.pdf`;
  }
  const printWindow = new BrowserWindow({ show: false, webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, partition: `print-${randomUUID()}` } });
  try {
    printWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    printWindow.webContents.on('will-navigate', (event) => event.preventDefault());
    const content = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src 'none'; base-uri 'none'"><title>${escape(document.name)}</title><style>
      body { font-family: 'Yu Gothic', 'Meiryo', sans-serif; color: #111; font-size: 11pt; line-height: 1.65; }
      h1 { font-size: 22pt; } h2 { font-size: 17pt; } h3 { font-size: 14pt; } h1,h2,h3 { break-after: avoid; }
      p { margin: 0 0 0.7em; white-space: pre-wrap; } blockquote { border-left: 3px solid #aaa; margin-left: 0; padding-left: 14px; }
      pre { white-space: pre-wrap; overflow-wrap: anywhere; font: 10pt/1.5 Consolas,'Meiryo',monospace; background: #f4f4f4; padding: 10px; }
      code { font-family: Consolas,'Meiryo',monospace; } table { width: 100%; border-collapse: collapse; margin: 10px 0; }
      th,td { border: 1px solid #999; padding: 6px 9px; text-align: left; } tr { break-inside: avoid; } thead { display: table-header-group; }
      img { max-width: 100%; max-height: 230mm; } figure { margin: 12px 0; } li.task-item { list-style: none; }
      a { color: #174e7e; } hr { border: 0; border-top: 1px solid #aaa; } @page { size: A4; }
      </style></head><body>${html}</body></html>`;
    await printWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(content)}`);
    await printWindow.webContents.executeJavaScript('document.fonts.ready.then(() => Promise.all(Array.from(document.images, image => image.complete ? Promise.resolve() : new Promise(resolve => { image.onload = resolve; image.onerror = resolve; }))))');
    if (mode === 'printer') {
      await new Promise((resolve, reject) => printWindow.webContents.print({ silent: false, printBackground: true }, (success, reason) => success ? resolve() : reject(new Error(/cancel/i.test(reason || '') ? '印刷をキャンセルしました。' : '印刷できませんでした。プリンターの設定を確認してください。'))));
      return { printed: true };
    }
    const bytes = await printWindow.webContents.printToPDF({ pageSize: 'A4', printBackground: true, margins: { top: 0.5, bottom: 0.5, left: 0.5, right: 0.5 } });
    const temporary = path.join(path.dirname(target), `.${path.basename(target)}.${randomUUID()}.tmp`);
    try { await fs.writeFile(temporary, bytes, { flag: 'wx' }); await fs.rename(temporary, target); }
    finally { await fs.rm(temporary, { force: true }); }
    return { path: target };
  } finally { printWindow.destroy(); }
}

module.exports = { printDocument };
